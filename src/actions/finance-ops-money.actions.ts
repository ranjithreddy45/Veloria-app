"use server";

// ============================================================
// finance-ops step 4: the MD's money screen, its targets and warning level,
// known payments, corporate credit and closing an event (spec §4, §7).
// Every action needs the finance_ops switch. Bank balance, forecast and
// payments are for the MD and Finance only (test 12); only the MD edits
// targets and the warning level and approves corporate credit.
// ============================================================

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { finGate, financeOpsOn, getFinActor, type FinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney, FINOPS_SETTING, loadEventCosts, loadFinEvents, loadMoney, loadMoneyDue, type MoneyData, type DueEventView } from "@/lib/finance-ops/server/money";
import { DEFAULT_TARGETS, type Targets } from "@/lib/finance-ops/five-numbers";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { isRealDay } from "@/lib/finance-ops/chase";
import { writeHrOpsAudit } from "@/lib/hr-ops/server/context";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

function refresh() {
  revalidatePath("/finance/today");
  revalidatePath("/finance/money");
  revalidatePath("/finance/money/[view]", "page");
}

async function as<T>(fn: (actor: FinActor) => Promise<Result<T>>): Promise<Result<T>> {
  const g = await finGate();
  if (!g.ok) return no(g.error);
  try {
    return await fn(g.actor);
  } catch (e) {
    console.error("[FINANCE_OPS_MONEY]", e);
    return no("Something went wrong. Nothing was changed.");
  }
}

const text = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const audit = (actor: FinActor, entityType: string, entityId: string, action: string, newValue?: unknown, reason?: string) =>
  writeHrOpsAudit({ entityType, entityId, action, newValue: newValue as never, actorId: actor.userId, reason: reason ?? null });

// ------------------------------------------------------------
// Reads
// ------------------------------------------------------------

/** Money at a glance (screen 4) and the records behind it. MD and Finance only. */
export async function getMoneyAtAGlance(input?: { month?: string }): Promise<Result<MoneyData>> {
  return as(async (actor) => {
    if (!canSeeMoney(actor)) return no("Only the MD and Finance can see the bank balance, forecast and payments.");
    return ok(await loadMoney(new Date(), { month: input?.month }));
  });
}

/** Money due on events: property leads see their own properties only; MD and Finance see all. */
export async function getMoneyDue(): Promise<Result<{ scope: "all" | "own"; events: DueEventView[] }>> {
  if (!(await financeOpsOn())) return no("Finance controls are switched off.");
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  const actor = await getFinActor();
  const data = await loadMoneyDue(user, actor, new Date());
  return data ? ok(data) : no("This list is for property leads, Finance and the MD.");
}

// ------------------------------------------------------------
// MD settings
// ------------------------------------------------------------

export async function setMoneyTargets(input: Partial<Targets>): Promise<Result<Targets>> {
  return as(async (actor) => {
    if (!actor.isMd) return no("Only the MD changes the targets.");
    const t: Targets = { ...DEFAULT_TARGETS };
    for (const k of Object.keys(DEFAULT_TARGETS) as (keyof Targets)[]) {
      const v = Number(input?.[k]);
      if (!Number.isFinite(v)) return no("Every target needs a number.");
      if (k === "closeDay" ? v < 1 || v > 28 : v <= 0 || v > 100) return no(k === "closeDay" ? "The close day is between 1 and 28." : "A target is between 1% and 100%.");
      t[k] = k === "closeDay" ? Math.round(v) : Math.round(v * 10) / 10;
    }
    await prisma.hrOpsSetting.upsert({ where: { key: FINOPS_SETTING.targets }, create: { key: FINOPS_SETTING.targets, value: t as never, updatedById: actor.userId }, update: { value: t as never, updatedById: actor.userId } });
    await audit(actor, "FinanceOpsSetting", FINOPS_SETTING.targets, "TARGETS_SET", t);
    refresh();
    return ok(t);
  });
}

export async function setWarningLevel(input: { amount: number }): Promise<Result<{ amount: number }>> {
  return as(async (actor) => {
    if (!actor.isMd) return no("Only the MD sets the warning level.");
    const amount = Math.round(Number(input?.amount));
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) return no("Enter the warning level in rupees.");
    await prisma.hrOpsSetting.upsert({ where: { key: FINOPS_SETTING.warningLevel }, create: { key: FINOPS_SETTING.warningLevel, value: amount, updatedById: actor.userId }, update: { value: amount, updatedById: actor.userId } });
    await audit(actor, "FinanceOpsSetting", FINOPS_SETTING.warningLevel, "WARNING_LEVEL_SET", amount);
    refresh();
    return ok({ amount });
  });
}

// ------------------------------------------------------------
// Known payments going out (tax, rent, salaries, utilities, owner payouts).
// A vendor bill's due date is set on the bill itself (VendorBill.dueDate, F19).
// ------------------------------------------------------------

const DUE_KINDS = ["TAX", "RENT", "SALARY", "UTILITY", "OWNER_PAYOUT", "OTHER"] as const;

export async function addDuePayment(input: { kind: string; label: string; amount: number; dueDate: string; venueId?: string }): Promise<Result<{ id: string }>> {
  return as(async (actor) => {
    if (!actor.isFinance && !actor.isMd) return no("Only Finance and the MD record payments due.");
    const kind = (DUE_KINDS as readonly string[]).includes(input?.kind) ? input.kind : null;
    if (!kind) return no("Pick what the payment is for.");
    const label = text(input?.label, 120);
    if (label.length < 3) return no("Say what the payment is, e.g. \"GST for December\".");
    const amount = Math.round(Number(input?.amount) * 100) / 100;
    if (!(amount > 0)) return no("Enter the amount.");
    if (!isRealDay(String(input?.dueDate))) return no("Enter the due date.");
    const row = await prisma.finDuePayment.create({
      data: { kind, label, amount, dueDate: new Date(`${input.dueDate}T00:00:00Z`), venueId: text(input?.venueId, 40) || null, createdById: actor.userId },
      select: { id: true },
    });
    await audit(actor, "FinDuePayment", row.id, "CREATED", { kind, label, amount, dueDate: input.dueDate });
    refresh();
    return ok(row);
  });
}

/** How far back Finance can say a payment left the bank. */
const BANK_DAY_LOOKBACK = 60;

/**
 * Marked paid today: that day is never typed in, so the on-time number cannot
 * be back-dated. `bankDay` is the day the money left the bank (today when not
 * given). It is used only for the bank figure, so a payment already in the
 * statement is not taken off twice.
 */
export async function markDuePaid(input: { id: string; bankDay?: string }): Promise<Result<{ paidKey: string }>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance marks a payment as paid.");
    const d = await prisma.finDuePayment.findUnique({ where: { id: text(input?.id, 40) } });
    if (!d || d.cancelledAt) return no("Payment not found.");
    if (d.paidAt) return no("Already marked paid.");
    if (d.payoutId) return no("This is paid through its payout. It counts as paid when the payout is paid.");
    const now = new Date();
    const todayKey = istDayKey(now);
    const bankDay = input?.bankDay ? String(input.bankDay) : todayKey;
    if (!isRealDay(bankDay) || bankDay > todayKey) return no("Pick the day the money left the bank (today or earlier).");
    if (bankDay < shiftDayKey(todayKey, -BANK_DAY_LOOKBACK)) return no(`The day it left the bank can be at most ${BANK_DAY_LOOKBACK} days ago.`);
    const r = await prisma.finDuePayment.updateMany({ where: { id: d.id, paidAt: null, payoutId: null }, data: { paidAt: now, bankPaidOn: new Date(`${bankDay}T00:00:00Z`), paidById: actor.userId } });
    if (r.count !== 1) return no("Already marked paid.");
    await audit(actor, "FinDuePayment", d.id, "PAID", { markedAt: now.toISOString(), leftBankOn: bankDay });
    refresh();
    return ok({ paidKey: istDayKey(now) });
  });
}

/**
 * Review fix 9: an owner payout recorded here as "due" and the payout raised to
 * pay it are the same money. Finance links the two, so it is counted once: as
 * the payout once that is approved or waiting for the MD, and as paid when the
 * payout is paid. Pass payoutId null to undo a wrong link. The two must be the
 * same amount, and a payout paid before this payment was recorded cannot pay it
 * (last month's payout never covers this month's).
 */
export async function linkDuePayout(input: { id: string; payoutId: string | null }): Promise<Result<{ id: string }>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance links a payment to its payout.");
    const id = text(input?.id, 40);
    const d = await prisma.finDuePayment.findUnique({ where: { id } });
    if (!d || d.cancelledAt) return no("Payment not found.");
    if (d.paidAt) return no("Already marked paid.");
    if (d.kind !== "OWNER_PAYOUT") return no("Only an owner payout is paid through a payout.");
    const payoutId = input?.payoutId == null ? null : text(input.payoutId, 40);
    if (payoutId) {
      const p = await prisma.payout.findUnique({ where: { id: payoutId }, select: { type: true, status: true, amount: true, paidAt: true, paidOn: true } });
      if (!p || p.type !== "OWNER_PAYOUT") return no("Pick an owner payout.");
      if (p.status === "CANCELLED") return no("That payout is cancelled.");
      if (!p.amount.equals(d.amount)) return no("The payout and this payment are different amounts. Record the payment again with the payout's amount, then link it.");
      const paidDay = p.status !== "PAID" ? null : p.paidOn ? p.paidOn.toISOString().slice(0, 10) : p.paidAt ? istDayKey(p.paidAt) : null;
      if (paidDay && paidDay < istDayKey(d.createdAt)) return no("That payout was paid before this payment was recorded, so it cannot be the one that pays it.");
      const taken = await prisma.finDuePayment.findFirst({ where: { payoutId, cancelledAt: null, id: { not: id } }, select: { id: true } });
      if (taken) return no("That payout is already linked to another payment.");
    }
    const r = await prisma.finDuePayment.updateMany({ where: { id, paidAt: null, cancelledAt: null }, data: { payoutId } });
    if (r.count !== 1) return no("Payment not found.");
    await audit(actor, "FinDuePayment", id, payoutId ? "LINKED" : "UNLINKED", { payoutId, was: d.payoutId });
    refresh();
    return ok({ id });
  });
}

export async function cancelDuePayment(input: { id: string; reason: string }): Promise<Result<{ id: string }>> {
  return as(async (actor) => {
    if (!actor.isFinance && !actor.isMd) return no("Only Finance and the MD change payments due.");
    const reason = text(input?.reason, 300);
    if (reason.length < 5) return no("Say why it is no longer due.");
    const r = await prisma.finDuePayment.updateMany({ where: { id: text(input?.id, 40), cancelledAt: null, paidAt: null }, data: { cancelledAt: new Date(), cancelReason: reason } });
    if (r.count !== 1) return no("Only an unpaid payment can be removed.");
    await audit(actor, "FinDuePayment", input.id, "CANCELLED", null, reason);
    refresh();
    return ok({ id: input.id });
  });
}

// ------------------------------------------------------------
// Corporate credit (spec §4: due on the credit date, not 3 days before)
// ------------------------------------------------------------

export async function recordCorporateCredit(input: { invoiceId: string; poNumber: string; creditDate: string; note?: string }): Promise<Result<{ id: string; approved: boolean }>> {
  return as(async (actor) => {
    // Maker and approver differ (F16): Finance records, the MD approves.
    if (!actor.isFinance) return no("Only Finance records a purchase order.");
    const invoiceId = text(input?.invoiceId, 40);
    const inv = invoiceId ? await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true } }) : null;
    if (!inv) return no("Invoice not found.");
    const poNumber = text(input?.poNumber, 60);
    if (poNumber.length < 2) return no("Enter the purchase order number.");
    const day = String(input?.creditDate ?? "");
    if (!isRealDay(day) || day < istDayKey(new Date())) return no("Pick the credit date (today or later).");
    const note = text(input?.note, 300) || null;
    const data = { poNumber, creditDate: new Date(`${day}T00:00:00Z`), note, createdById: actor.userId, createdAt: new Date() };
    const active = await prisma.finCorporateCredit.findFirst({ where: { invoiceId, revokedAt: null }, select: { id: true, approvedAt: true } });
    if (active?.approvedAt) return no("Credit for this invoice is already approved by the MD. The MD can remove it first.");
    // A correction is a NEW record and the old one is withdrawn, never edited in
    // place: the MD approves a record by its id, so an approval is always for
    // exactly what the MD saw. If the MD approves the old one first, the
    // withdrawal finds it approved and the correction is refused.
    const row = await prisma.$transaction(async (tx) => {
      if (active) {
        const withdrawn = await tx.finCorporateCredit.updateMany({ where: { id: active.id, approvedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
        if (withdrawn.count !== 1) return null;
      }
      return tx.finCorporateCredit.create({ data: { invoiceId, ...data }, select: { id: true } });
    });
    if (!row) return no("The MD approved this credit a moment ago. The MD can remove it first.");
    await audit(actor, "FinCorporateCredit", row.id, active ? "CORRECTED" : "RECORDED", { invoiceId, poNumber, creditDate: day });
    refresh();
    return ok({ id: row.id, approved: false });
  });
}

/** The MD approves a credit Finance recorded. Pass its id, or the invoice id (Finance today). */
export async function approveCorporateCredit(input: { id?: string; invoiceId?: string }): Promise<Result<{ id: string }>> {
  return as(async (actor) => {
    if (!actor.isMd) return no("Only the MD approves corporate credit.");
    const id = text(input?.id, 40);
    const invoiceId = text(input?.invoiceId, 40);
    if (!id && !invoiceId) return no("Nothing waiting for approval.");
    const c = await prisma.finCorporateCredit.findFirst({ where: { ...(id ? { id } : { invoiceId }), approvedAt: null, revokedAt: null }, select: { id: true, createdById: true } });
    if (!c) return no("Nothing to approve: it was approved or removed already.");
    if (c.createdById === actor.userId) return no("You entered this purchase order, so Finance must enter it for you to approve.");
    const r = await prisma.finCorporateCredit.updateMany({ where: { id: c.id, approvedAt: null, revokedAt: null }, data: { approvedById: actor.userId, approvedAt: new Date() } });
    if (r.count !== 1) return no("Nothing to approve: it was approved or removed already.");
    await audit(actor, "FinCorporateCredit", c.id, "APPROVED");
    refresh();
    return ok({ id: c.id });
  });
}

export async function revokeCorporateCredit(input: { id: string; reason: string }): Promise<Result<{ id: string }>> {
  return as(async (actor) => {
    if (!actor.isMd) return no("Only the MD removes corporate credit.");
    const reason = text(input?.reason, 300);
    if (reason.length < 5) return no("Say why the credit is removed.");
    const r = await prisma.finCorporateCredit.updateMany({ where: { id: text(input?.id, 40), revokedAt: null }, data: { revokedAt: new Date() } });
    if (r.count !== 1) return no("Credit not found.");
    await audit(actor, "FinCorporateCredit", input.id, "REVOKED", null, reason);
    refresh();
    return ok({ id: input.id });
  });
}

// ------------------------------------------------------------
// Close an event with its final cost (number 4)
// ------------------------------------------------------------

export async function closeEvent(input: { eventKey: string; note?: string; services?: Record<string, "SAME" | "SEPARATE"> }): Promise<Result<{ eventKey: string }>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance closes an event.");
    const key = text(input?.eventKey, 80);
    const now = new Date();
    const todayKey = istDayKey(now);
    const event = (await loadFinEvents(prisma, now)).find((e) => e.key === key);
    if (!event || !event.eventKey) return no("Event not found.");
    if (event.eventKey > todayKey) return no("An event can be closed once it has happened.");
    if (await prisma.finEventClose.findUnique({ where: { eventKey: key }, select: { id: true } })) return no("This event is already closed.");
    // The cost is frozen here, so where a vendor's bill may or may not be for
    // the service in their agreed rate, Finance says which.
    const estimate = (await loadEventCosts(prisma, [event])).get(key)!;
    const answers = input?.services ?? {};
    const open = estimate.unclear.filter((u) => answers[u.vendorId] !== "SAME" && answers[u.vendorId] !== "SEPARATE");
    if (open.length) return no(`Say if the bill and the agreed rate are the same service or separate ones: ${open.map((u) => u.vendorName).join(", ")}.`);
    const separate = new Set(estimate.unclear.filter((u) => answers[u.vendorId] === "SEPARATE").map((u) => u.vendorId));
    const c = separate.size ? (await loadEventCosts(prisma, [event], separate)).get(key)! : estimate;
    await prisma.finEventClose.create({
      data: {
        eventKey: key,
        eventDate: new Date(`${event.eventKey}T00:00:00Z`),
        billed: event.billed,
        vendorCost: c.vendor,
        foodCost: c.food,
        staffCost: c.staff,
        otherCost: c.other,
        ownerShare: c.ownerShare,
        note: text(input?.note, 300) || null,
        closedById: actor.userId,
      },
    });
    await audit(actor, "FinEventClose", key, "CLOSED", { billed: event.billed, vendor: c.vendor, food: c.food, staff: c.staff, other: c.other, ...(estimate.unclear.length ? { services: estimate.unclear.map((u) => ({ vendorId: u.vendorId, agreed: u.agreed, billed: u.billed, answer: answers[u.vendorId] })) } : {}) });
    refresh();
    return ok({ eventKey: key });
  });
}
