// ============================================================
// Finance's tasks for a day: gathers every piece of work already recorded for
// Finance (routine, chasing, bills, payments, staff claims, cancellations,
// tasks given to them) and hands it to the pure rules in ../day-tasks.ts.
// Read-only: nobody types anything extra. MD and Finance only: the page checks.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { addWorkingDays, isWorkingDay, istDayKey, istTime, shiftDayKey, weekdayOf, workingWindow } from "@/lib/hr-ops/calendar";
import { runTitle } from "@/lib/finance-ops/checks";
import { billDueDay } from "@/lib/finance-ops/bill-due";
import { CLOSE_BY, dayLabel, daysBetween } from "@/lib/finance-ops/chase";
import type { SlipRow } from "@/lib/finance-ops/accountability";
import { chaseWeight, countDay, countPeople, CUSTOMER, NOBODY, orderDay, taskOnDay, type DayCount, type DayTask, type Importance, type Keys, type TaskFact } from "@/lib/finance-ops/day-tasks";
import { fixCheckLabel } from "@/lib/fix-list/labels";
import { parseChain } from "@/lib/hr/claim-chain";
import { answeredTasks, loadActs, loadEvents } from "./accountability";
import { closeView } from "./close";
import { loadFinEvents } from "./money";
import { chaseSince, financeCalendar, financeUserIds, mdUserIds } from "./receivables";

const num = (d: Prisma.Decimal | null | undefined) => (d == null ? null : Number(d));
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
const key = (d: Date) => d.toISOString().slice(0, 10); // @db.Date
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const OPS = "team:ops";
const STRIP_DAYS = 7;

export interface DayView {
  day: string;
  today: string;
  since: string;
  /** Sunday or a holiday: no daily routine. */
  off: boolean;
  count: DayCount;
  rows: (DayTask & { who: string })[];
  people: { key: string; name: string; done: number; open: number; late: number }[];
  /** Other things Finance recorded that day, e.g. "Recorded a receipt" × 4. */
  also: { what: string; n: number }[];
  /** The last days up to `today`, oldest first. */
  strip: { day: string; off: boolean; count: DayCount }[];
}

/** A usable day: the one asked for, never before the controls began or in the future. */
export function pickDay(asked: string | undefined, since: string, today: string): string {
  return asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) && asked >= since && asked <= today ? asked : today;
}

export async function loadDayTasks(asked: string | undefined, now: Date): Promise<DayView> {
  const today = istDayKey(now);
  const [cal, since, finance, mds, ops] = await Promise.all([
    financeCalendar(now),
    chaseSince(now),
    financeUserIds(),
    mdUserIds(),
    prisma.hrOpsRoleGrant.findMany({ where: { role: "EVENT_OPERATIONS", revokedAt: null, user: { isActive: true } }, select: { userId: true } }),
  ]);
  const day = pickDay(asked, since, today);
  const stripFrom = [shiftDayKey(today, 1 - STRIP_DAYS), since].sort().at(-1)!;
  const first = day < stripFrom ? day : stripFrom;
  const windowStart = istTime(first, "00:00");

  const FINANCE = finance.length === 1 ? finance[0] : "team:finance";
  const MD = mds.length === 1 ? mds[0] : "team:md";
  const opsIds = uniq(ops.map((o) => o.userId));
  const EVENT_OPS = opsIds.length === 1 ? opsIds[0] : OPS;
  const keys: Keys = { finance: FINANCE, md: MD, financeIds: new Set(finance) };
  const endOf = (d: string) => workingWindow(cal, d)?.end ?? istTime(d, cal.workEnd);
  /** Still open, or finished inside the window. */
  const alive = (at: Date | null | undefined) => !at || at >= windowStart;

  const [items, closes, statements, bankAccounts, close, runs, pendingPayouts, payouts, bills, dues, vendorAccounts, credits, claims, claimEvents, invoiceCancels, paymentWork, hrTasks, crmTasks, fixes, events, decided] = await Promise.all([
    prisma.finChaseItem.findMany({ where: { OR: [{ status: "OPEN" }, { resolvedAt: { gte: windowStart } }] } }),
    prisma.finDailyClose.findMany({ where: { dayKey: { gte: first } } }),
    prisma.hrOpsAuditEvent.findMany({ where: { entityType: "FinBankStatement", action: "IMPORTED", createdAt: { gte: windowStart } }, orderBy: { createdAt: "asc" }, select: { actorId: true, createdAt: true } }),
    prisma.finBankAccount.count({ where: { isActive: true } }),
    closeView(now),
    prisma.finPaymentRun.findMany({ where: { OR: [{ status: { not: "DECIDED" } }, { decidedAt: { gte: windowStart } }] } }),
    prisma.payout.findMany({ where: { status: "PENDING" }, select: { id: true, runId: true, amount: true } }),
    prisma.payout.findMany({
      where: { approvedAt: { not: null }, OR: [{ status: "APPROVED" }, { status: "PAID", paidAt: { gte: windowStart } }] },
      select: { id: true, amount: true, status: true, approvedAt: true, paidAt: true, recordedById: true, description: true, billId: true, vendor: { select: { name: true } } },
    }),
    prisma.vendorBill.findMany({ where: { OR: [{ status: "DRAFT" }, { status: "APPROVED" }] } }),
    prisma.finDuePayment.findMany({ where: { cancelledAt: null, OR: [{ paidAt: null }, { paidAt: { gte: windowStart } }] } }),
    prisma.finVendorBankAccount.findMany({ where: { OR: [{ status: "PENDING" }, { calledAt: { gte: windowStart } }, { approvedAt: { gte: windowStart } }, { retiredAt: { gte: windowStart }, approvedAt: null }] } }),
    prisma.finCorporateCredit.findMany({ where: { OR: [{ approvedAt: null, revokedAt: null }, { approvedAt: { gte: windowStart } }, { approvedAt: null, revokedAt: { gte: windowStart } }] } }),
    prisma.hrReimbursementClaim.findMany({ where: { status: { in: ["PENDING", "PENDING_L2", "APPROVED"] }, runId: null }, select: { id: true, amount: true, status: true, approvalChain: true, stageIndex: true, createdAt: true } }),
    prisma.hrClaimEvent.findMany({ where: { createdAt: { gte: new Date(windowStart.getTime() - 60 * 86_400_000) } }, orderBy: { createdAt: "asc" }, select: { id: true, claimId: true, action: true, actorId: true, createdAt: true, claim: { select: { amount: true } } } }),
    prisma.invoice.findMany({ where: { cancelPending: true, status: { not: "CANCELLED" } }, select: { id: true, invoiceNumber: true, totalAmount: true, cancelReason: true, cancelRequestedAt: true, updatedAt: true } }),
    prisma.payment.findMany({
      where: { OR: [{ cancelPending: true, status: { not: "CANCELLED" } }, { status: "PENDING", receiptUploadedAt: { not: null } }] },
      select: { id: true, amount: true, cancelPending: true, cancelReason: true, cancelRequestedAt: true, receiptNumber: true, receiptUploadedAt: true, updatedAt: true, invoice: { select: { id: true, invoiceNumber: true } } },
    }),
    prisma.hrTask.findMany({
      where: { assignee: { userId: { in: finance } }, status: { not: "CANCELLED" }, OR: [{ status: { notIn: ["SUBMITTED", "COMPLETED"] } }, { submittedAt: { gte: windowStart } }, { completedAt: { gte: windowStart } }] },
      select: { id: true, title: true, code: true, priority: true, status: true, assignedAt: true, submittedAt: true, completedAt: true, currentDueAt: true, dependsOnText: true, delayReason: true, assignee: { select: { userId: true } }, assignedBy: { select: { name: true } } },
    }),
    prisma.task.findMany({
      where: { assigneeId: { in: finance }, OR: [{ status: { not: "DONE" } }, { completedAt: { gte: windowStart } }] },
      select: { id: true, title: true, priority: true, status: true, createdAt: true, completedAt: true, dueDate: true, assigneeId: true },
    }),
    prisma.fixListItem.findMany({ where: { ownerUserId: { in: finance }, OR: [{ resolvedAt: null, dismissedAt: null }, { resolvedAt: { gte: windowStart } }, { dismissedAt: { gte: windowStart } }] } }),
    loadFinEvents(prisma, now),
    loadEvents(windowStart, now),
  ]);

  const overEvents = events.filter((e) => e.eventKey && e.eventKey >= since && e.eventKey < today);
  const approvedBills = bills.filter((b) => b.status === "APPROVED");
  const [acts, taskDone, works, vendors, eventCloses, billPayouts] = await Promise.all([
    loadActs(items),
    answeredTasks(uniq(items.map((i) => i.waitingTaskId))),
    prisma.finWorkConfirmation.findMany({ where: { billId: { in: approvedBills.map((b) => b.id) } } }),
    prisma.vendor.findMany({ where: { id: { in: uniq([...bills, ...vendorAccounts].map((b) => b.vendorId)) } }, select: { id: true, name: true } }),
    prisma.finEventClose.findMany({ where: { eventKey: { in: overEvents.map((e) => e.key) } }, select: { eventKey: true, closedAt: true, closedById: true } }),
    prisma.payout.findMany({ where: { billId: { in: approvedBills.map((b) => b.id) }, status: "PAID" }, select: { billId: true, amount: true } }),
  ]);
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
  const facts: TaskFact[] = [];

  // ---- every working day: the statement, then the close ----
  for (let d = first; d <= today; d = shiftDayKey(d, 1)) {
    if (d < since || !isWorkingDay(cal, d)) continue;
    const from = istTime(d, "00:00");
    const until = new Date(istTime(shiftDayKey(d, 1), "00:00").getTime() - 1);
    const s = statements.find((x) => istDayKey(x.createdAt) === d);
    if (bankAccounts) {
      facts.push({
        key: `statement:${d}`, title: "Import the bank statement", detail: "Every working day", amount: null, link: "/finance/daily-close", importance: "IMPORTANT",
        why: "Receipts are checked against it.", needs: null, holdsUp: "Matching receipts and the Daily close", from, until, due: istTime(d, CLOSE_BY), holder: FINANCE,
        done: s ? { at: s.createdAt, byId: s.actorId, how: "Imported" } : null,
      });
    }
    const c = closes.find((x) => x.dayKey === d);
    const needs = d === today && !c ? [bankAccounts && !s ? "Today's bank statement" : null, close.left ? `${many(close.left, "receipt or bank line", "receipts or bank lines")} to explain` : null].filter(Boolean).join(", then ") : "";
    facts.push({
      key: `close:${d}`, title: "Send the Daily close", detail: "Every working day by 6:30 PM", amount: null, link: "/finance/daily-close", importance: "IMPORTANT",
      why: "It confirms the day's money.", needs: needs || null, holdsUp: null, from, until, due: istTime(d, CLOSE_BY), holder: FINANCE, done: c ? { at: c.closedAt, byId: c.closedById, how: "Closed the day" } : null,
    });
  }

  // ---- what has slipped (the chasing) ----
  const slipOf = (i: (typeof items)[number]): SlipRow => ({ ...i, taskDoneAt: i.waitingTaskId ? (taskDone.get(i.waitingTaskId) ?? null) : null });
  for (const i of items) {
    facts.push({
      key: i.id, title: i.title, detail: i.detail, amount: num(i.amount), link: i.link ?? "/finance/today",
      ...chaseWeight(i.rule, { eventDay: i.eventDay, dueDay: i.rule === "BILL_DUE_SOON" ? i.occurrence : null, today, detail: i.detail }),
      // On its own day a close is the routine task above; from the next day it is something missed.
      from: i.rule === "CLOSE_MISSING" ? istTime(shiftDayKey(i.occurrence, 1), "00:00") : i.firstSeenAt,
      due: i.rule === "CLOSE_MISSING" || i.firstSeenAt < i.dueAt ? i.dueAt : addWorkingDays(cal, i.firstSeenAt, 1),
      holder: FINANCE, done: null, chase: { row: slipOf(i), eventDay: i.eventDay, acts: acts.get(i.id) ?? [], mdDecidedById: i.mdDecidedById },
    });
  }

  // ---- payment runs: Finance sends, the MD decides ----
  const inRun = (id: string) => pendingPayouts.filter((p) => p.runId === id);
  const sum = (ps: { amount: Prisma.Decimal }[]) => ps.reduce((t, p) => t + Number(p.amount), 0);
  for (const r of runs) {
    const runDay = key(r.runDate);
    const mine = inRun(r.id);
    if (r.submittedAt || mine.length) {
      facts.push({
        key: `run:${r.id}`, title: `Send ${runTitle(runDay, r.kind)} to the MD`, detail: mine.length ? many(mine.length, "payment") : null, amount: mine.length ? sum(mine) : null, link: "/finance/payment-runs", importance: "IMPORTANT",
        why: "Vendors are paid only through a run.", needs: null, holdsUp: "The vendor payments in it", from: r.createdAt, due: endOf(runDay), holder: FINANCE, done: r.submittedAt ? { at: r.submittedAt, byId: r.preparedById, how: "Sent to the MD" } : null,
      });
    }
    if (r.submittedAt && (r.decidedAt || mine.length)) {
      facts.push({
        key: `run-md:${r.id}`, title: `Approve ${runTitle(runDay, r.kind)}`, detail: mine.length ? many(mine.length, "payment") : null, amount: mine.length ? sum(mine) : null, link: "/finance/approve-payments", importance: "IMPORTANT",
        why: "Nothing is paid without the MD.", needs: "The MD to approve", holdsUp: "The vendor payments in it", from: r.submittedAt, due: addWorkingDays(cal, r.submittedAt, 1), holder: MD, done: r.decidedAt ? { at: r.decidedAt, byId: r.decidedById, how: "Decided" } : null,
      });
    }
  }
  const loose = pendingPayouts.filter((p) => !p.runId);
  if (loose.length && [1, 4].includes(weekdayOf(today)) && isWorkingDay(cal, today)) {
    facts.push({
      key: `run-new:${today}`, title: `Prepare ${runTitle(today)}`, detail: `${many(loose.length, "payment")} not in a run`, amount: sum(loose), link: "/finance/payment-runs", importance: "IMPORTANT",
      why: "Runs go to the MD on Mondays and Thursdays.", needs: null, holdsUp: "Those payments", from: istTime(today, "00:00"), due: endOf(today), holder: FINANCE, done: null,
    });
  }
  const billById = new Map(bills.map((b) => [b.id, b]));
  for (const p of payouts) {
    const b = p.billId ? billById.get(p.billId) : undefined;
    const dueDay = b ? billDueDay(b) : null;
    facts.push({
      key: `pay:${p.id}`, title: "Pay what the MD approved", detail: p.vendor?.name ?? p.description, amount: num(p.amount), link: `/payouts/${p.id}`, importance: dueDay && daysBetween(today, dueDay) <= 1 ? "URGENT" : "IMPORTANT",
      why: "Approved money is waiting to go out.", needs: null, holdsUp: null, from: p.approvedAt!, due: dueDay ? endOf(dueDay) : null, holder: FINANCE, done: p.status === "PAID" && p.paidAt ? { at: p.paidAt, byId: p.recordedById, how: "Paid" } : null,
    });
  }

  // ---- vendor bills: approve, then Event Operations confirms the work ----
  const work = new Map(works.map((w) => [w.billId, w]));
  for (const b of bills) {
    const eventDay = b.eventDate ? istDayKey(b.eventDate) : null;
    const detail = [vendorName.get(b.vendorId) ?? "Vendor", b.billNumber, eventDay ? `event ${dayLabel(eventDay)}` : null].filter(Boolean).join(", ");
    const close3 = eventDay ? daysBetween(today, eventDay) <= 3 : false;
    if (b.status === "DRAFT" || alive(b.approvedAt)) {
      // Whoever made a bill can't approve it.
      const holder = b.createdById && finance.length === 1 && b.createdById === finance[0] ? MD : FINANCE;
      facts.push({
        key: `bill:${b.id}`, title: "Check and approve a vendor bill", detail, amount: num(b.amount), link: "/payouts/bills", importance: close3 ? "IMPORTANT" : "NORMAL",
        why: close3 ? "The event is close or over and the vendor will expect payment." : "The vendor can't be paid until it is approved.", needs: null, holdsUp: "Paying the vendor", from: b.createdAt, due: b.dueDate ? endOf(key(b.dueDate)) : null, holder,
        done: b.approvedAt ? { at: b.approvedAt, byId: b.approvedById, how: "Approved" } : null,
      });
    }
    const w = work.get(b.id);
    const owed = Number(b.amount) - Number(b.nettedAdvanceAmount) - billPayouts.filter((p) => p.billId === b.id).reduce((t, p) => t + Number(p.amount), 0);
    if (b.status === "APPROVED" && b.approvedAt && (w ? alive(w.confirmedAt) : owed > 1)) {
      const after = eventDay ? istTime(shiftDayKey(eventDay, 1), "00:00") : b.approvedAt;
      const from = after > b.approvedAt ? after : b.approvedAt;
      facts.push({
        key: `work:${b.id}`, title: "Confirm the vendor's work was done", detail, amount: num(b.amount), link: "/finance/payment-runs", importance: "IMPORTANT", why: "No proof, no payment.", needs: "Event Operations to confirm", holdsUp: "Paying the vendor",
        from: w && w.confirmedAt < from ? w.confirmedAt : from, due: endOf(billDueDay(b)!), holder: EVENT_OPS, done: w ? { at: w.confirmedAt, byId: w.confirmedById, how: "Confirmed" } : null,
      });
    }
  }

  // ---- tax, rent, salaries, owner payouts ----
  for (const d of dues) {
    const dueDay = key(d.dueDate);
    const shown = istTime(shiftDayKey(dueDay, -3), "00:00");
    const from = d.createdAt > shown ? d.createdAt : shown;
    facts.push({
      key: `due:${d.id}`, title: `Pay ${d.label}`, detail: null, amount: num(d.amount), link: "/finance/money/known-payments", importance: d.kind === "TAX" || d.kind === "SALARY" || daysBetween(today, dueDay) <= 1 ? "URGENT" : "IMPORTANT",
      why: d.kind === "TAX" ? "Late tax costs interest and penalties." : d.kind === "SALARY" ? "Staff are paid from it." : "It has a fixed date.", needs: null, holdsUp: null, from: d.paidAt && d.paidAt < from ? d.paidAt : from, due: endOf(dueDay), holder: FINANCE, done: d.paidAt ? { at: d.paidAt, byId: d.paidById, how: "Paid" } : null,
    });
  }

  // ---- vendor bank accounts and corporate credit ----
  for (const a of vendorAccounts) {
    const detail = vendorName.get(a.vendorId) ?? "Vendor";
    const ended = a.approvedAt ?? a.retiredAt;
    if (alive(a.calledAt) && !(ended && !a.calledAt)) {
      facts.push({
        key: `vcall:${a.id}`, title: "Call a vendor about their new bank account", detail, amount: null, link: "/finance/payment-runs", importance: "IMPORTANT", why: "A changed account is the usual way money is stolen.", needs: null, holdsUp: "Every payment to this vendor",
        from: a.createdAt, due: addWorkingDays(cal, a.createdAt, 1), holder: FINANCE, done: a.calledAt ? { at: a.calledAt, byId: a.calledById, how: "Called the vendor" } : null,
      });
    }
    if (a.calledAt && alive(ended)) {
      facts.push({
        key: `vbank:${a.id}`, title: "Approve a vendor's bank account", detail, amount: null, link: "/finance/approve-payments", importance: "IMPORTANT", why: "A changed account is the usual way money is stolen.", needs: "The MD to approve", holdsUp: "Every payment to this vendor",
        from: a.calledAt, due: addWorkingDays(cal, a.calledAt, 1), holder: MD, done: ended ? { at: ended, byId: a.approvedById, how: a.approvedAt ? "Approved" : "Turned down" } : null,
      });
    }
  }
  for (const c of credits) {
    const ended = c.approvedAt ?? c.revokedAt;
    facts.push({
      key: `credit:${c.id}`, title: "Approve corporate credit", detail: `PO ${c.poNumber}`, amount: null, link: "/finance/today", importance: "IMPORTANT", why: "Until then the money counts as due before the event.", needs: "The MD to approve", holdsUp: null,
      from: c.createdAt, due: addWorkingDays(cal, c.createdAt, 1), holder: MD, done: ended ? { at: ended, byId: c.approvedById, how: c.approvedAt ? "Approved" : "Turned down" } : null,
    });
  }

  // ---- events that are over: close their costs within 7 days ----
  const closedBy = new Map(eventCloses.map((c) => [c.eventKey, c]));
  for (const e of overEvents) {
    const c = closedBy.get(e.key);
    const drafts = bills.filter((b) => b.status === "DRAFT" && ((b.bookingId && b.bookingId === e.bookingId) || (b.quotationId && e.quoteIds.includes(b.quotationId)))).length;
    facts.push({
      key: `event:${e.key}`, title: "Close an event's costs", detail: `${e.name}, ${e.venueName}, ${dayLabel(e.eventKey!)}`, amount: null, link: "/finance/money/profit", importance: daysBetween(e.eventKey!, today) >= 7 ? "IMPORTANT" : "NORMAL",
      why: "The event's profit isn't known until then.", needs: drafts && !c ? `${many(drafts, "vendor bill")} to approve first` : null, holdsUp: "The event's profit", from: istTime(shiftDayKey(e.eventKey!, 1), "00:00"), due: endOf(shiftDayKey(e.eventKey!, 7)), holder: FINANCE,
      done: c ? { at: c.closedAt, byId: c.closedById, how: "Closed" } : null,
    });
  }

  // ---- staff claims ----
  const lastMove = new Map(claimEvents.map((e) => [e.claimId, e.createdAt]));
  for (const c of claims) {
    const from = lastMove.get(c.id) ?? c.createdAt;
    const base = { detail: null, amount: num(c.amount), link: "/finance/reimbursements", importance: "NORMAL" as Importance, needs: null, holdsUp: null, from, due: null, done: null };
    if (c.status === "APPROVED") facts.push({ ...base, key: `claim:${c.id}`, title: "Pay a staff claim", why: "A colleague is waiting for their money.", holder: FINANCE });
    else {
      const who = parseChain(c.approvalChain)?.[c.stageIndex ?? 0]?.approverIds.filter((id) => finance.includes(id)) ?? [];
      if (who.length) facts.push({ ...base, key: `claim:${c.id}`, title: "Decide on a staff claim", why: "A colleague is waiting for an answer.", holder: who.length === 1 ? who[0] : FINANCE });
    }
  }
  const CLAIM_DONE: Record<string, [string, string]> = { PAID: ["Pay a staff claim", "Paid"], APPROVED: ["Decide on a staff claim", "Approved"], REJECTED: ["Decide on a staff claim", "Turned down"] };
  for (const e of claimEvents) {
    const w = CLAIM_DONE[e.action];
    if (!w || !e.actorId || !finance.includes(e.actorId) || e.createdAt < windowStart) continue;
    facts.push({ key: `claim-ev:${e.id}`, title: w[0], detail: null, amount: num(e.claim.amount), link: "/finance/reimbursements", importance: "NORMAL", why: "A colleague was waiting.", needs: null, holdsUp: null, from: e.createdAt, due: null, holder: e.actorId, done: { at: e.createdAt, byId: e.actorId, how: w[1] } });
  }

  // ---- cancellations and payment proofs waiting for a decision ----
  for (const i of invoiceCancels) facts.push({ key: `icancel:${i.id}`, title: "Decide on cancelling an invoice", detail: [i.invoiceNumber, i.cancelReason].filter(Boolean).join(": "), amount: num(i.totalAmount), link: `/invoices/${i.id}`, importance: "NORMAL", why: "Until then the invoice still counts as owed.", needs: null, holdsUp: null, from: i.cancelRequestedAt ?? i.updatedAt, due: null, holder: FINANCE, done: null });
  for (const p of paymentWork) {
    facts.push({
      key: `pwork:${p.id}`, title: p.cancelPending ? "Decide on cancelling a receipt" : "Check a customer's payment proof", detail: [p.receiptNumber, p.invoice.invoiceNumber, p.cancelPending ? p.cancelReason : null].filter(Boolean).join(", "), amount: num(p.amount), link: `/invoices/${p.invoice.id}`, importance: "IMPORTANT",
      why: p.cancelPending ? "The money received may be wrong until then." : "The customer says they have paid.", needs: null, holdsUp: p.cancelPending ? null : "The customer's receipt", from: (p.cancelPending ? p.cancelRequestedAt : p.receiptUploadedAt) ?? p.updatedAt, due: null, holder: FINANCE, done: null,
    });
  }
  const DECIDED: Record<string, string> = { "Verified a payment proof": "Check a customer's payment proof", "Turned down a payment proof": "Check a customer's payment proof", "Cancelled a receipt": "Decide on cancelling a receipt", "Turned down a receipt cancellation": "Decide on cancelling a receipt", "Cancelled an invoice": "Decide on cancelling an invoice", "Turned down an invoice cancellation": "Decide on cancelling an invoice" };
  for (const e of decided.events) {
    const title = DECIDED[e.what];
    if (!title || !e.byId || !finance.includes(e.byId)) continue;
    facts.push({ key: `ev:${e.id}`, title, detail: e.note, amount: null, link: e.entityType === "Invoice" ? `/invoices/${e.entityId}` : null, importance: "NORMAL", why: "Someone asked for a decision.", needs: null, holdsUp: null, from: e.at, due: null, holder: e.byId, done: { at: e.at, byId: e.byId, how: e.what } });
  }

  // ---- tasks given to Finance people, and records to correct ----
  const PRIORITY: Record<string, Importance> = { CRITICAL: "URGENT", URGENT: "URGENT", HIGH: "IMPORTANT" };
  for (const t of hrTasks) {
    const blocked = t.status === "BLOCKED" || t.status === "AWAITING_INFO";
    const doneAt = t.status === "SUBMITTED" || t.status === "COMPLETED" ? (t.submittedAt ?? t.completedAt) : null;
    facts.push({
      key: `hr:${t.id}`, title: t.title, detail: `${t.code}, given by ${t.assignedBy.name ?? "a colleague"}`, amount: null, link: `/hr-ops/tasks/${t.id}`, importance: PRIORITY[t.priority] ?? "NORMAL", why: "Given to Finance by a colleague.",
      needs: blocked ? (t.dependsOnText ?? t.delayReason ?? "Information from someone else") : t.dependsOnText, holdsUp: null, from: t.assignedAt, due: t.currentDueAt, holder: t.assignee.userId!, stuck: blocked, done: doneAt ? { at: doneAt, byId: t.assignee.userId, how: "Finished" } : null,
    });
  }
  for (const t of crmTasks) {
    facts.push({ key: `task:${t.id}`, title: t.title, detail: null, amount: null, link: "/my-work", importance: PRIORITY[t.priority] ?? "NORMAL", why: "Given to Finance as a task.", needs: null, holdsUp: null, from: t.createdAt, due: t.dueDate, holder: t.assigneeId!, done: t.status === "DONE" && t.completedAt ? { at: t.completedAt, byId: t.assigneeId, how: "Finished" } : null });
  }
  for (const f of fixes) {
    const at = f.dismissedAt ?? f.resolvedAt;
    facts.push({ key: `fix:${f.id}`, title: "Correct a record", detail: `${f.label}: ${fixCheckLabel(f.checkKey).short}`, amount: null, link: f.href, importance: "NORMAL", why: "The records don't agree with each other.", needs: null, holdsUp: null, from: f.firstSeenAt, due: null, holder: f.ownerUserId, done: at ? { at, byId: f.dismissedById ?? f.ownerUserId, how: f.dismissedAt ? "Marked as correct" : "Corrected" } : null });
  }

  const on = (d: string) => facts.map((f) => taskOnDay(f, d, now, cal, keys)).filter((r): r is DayTask => !!r);
  const rows = orderDay(on(day));
  const names = await prisma.user.findMany({ where: { id: { in: uniq([...rows.map((r) => r.holder), ...finance]) } }, select: { id: true, name: true } });
  const nameBy = new Map(names.map((u) => [u.id, u.name ?? "Someone"]));
  const say = (k: string) => (k === CUSTOMER ? "Customer" : k === NOBODY ? "—" : k === "team:finance" ? "Finance team" : k === "team:md" ? "MD" : k === OPS ? "Event Operations" : (nameBy.get(k) ?? "Someone"));

  const also = new Map<string, number>();
  for (const e of decided.events) {
    if (istDayKey(e.at) !== day || !e.byId || !finance.includes(e.byId) || e.group === "blocked" || !ALSO.has(e.what.split(":")[0])) continue;
    const w = e.what.split(":")[0];
    also.set(w, (also.get(w) ?? 0) + 1);
  }
  const people = countPeople(rows);
  // Finance is always listed, even on a day with nothing.
  if (!people.some((p) => p.holder === FINANCE)) people.push({ holder: FINANCE, done: 0, open: 0, late: 0 });

  const strip: DayView["strip"] = [];
  for (let d = stripFrom; d <= today; d = shiftDayKey(d, 1)) strip.push({ day: d, off: !isWorkingDay(cal, d), count: countDay(d === day ? rows : on(d)) });
  return {
    day, today, since, off: !isWorkingDay(cal, day), count: countDay(rows), rows: rows.map((r) => ({ ...r, who: say(r.holder) })),
    people: people.map((p) => ({ key: p.holder, name: say(p.holder), done: p.done, open: p.open, late: p.late })),
    also: [...also.entries()].map(([what, n]) => ({ what, n })).sort((a, b) => b.n - a.n), strip,
  };
}

/** Recorded work that is not a task on the list. */
const ALSO = new Set(["Recorded a receipt", "Raised an invoice", "Changed an invoice by hand", "Asked to cancel a receipt", "Asked to cancel an invoice", "Refunded a receipt", "Prepared a payment", "Recorded a vendor payment", "Added a payment due"]);
