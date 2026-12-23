// ============================================================
// finance-ops step 3: one tick of chasing (spec §5), from the HR-ops cron tick
// (fast lane, every 5 minutes, under its lease) while `finance_ops` is on.
//   1. match what is certain (receipts to bank lines / the gateway);
//   2. work out everything that has slipped (chase.ts) and keep one
//      FinChaseItem per slip, resolving those that are no longer true;
//   3. write the customer reminders due (15, 7, 3 days before the event) and
//      send the queued ones (reminders.ts: log-only unless sending is on);
//   4. queue the messages: Finance's 10:00 list and 18:30 close reminder, the
//      MD's one 11:00 summary, payment runs waiting for the MD (every working
//      day until decided), and the MD's immediate messages.
// Time is a parameter (`now`): tests pass simulated times, no fake timers.
// Every message goes through the HR-ops outbox (keyed, sandboxed outside
// production). Customer reminders go out only when reminders.ts says sending
// is on (STEP3.md S2); otherwise they are logged.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istDayKey, isWorkingDay, shiftDayKey, type WorkCalendar } from "@/lib/hr-ops/calendar";
import { enqueue, type Message } from "@/lib/hr-ops/server/engine-runner";
import { ensureFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import {
  at,
  chaseBillDue,
  chaseBillProof,
  chaseCash,
  chaseClose,
  chaseDuplicate,
  chaseEvent,
  chaseUnmatchedBankLine,
  chaseUnmatchedReceipt,
  customerReminder,
  dayLabel,
  duplicateBills,
  effectiveMdAt,
  FINANCE_DIGEST_AT,
  IMMEDIATE_MD_RULES,
  MD_SUMMARY_AT,
  needsFinanceNow,
  type ChaseIntent,
} from "@/lib/finance-ops/chase";
import { rupees, runTitle } from "@/lib/finance-ops/checks";
import { billDueDay, VENDOR_BILL_DUE_DAYS } from "@/lib/finance-ops/bill-due";
import { loadPaymentRows } from "./payments";
import { ANSWERED_TASK } from "./ask";
import { autoMatchReceipts, loadOpenBankLines, loadReceipts, matchedReceiptIds } from "./close";
import { reminderLiveSince, remindersLiveTemplate, sendQueuedReminders } from "./reminders";
import { chaseSince, financeCalendar, financeUserIds, loadEventDues, mdUserIds, salesHeadIds } from "./receivables";

const APP_URL = () => (process.env.NEXT_PUBLIC_APP_URL || "https://app.theveloriagrand.com").replace(/\/$/, "");
const MONEY_RULES = new Set(["LOW_PAID_15", "BALANCE_3", "EVENT_OVER", "CREDIT_OVERDUE"]);
/** Resolved this way, an item comes back if the slip returns (a payment cancelled, say). */
const AUTO_RESOLVED = new Set(["Paid", "Cleared", "Moved on", "Booking cancelled"]);

export interface FinanceTickResult {
  financeItemsOpen: number;
  financeItemsResolved: number;
  financeReminders: number;
  financeRemindersSent: number;
  financeMatched: number;
  financeMessages: number;
}

/** Everything that has slipped, as of `now`. */
export async function evaluateSlips(now: Date, cal: WorkCalendar): Promise<{ intents: ChaseIntent[]; events: Awaited<ReturnType<typeof loadEventDues>> }> {
  const since = await chaseSince(now);
  const intents: ChaseIntent[] = [];

  const events = await loadEventDues();
  for (const e of events) intents.push(...chaseEvent(e, now, cal));

  const [receipts, lines] = await Promise.all([loadReceipts(since), loadOpenBankLines(prisma, since)]);
  // Matched in the Daily close or on the bank page: both count.
  const matched = await matchedReceiptIds(receipts.filter((r) => r.method !== "CASH").map((r) => r.id));
  const cashIds = receipts.filter((r) => r.method === "CASH").map((r) => r.id);
  const deposited = new Set(
    cashIds.length ? (await prisma.finReceiptExplanation.findMany({ where: { kind: "CASH_NOT_BANKED", answer: "DEPOSITED", refId: { in: cashIds } }, select: { refId: true } })).map((r) => r.refId) : [],
  );
  for (const r of receipts) {
    if (r.method === "CASH") {
      if (!deposited.has(r.id)) {
        const i = chaseCash({ id: r.id, amount: r.amount, paidDay: r.day, label: r.label }, now, cal);
        if (i) intents.push(i);
      }
    } else if (!matched.has(r.id) && !r.gateway) {
      const i = chaseUnmatchedReceipt({ id: r.id, amount: r.amount, paidDay: r.day, label: r.label }, now, cal);
      if (i) intents.push(i);
    }
  }
  for (const l of lines) {
    if (istDayKey(l.importedAt) < since) continue;
    const i = chaseUnmatchedBankLine({ id: l.id, amount: l.credit, importedAt: l.importedAt, day: l.day, label: l.description }, now, cal);
    if (i) intents.push(i);
  }

  const closes = await prisma.finDailyClose.findMany({ where: { dayKey: { gte: since } }, select: { dayKey: true } });
  intents.push(...chaseClose(new Set(closes.map((c) => c.dayKey)), now, cal, since));

  // Vendor payments still missing their order, bill or proof (step-2 checks).
  const pending = await loadPaymentRows(prisma, { status: "PENDING", type: "VENDOR_PAYMENT", runId: null }, null);
  for (const p of pending) {
    if (p.check.proof.length === 0) continue;
    const created = await prisma.payout.findUnique({ where: { id: p.id }, select: { createdAt: true, bill: { select: { dueDate: true, approvedAt: true } } } });
    const dueDay = created?.bill ? billDueDay(created.bill) : null;
    intents.push(chaseBillProof({ payoutId: p.id, amount: p.amount, createdAt: created?.createdAt ?? now, payee: p.payee, missing: p.check.proof[0], dueDay }, cal));
  }

  // Vendor bills due within 3 days and not yet in a payment run (spec §5).
  // The bill's due date, else 7 days after approval (F19). Bills without a date
  // are chased from when chasing started, so switching on does not bring back
  // every old approved bill at once.
  const horizon = shiftDayKey(istDayKey(now), 3);
  const dueBills = await prisma.vendorBill.findMany({
    where: {
      OR: [
        { status: { in: ["DRAFT", "APPROVED"] }, dueDate: { not: null, lte: new Date(`${horizon}T00:00:00Z`) } },
        {
          status: "APPROVED",
          dueDate: null,
          approvedAt: { gte: new Date(`${since}T00:00:00+05:30`), lt: new Date(`${shiftDayKey(horizon, -VENDOR_BILL_DUE_DAYS + 1)}T00:00:00+05:30`) },
        },
      ],
    },
    select: {
      id: true, billNumber: true, vendorId: true, amount: true, nettedAdvanceAmount: true, dueDate: true, approvedAt: true, status: true, createdAt: true,
      payouts: { select: { amount: true, status: true, runId: true } },
    },
  });
  if (dueBills.length) {
    const vendors = await prisma.vendor.findMany({ where: { id: { in: [...new Set(dueBills.map((b) => b.vendorId))] } }, select: { id: true, name: true } });
    const vName = new Map(vendors.map((v) => [v.id, v.name]));
    for (const b of dueBills) {
      const paid = b.payouts.filter((x) => x.status === "PAID").reduce((t, x) => t + Number(x.amount), 0);
      const inRun = b.payouts.filter((x) => x.runId && (x.status === "PENDING" || x.status === "APPROVED")).reduce((t, x) => t + Number(x.amount), 0);
      const owed = Number(b.amount) - paid - Number(b.nettedAdvanceAmount) - inRun;
      const i = chaseBillDue({ billId: b.id, billNumber: b.billNumber, owed, dueDay: billDueDay(b)!, payee: vName.get(b.vendorId) ?? "Vendor", draft: b.status === "DRAFT", createdAt: b.createdAt }, now, cal);
      if (i) intents.push(i);
    }
  }

  // Possible duplicate bills (spec §7).
  const bills = await prisma.vendorBill.findMany({
    where: { status: { not: "CANCELLED" }, createdAt: { gte: new Date(now.getTime() - 60 * 86_400_000) } },
    select: { id: true, vendorId: true, amount: true, createdAt: true, billNumber: true },
  });
  const dups = duplicateBills(bills.map((b) => ({ ...b, amount: Number(b.amount) })));
  if (dups.length) {
    const vendors = await prisma.vendor.findMany({ where: { id: { in: [...new Set(bills.map((b) => b.vendorId))] } }, select: { id: true, name: true } });
    const vName = new Map(vendors.map((v) => [v.id, v.name]));
    const bById = new Map(bills.map((b) => [b.id, b]));
    for (const d of dups) {
      const b = bById.get(d.billId)!;
      intents.push(chaseDuplicate({ ...d, amount: Number(b.amount), payee: vName.get(b.vendorId) ?? "Vendor", createdAt: b.createdAt }, cal));
    }
  }

  return { intents: intents.filter((i) => i.from <= now), events };
}

/** Keep one item per slip; resolve what is no longer true. */
async function persist(intents: ChaseIntent[], now: Date, paidInvoices: Set<string>, cancelledInvoices: Set<string> = new Set()): Promise<{ resolved: number }> {
  const keys = intents.map((i) => i.key);
  const existing = await prisma.finChaseItem.findMany({ where: { OR: [{ key: { in: keys } }, { status: "OPEN" }] } });
  const byKey = new Map(existing.map((e) => [e.key, e]));
  for (const i of intents) {
    const row = byKey.get(i.key);
    const data = { title: i.title, detail: i.detail, amount: i.amount == null ? null : new Prisma.Decimal(i.amount.toFixed(2)), eventDay: i.eventDay, link: i.link, dueAt: i.dueAt, mdAt: i.mdAt };
    if (!row) {
      try {
        await prisma.finChaseItem.create({ data: { key: i.key, rule: i.rule, entityType: i.entityType, entityId: i.entityId, occurrence: i.occurrence, ...data, firstSeenAt: now } });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e; // a parallel tick made it
      }
    } else if (row.status === "OPEN") {
      await prisma.finChaseItem.update({ where: { id: row.id }, data });
    } else if (row.resolvedHow && AUTO_RESOLVED.has(row.resolvedHow)) {
      await prisma.finChaseItem.update({ where: { id: row.id }, data: { ...data, status: "OPEN", resolvedAt: null, resolvedHow: null } });
    }
  }
  const live = new Set(keys);
  const liveEntities = new Set(intents.map((i) => i.entityId));
  let resolved = 0;
  for (const row of existing) {
    if (row.status !== "OPEN" || live.has(row.key)) continue;
    const how = liveEntities.has(row.entityId)
      ? "Moved on"
      : MONEY_RULES.has(row.rule) && cancelledInvoices.has(row.entityId)
        ? "Booking cancelled"
        : MONEY_RULES.has(row.rule) && paidInvoices.has(row.entityId)
          ? "Paid"
          : "Cleared";
    const r = await prisma.finChaseItem.updateMany({ where: { id: row.id, status: "OPEN" }, data: { status: "RESOLVED", resolvedAt: now, resolvedHow: how } });
    resolved += r.count;
  }
  return { resolved };
}

const itemMsg = (row: { id: string }, m: Omit<Message, "userId" | "entityType" | "entityId" | "link"> & { link?: string }): Omit<Message, "userId"> => ({
  entityType: "FinChaseItem",
  entityId: row.id,
  link: m.link ?? "/finance/today",
  ...m,
});

export async function runFinanceOpsTick(
  now: Date = new Date(),
  /** Tests only: force the reminder template for this run (null = log-only). */
  opts: { liveTemplate?: string | null } = {},
): Promise<FinanceTickResult> {
  await ensureFinanceOpsGuards(prisma);
  const cal = await financeCalendar(now);
  const { matched } = await autoMatchReceipts(now);
  const { intents, events } = await evaluateSlips(now, cal);

  // Invoices with nothing left to pay, for "Paid" on resolved money items.
  const openInvoiceIds = new Set(events.map((e) => e.invoiceId));
  const moneyItems = await prisma.finChaseItem.findMany({ where: { status: "OPEN", rule: { in: [...MONEY_RULES] } }, select: { entityId: true } });
  const gone = [...new Set(moneyItems.map((m) => m.entityId).filter((id) => !openInvoiceIds.has(id)))];
  // Items for an event whose booking was cancelled resolve as such, not as "Paid" (the invoice stays open).
  const cancelledInvoices = new Set(
    gone.length ? (await prisma.invoice.findMany({ where: { id: { in: gone }, booking: { status: "CANCELLED" } }, select: { id: true } })).map((i) => i.id) : [],
  );
  const paidInvoices = new Set(gone.filter((id) => !cancelledInvoices.has(id)));
  const { resolved } = await persist(intents, now, paidInvoices, cancelledInvoices);

  // The person asked has finished their task: the item goes back to Finance
  // (it used to stay "Waiting" for good). waitingTaskId stays, as the record of it.
  const waiting = await prisma.finChaseItem.findMany({ where: { status: "OPEN", waitingForUserId: { not: null }, waitingTaskId: { not: null } }, select: { id: true, waitingTaskId: true } });
  if (waiting.length) {
    const answered = new Set((await prisma.hrTask.findMany({ where: { id: { in: waiting.map((w) => w.waitingTaskId!) }, status: { in: [...ANSWERED_TASK] } }, select: { id: true } })).map((t) => t.id));
    for (const w of waiting) {
      if (answered.has(w.waitingTaskId!)) await prisma.finChaseItem.updateMany({ where: { id: w.id, waitingTaskId: w.waitingTaskId }, data: { waitingForUserId: null } });
    }
  }

  // Customer reminders (15/7/3 days before). QUEUED only if sending is on right
  // now; a reminder written while it was off stays LOGGED and never goes out.
  // Turning sending on does not release every event already inside 15 days:
  // only an event that reaches a stage after sending went on is QUEUED.
  const liveTemplate = opts.liveTemplate !== undefined ? opts.liveTemplate : await remindersLiveTemplate();
  const liveSince = await reminderLiveSince(now, liveTemplate);
  const invoicesOf = new Map<string, string[]>();
  for (const e of events) invoicesOf.set(e.eventKey, [...(invoicesOf.get(e.eventKey) ?? []), e.invoiceId]);
  const due = events
    .map((e) => ({ e, r: customerReminder(e, now, APP_URL()) }))
    .filter((x): x is { e: (typeof events)[number]; r: NonNullable<ReturnType<typeof customerReminder>> } => !!x.r)
    // One reminder per event and stage: the invoice with most owed goes first.
    .sort((a, b) => b.r.amount - a.r.amount);
  let reminders = 0;
  for (const { e, r } of due) {
    const siblings = (invoicesOf.get(e.eventKey) ?? []).filter((id) => id !== r.invoiceId);
    const twin = siblings.length ? await prisma.finCustomerReminder.findFirst({ where: { invoiceId: { in: siblings }, stage: r.stage }, select: { id: true } }) : null;
    const queue = !!liveTemplate && !!liveSince && r.reachedAt >= liveSince;
    const status = twin ? "SKIPPED" : queue ? "QUEUED" : "LOGGED";
    const made = await prisma.finCustomerReminder.createMany({
      data: [{
        invoiceId: r.invoiceId, stage: r.stage, eventDay: r.eventDay, amount: new Prisma.Decimal(r.amount.toFixed(2)), dueDay: r.dueDay, link: r.link, text: r.text,
        status, template: status === "QUEUED" ? liveTemplate : null, createdAt: now,
        ...(twin ? { error: "Another invoice for this event was reminded at this stage" } : !queue && liveTemplate ? { error: "The event reached this stage before sending was switched on" } : {}),
      }],
      skipDuplicates: true,
    });
    if (made.count) {
      reminders++;
      if (status === "LOGGED") console.info(`[FINANCE_OPS_SANDBOX] customer reminder (${r.stage} days) for invoice ${r.invoiceId}: logged, not sent`);
    }
  }
  const { sent: remindersSent } = await sendQueuedReminders(now, liveTemplate);

  // ---- Messages ----
  const today = istDayKey(now);
  const working = isWorkingDay(cal, today);
  const [finance, md, open] = await Promise.all([financeUserIds(), mdUserIds(), prisma.finChaseItem.findMany({ where: { status: "OPEN" } })]);
  const messages: Message[] = [];
  const salesHeadAsked: string[] = [];
  const toAll = (users: string[], m: Omit<Message, "userId">) => users.forEach((userId) => messages.push({ ...m, userId }));

  for (const row of open) {
    const mdAt = effectiveMdAt({ ...row, eventDay: row.eventDay });
    const amount = row.amount == null ? "" : rupees(Number(row.amount));
    // Immediate messages to the MD (spec §5): unpaid event 2 days away, cash not deposited on time.
    if (mdAt && mdAt <= now && IMMEDIATE_MD_RULES.has(row.rule as never)) {
      const title = row.rule === "BALANCE_3"
        ? `Unpaid event on ${row.eventDay ? dayLabel(row.eventDay) : "soon"}: ${amount} due. Set a pay-by date or allow it`
        : `Cash of ${amount} was not deposited on time`;
      toAll(md, itemMsg(row, { kind: "ESCALATION", ruleKey: `md-${row.rule.toLowerCase()}`, occurrence: row.occurrence, title, priority: "CRITICAL", isEscalation: true }));
    }
    // The close not sent: Finance at 18:30, the MD at 10:30 the next working day.
    if (row.rule === "CLOSE_MISSING") {
      toAll(finance, itemMsg(row, { kind: "REMINDER", ruleKey: "close-reminder", occurrence: row.occurrence, title: `Send the daily close for ${dayLabel(row.occurrence)}`, priority: "HIGH", link: "/finance/daily-close" }));
      if (mdAt && mdAt <= now) {
        toAll(md, itemMsg(row, { kind: "ESCALATION", ruleKey: "md-close-missing", occurrence: row.occurrence, title: `Finance did not send the daily close for ${dayLabel(row.occurrence)}`, priority: "HIGH", isEscalation: true }));
      }
    }
    // Two calls and still unpaid 3 days before: the Sales Head helps (spec §3, §5).
    // Re-queued every tick until it is in the outbox (keyed, so it goes once):
    // salesHeadAskedAt is stamped only after the enqueue below succeeds.
    if (row.rule === "BALANCE_3" && row.callCount >= 2) {
      const event = events.find((e) => e.invoiceId === row.entityId);
      const heads = await salesHeadIds(event?.salesTeam ?? null);
      toAll(heads, itemMsg(row, { kind: "ESCALATION", ruleKey: "sales-head", occurrence: row.occurrence, title: `Finance called twice: ${amount} still due for an event on ${row.eventDay ? dayLabel(row.eventDay) : "soon"}. Please help`, priority: "HIGH", isEscalation: true, link: row.link ?? "/invoices" }));
      if (heads.length && !row.salesHeadAskedAt) salesHeadAsked.push(row.id);
    }
  }

  // Bank details changed: the MD at once (spec §5).
  const changed = await prisma.finVendorBankAccount.findMany({ where: { status: "PENDING" }, select: { id: true } });
  for (const a of changed) {
    toAll(md, { kind: "ESCALATION", ruleKey: "md-bank-changed", occurrence: a.id, entityType: "FinVendorBankAccount", entityId: a.id, title: "A vendor's bank details changed. Their payments are held until you check", link: "/finance/approve-payments", priority: "CRITICAL", isEscalation: true });
  }

  if (working) {
    // Finance: one list at 10:00 of what needs acting on today.
    const forFinance = open.filter((r) => needsFinanceNow({ ...r, eventDay: r.eventDay }, now));
    if (now >= at(today, FINANCE_DIGEST_AT) && forFinance.length) {
      for (const userId of finance) {
        messages.push({ userId, kind: "DIGEST", ruleKey: "finance-today", occurrence: today, entityType: "FinOpsDigest", entityId: userId, link: "/finance/today", priority: "NORMAL", title: `Finance today: ${forFinance.length} ${forFinance.length === 1 ? "thing" : "things"} to act on` });
      }
    }
    // The MD: one summary at 11:00, and each payment run waiting for approval, every working day until decided.
    if (now >= at(today, MD_SUMMARY_AT)) {
      const forMd = open.filter((r) => {
        const t = effectiveMdAt({ ...r, eventDay: r.eventDay });
        return t && t <= now;
      });
      const runs = await prisma.finPaymentRun.findMany({ where: { status: "SUBMITTED" }, orderBy: { runDate: "asc" } });
      const waitingRuns: { id: string; title: string; n: number; total: number }[] = [];
      for (const run of runs) {
        const agg = await prisma.payout.aggregate({ where: { runId: run.id, status: "PENDING" }, _count: { _all: true }, _sum: { amount: true } });
        if (agg._count._all > 0) waitingRuns.push({ id: run.id, title: runTitle(run.runDate.toISOString().slice(0, 10), run.kind), n: agg._count._all, total: Number(agg._sum.amount ?? 0) });
      }
      const count = forMd.length + waitingRuns.length;
      if (count) {
        toAll(md, { kind: "DIGEST", ruleKey: "md-summary", occurrence: today, entityType: "FinOpsDigest", entityId: "md", link: "/finance/today", priority: "HIGH", title: `Finance: ${count} ${count === 1 ? "item needs" : "items need"} you today` });
      }
      for (const r of waitingRuns) {
        toAll(md, { kind: "REMINDER", ruleKey: "run-waiting", occurrence: today, entityType: "FinPaymentRun", entityId: r.id, link: "/finance/approve-payments", priority: "HIGH", title: `${r.title} waiting for your approval: ${r.n} ${r.n === 1 ? "payment" : "payments"}, ${rupees(r.total)}` });
      }
    }
  }

  const queued = messages.length ? (await enqueue(messages, now)).length : 0;
  if (salesHeadAsked.length) await prisma.finChaseItem.updateMany({ where: { id: { in: salesHeadAsked }, salesHeadAskedAt: null }, data: { salesHeadAskedAt: now } });
  const stillOpen = await prisma.finChaseItem.count({ where: { status: "OPEN" } });
  return { financeItemsOpen: stillOpen, financeItemsResolved: resolved, financeReminders: reminders, financeRemindersSent: remindersSent, financeMatched: matched, financeMessages: queued };
}
