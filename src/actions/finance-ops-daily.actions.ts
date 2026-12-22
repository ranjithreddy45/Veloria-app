"use server";

// ============================================================
// finance-ops step 3: acting on what slipped, bank matching and the Daily close
// (docs/finance-ops/SPEC.md §5, §7; docs/finance-ops/STEP3.md).
// Every action needs the finance_ops switch. Every action is written to the
// HR-ops audit log. Nothing here creates, edits or deletes a receipt.
// ============================================================

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { finGate, type FinActor } from "@/lib/finance-ops/server/actor";
import { finGuardMessage, isFinGuardError } from "@/lib/finance-ops/db-guards";
import { writeHrOpsAudit } from "@/lib/hr-ops/server/context";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { dateRefusal, RULE_DO } from "@/lib/finance-ops/chase";
import { askPerson } from "@/lib/finance-ops/server/ask";
import { autoMatchReceipts, closeView, linkReceipt, type ExplainKind } from "@/lib/finance-ops/server/close";
import { importBankCsv } from "@/actions/finance-bank.actions";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

function refresh() {
  revalidatePath("/finance/today");
  revalidatePath("/finance/daily-close");
}

class Refusal extends Error {}

async function as<T>(fn: (actor: FinActor) => Promise<Result<T>>): Promise<Result<T>> {
  const g = await finGate();
  if (!g.ok) return no(g.error);
  try {
    return await fn(g.actor);
  } catch (e) {
    if (isFinGuardError(e)) {
      await writeHrOpsAudit({ entityType: "FinanceOps", entityId: g.actor.userId, action: "GUARD_REFUSED", newValue: finGuardMessage(e), actorId: g.actor.userId });
      return no(finGuardMessage(e));
    }
    if (e instanceof Refusal) return no(e.message);
    console.error("[FINANCE_OPS_DAILY]", e);
    return no("Something went wrong. Nothing was changed.");
  }
}

const text = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const financeOrMd = (a: FinActor) => a.isFinance || a.isMd;

async function openItem(id: string) {
  const item = await prisma.finChaseItem.findUnique({ where: { id: text(id, 64) } });
  if (!item || item.status !== "OPEN") throw new Refusal("This item is already resolved. Refresh to see the current list.");
  return item;
}

// ------------------------------------------------------------
// The three actions on an item (spec §5): do it, ask, give a date
// ------------------------------------------------------------

/** "Call": record that the customer was called and what they said. The item stays until the money arrives. */
export async function recordCall(input: { itemId: string; note: string }): Promise<Result<{ calls: number }>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance records calls here.");
    const item = await openItem(input?.itemId);
    if (RULE_DO[item.rule as keyof typeof RULE_DO]?.kind !== "CALL") return no("This item is not a call.");
    const note = text(input?.note);
    if (note.length < 3) return no("Write what the customer said.");
    const row = await prisma.finChaseItem.update({
      where: { id: item.id },
      data: { callCount: { increment: 1 }, lastAction: "CALLED", lastActionAt: new Date(), lastActionById: actor.userId, lastActionNote: note },
      select: { callCount: true },
    });
    await writeHrOpsAudit({ entityType: "FinChaseItem", entityId: item.id, action: "CALLED", newValue: note, actorId: actor.userId });
    refresh();
    return ok({ calls: row.callCount });
  });
}

/** "Not a duplicate" and the like: the slip is settled by Finance's word, with a reason. */
export async function resolveItem(input: { itemId: string; note: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance can do this.");
    const item = await openItem(input?.itemId);
    if (RULE_DO[item.rule as keyof typeof RULE_DO]?.kind !== "RESOLVE") return no("This item clears itself once the record is fixed.");
    const note = text(input?.note);
    if (note.length < 5) return no("Say why, in a few words.");
    await prisma.finChaseItem.update({
      where: { id: item.id },
      data: { status: "RESOLVED", resolvedAt: new Date(), resolvedHow: "Done by Finance", lastAction: "DONE", lastActionAt: new Date(), lastActionById: actor.userId, lastActionNote: note },
    });
    await writeHrOpsAudit({ entityType: "FinChaseItem", entityId: item.id, action: "RESOLVED", reason: note, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

/** "Ask": the person responsible gets a task with a deadline; the item shows who it waits for. */
export async function askAboutItem(input: { itemId: string; userId: string; note: string }): Promise<Result<{ taskId: string | null }>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance asks from here.");
    const item = await openItem(input?.itemId);
    const userId = text(input?.userId, 64);
    const note = text(input?.note);
    if (!userId) return no("Pick who to ask.");
    if (userId === actor.userId) return no("Pick someone other than yourself.");
    if (note.length < 5) return no("Write what you need from them.");
    const user = await prisma.user.findFirst({ where: { id: userId, isActive: true }, select: { id: true } });
    if (!user) return no("That person is not an active user.");
    const asked = await askPerson({ askedById: actor.userId, userId, title: `${item.title}: ${note}`.slice(0, 180), detail: `${item.detail ?? ""}\n${note}`, link: item.link ?? "/finance/today", entityId: item.id });
    await prisma.finChaseItem.update({
      where: { id: item.id },
      data: { waitingForUserId: userId, waitingTaskId: asked.taskId, askedAt: new Date(), lastAction: "ASKED", lastActionAt: new Date(), lastActionById: actor.userId, lastActionNote: note },
    });
    await writeHrOpsAudit({ entityType: "FinChaseItem", entityId: item.id, action: "ASKED", field: "waitingForUserId", newValue: userId, reason: note, actorId: actor.userId });
    refresh();
    return ok({ taskId: asked.taskId });
  });
}

/** "Give a date": the item waits until then. A date can be moved once (spec §5). */
export async function giveDate(input: { itemId: string; day: string; note: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance gives dates here.");
    const item = await openItem(input?.itemId);
    const day = text(input?.day, 10);
    const note = text(input?.note);
    const refusal = dateRefusal(item, day, istDayKey(new Date()));
    if (refusal) return no(refusal);
    if (note.length < 3) return no("Say what happens by then.");
    const moved = await prisma.finChaseItem.updateMany({
      where: { id: item.id, dateSetCount: item.dateSetCount },
      data: { promisedDate: new Date(`${day}T00:00:00Z`), dateSetCount: { increment: 1 }, lastAction: "DATE_GIVEN", lastActionAt: new Date(), lastActionById: actor.userId, lastActionNote: note },
    });
    if (moved.count !== 1) return no("Someone changed this at the same moment. Refresh and try again.");
    await writeHrOpsAudit({ entityType: "FinChaseItem", entityId: item.id, action: item.dateSetCount ? "DATE_MOVED" : "DATE_GIVEN", field: "promisedDate", oldValue: item.promisedDate?.toISOString().slice(0, 10) ?? null, newValue: day, reason: note, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

// ------------------------------------------------------------
// The MD, 2 days before an unpaid event: pay by a date, or allow (spec §5)
// ------------------------------------------------------------

export async function mdDecide(input: { itemId: string; decision: "PAY_BY" | "ALLOWED"; day?: string; note: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isMd) return no("Only the MD decides this.");
    const item = await openItem(input?.itemId);
    if (item.rule !== "BALANCE_3") return no("This decision is only for an unpaid event close to its date.");
    const note = text(input?.note);
    if (note.length < 3) return no("Add a short note.");
    const decision = input?.decision === "ALLOWED" ? "ALLOWED" : "PAY_BY";
    let promised: Date | undefined;
    if (decision === "PAY_BY") {
      const day = text(input?.day, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < istDayKey(new Date())) return no("Pick a pay-by date from today on.");
      promised = new Date(`${day}T00:00:00Z`);
    }
    await prisma.finChaseItem.update({
      where: { id: item.id },
      data: { mdDecision: decision, mdDecidedAt: new Date(), mdDecidedById: actor.userId, lastAction: decision === "PAY_BY" ? "MD_PAY_BY" : "MD_ALLOWED", lastActionAt: new Date(), lastActionById: actor.userId, lastActionNote: note, ...(promised ? { promisedDate: promised } : {}) },
    });
    await writeHrOpsAudit({ entityType: "FinChaseItem", entityId: item.id, action: decision === "PAY_BY" ? "MD_PAY_BY" : "MD_ALLOWED_UNPAID", newValue: promised?.toISOString().slice(0, 10) ?? null, reason: note, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

// ------------------------------------------------------------
// Bank statement import and matching (spec §7)
// ------------------------------------------------------------

/**
 * Import a statement file inside the Daily close. Reuses the bank module's
 * import (re-importing the same lines is a no-op: unique on account + line),
 * then matches what is certain.
 */
export async function importStatement(input: { bankAccountId: string; csv: string }): Promise<Result<{ imported: number; duplicates: number; skipped: number; matched: number }>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance imports bank statements.");
    const csv = typeof input?.csv === "string" ? input.csv : "";
    if (!csv.trim()) return no("Choose the statement file (CSV).");
    if (csv.length > 5_000_000) return no("The file is too large. Export one day or one week at a time.");
    const r = await importBankCsv(text(input?.bankAccountId, 64), csv);
    if (!r.success) return no(r.error === "Not authorized." ? "Your role can't import bank statements. Ask an admin." : r.error);
    const m = await autoMatchReceipts(new Date());
    await writeHrOpsAudit({ entityType: "FinBankStatement", entityId: text(input?.bankAccountId, 64), action: "IMPORTED", newValue: `${r.data.imported} new, ${r.data.duplicates} already imported, ${m.matched} matched`, actorId: actor.userId });
    refresh();
    return ok({ ...r.data, matched: m.matched });
  });
}

/** "Yes, match it": confirm a suggested match. */
export async function confirmMatch(input: { paymentId: string; bankTxnId: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance confirms matches.");
    const paymentId = text(input?.paymentId, 64);
    const bankTxnId = text(input?.bankTxnId, 64);
    const [pay, line] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId }, select: { status: true, amount: true, method: true } }),
      prisma.finBankTxn.findUnique({ where: { id: bankTxnId }, select: { status: true, credit: true } }),
    ]);
    if (!pay || pay.status !== "COMPLETED") return no("That receipt is not a completed receipt.");
    if (pay.method === "CASH") return no("Cash is deposited, not matched. Use \"Deposited, add slip\".");
    if (!line || !(Number(line.credit) > 0)) return no("That bank line is not money in.");
    if (Math.round(Number(pay.amount) * 100) !== Math.round(Number(line.credit) * 100)) return no("The amounts differ. Ask the person who made the receipt instead.");
    const linked = await linkReceipt(paymentId, bankTxnId, "CONFIRMED", actor.userId);
    if (!linked) return no("One of them was matched already. Refresh to see the current list.");
    await writeHrOpsAudit({ entityType: "Payment", entityId: paymentId, action: "MATCHED_TO_BANK", newValue: bankTxnId, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

const ANSWERS: Record<ExplainKind, string[]> = {
  BANK_NO_RECEIPT: ["ASK", "NOT_A_RECEIPT"],
  CASH_NOT_BANKED: ["DEPOSITED", "BANK_TOMORROW"],
  RECEIPT_NO_MONEY: ["ASK", "BANK_DELAYED"],
};

/** Finance's answer for something that did not match (screen 2). One per item per day. */
export async function explainReceipt(input: { kind: ExplainKind; refId: string; answer: string; note?: string; slipRef?: string; askUserId?: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!financeOrMd(actor)) return no("Only Finance explains receipts.");
    const kind = input?.kind;
    if (!kind || !(kind in ANSWERS)) return no("Unknown item.");
    const answer = text(input?.answer, 20);
    if (!ANSWERS[kind].includes(answer)) return no("Pick one of the answers.");
    const refId = text(input?.refId, 64);
    const note = text(input?.note) || null;
    const slipRef = text(input?.slipRef, 60) || null;
    const day = istDayKey(new Date());

    if (kind === "BANK_NO_RECEIPT") {
      const line = await prisma.finBankTxn.findUnique({ where: { id: refId }, select: { status: true, description: true, credit: true } });
      if (!line || line.status !== "UNMATCHED") return no("That bank line is already dealt with.");
    } else {
      const pay = await prisma.payment.findUnique({ where: { id: refId }, select: { status: true, method: true } });
      if (!pay || pay.status !== "COMPLETED") return no("That receipt is not a completed receipt.");
      if ((kind === "CASH_NOT_BANKED") !== (pay.method === "CASH")) return no("That answer does not fit this receipt.");
    }
    if (answer === "DEPOSITED" && !slipRef) return no("Enter the deposit slip number.");
    if (answer === "NOT_A_RECEIPT" && (!note || note.length < 5)) return no("Say what this money is (for example a cash deposit of receipts already recorded, interest or a vendor refund).");

    let askedUser: string | null = null;
    if (answer === "ASK") {
      askedUser = text(input?.askUserId, 64);
      if (!askedUser) return no("Pick who to ask.");
      if (askedUser === actor.userId) return no("Pick someone other than yourself.");
      const u = await prisma.user.findFirst({ where: { id: askedUser, isActive: true }, select: { id: true } });
      if (!u) return no("That person is not an active user.");
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.finReceiptExplanation.create({ data: { dayKey: day, kind, refId, answer, note, slipRef, byId: actor.userId } });
        if (answer === "NOT_A_RECEIPT") {
          const r = await tx.finBankTxn.updateMany({ where: { id: refId, status: "UNMATCHED" }, data: { status: "IGNORED" } });
          if (r.count !== 1) throw new Refusal("That bank line is already dealt with.");
        }
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("This was already explained today.");
      throw e;
    }
    if (askedUser) {
      const what = kind === "BANK_NO_RECEIPT" ? "Money arrived in the bank with no receipt. Whose payment is it?" : "A receipt was made but the money is not in the bank. Please check it.";
      await askPerson({ askedById: actor.userId, userId: askedUser, title: what, detail: note ?? what, link: kind === "BANK_NO_RECEIPT" ? "/finance/daily-close" : "/invoices", entityId: refId });
    }
    await writeHrOpsAudit({ entityType: kind === "BANK_NO_RECEIPT" ? "FinBankTxn" : "Payment", entityId: refId, action: `EXPLAINED_${answer}`, newValue: slipRef ?? askedUser, reason: note, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

/** Close the day. Refused while anything is unexplained (spec test 8). */
export async function closeDay(): Promise<Result<{ day: string }>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance closes the day.");
    const now = new Date();
    await autoMatchReceipts(now);
    const v = await closeView(now);
    if (v.closed) return no("Today is already closed.");
    if (v.left > 0) return no(`${v.left} ${v.left === 1 ? "item still needs" : "items still need"} an explanation. Explain each one, then close the day.`);
    try {
      await prisma.finDailyClose.create({ data: { dayKey: v.day, closedById: actor.userId, receipts: v.receipts, matched: v.matched, explained: v.rows.length } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("Today is already closed.");
      throw e;
    }
    await writeHrOpsAudit({ entityType: "FinDailyClose", entityId: v.day, action: "CLOSED", newValue: `${v.matched} of ${v.receipts} matched, ${v.rows.length} explained`, actorId: actor.userId });
    refresh();
    return ok({ day: v.day });
  });
}

// ------------------------------------------------------------
// Corporate credit (spec §4): due on the credit date once the MD approves it
// ------------------------------------------------------------

export async function addCreditTerm(input: { invoiceId: string; poNumber: string; creditDate: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance records a purchase order.");
    const invoiceId = text(input?.invoiceId, 64);
    const poNumber = text(input?.poNumber, 60);
    const day = text(input?.creditDate, 10);
    if (poNumber.length < 2) return no("Enter the purchase order number.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < istDayKey(new Date())) return no("Pick the credit date (today or later).");
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true } });
    if (!inv) return no("Invoice not found.");
    const existing = await prisma.finCreditTerm.findUnique({ where: { invoiceId } });
    if (existing?.approvedAt) return no("Credit for this invoice is already approved by the MD.");
    if (existing) await prisma.finCreditTerm.update({ where: { invoiceId }, data: { poNumber, creditDate: new Date(`${day}T00:00:00Z`), addedById: actor.userId, addedAt: new Date() } });
    else await prisma.finCreditTerm.create({ data: { invoiceId, poNumber, creditDate: new Date(`${day}T00:00:00Z`), addedById: actor.userId } });
    await writeHrOpsAudit({ entityType: "FinCreditTerm", entityId: invoiceId, action: "CREDIT_PROPOSED", newValue: `${poNumber} until ${day}`, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

export async function approveCreditTerm(input: { invoiceId: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isMd) return no("Only the MD approves credit.");
    const invoiceId = text(input?.invoiceId, 64);
    const t = await prisma.finCreditTerm.findUnique({ where: { invoiceId } });
    if (!t || t.approvedAt) return no("Nothing waiting for approval.");
    if (t.addedById === actor.userId) return no("You entered this purchase order, so Finance must enter it for you to approve.");
    await prisma.finCreditTerm.update({ where: { invoiceId }, data: { approvedById: actor.userId, approvedAt: new Date() } });
    await writeHrOpsAudit({ entityType: "FinCreditTerm", entityId: invoiceId, action: "CREDIT_APPROVED", actorId: actor.userId });
    refresh();
    return ok(null);
  });
}
