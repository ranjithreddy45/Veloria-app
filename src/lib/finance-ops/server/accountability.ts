// ============================================================
// Finance accountability: loads what is already recorded (chase items, asks,
// runs, bank accounts, credit, the audit log and the activity log) and hands it
// to the pure rules in ../accountability.ts. Read-only. MD and Finance only:
// the page checks.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { addWorkingDays, istDayKey, workingMinutesBetween } from "@/lib/hr-ops/calendar";
import { runTitle } from "@/lib/finance-ops/checks";
import {
  asksOf, describeEvent, firstAct, holderOf, mdWaitOf, monthRange, outcomeOf, workingTime,
  type HistoryGroup, type SlipRow, type Wait,
} from "@/lib/finance-ops/accountability";
import type { DatedAct } from "@/lib/finance-ops/day-tasks";
import { ANSWERED_TASK, taskOfAsk } from "./ask";
import { chaseSince, financeCalendar, financeUserIds, mdUserIds } from "./receivables";
import { quoteIdsForInvoices } from "./invoice-quote";

const num = (d: Prisma.Decimal | null | undefined) => (d == null ? null : Number(d));
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];

export interface HeldRow {
  key: string;
  title: string;
  detail: string | null;
  amount: number | null;
  link: string | null;
  holder: string;
  /** "Waiting 2 working days", "1 working day late", "Called, money not in yet". */
  state: string;
  late: boolean;
  lateMinutes: number;
}

export interface PersonRow {
  key: string;
  name: string;
  roles: string;
  onTime: number;
  late: number;
  overdue: number;
  open: number;
  /** Items this person holds now. */
  holding: number;
  /** How often others waited for them this month, and for how long in all (working time). */
  waits: number;
  waited: string | null;
  stillWaiting: number;
  actions: number;
}

export interface AccountabilityView {
  since: string;
  held: HeldRow[];
  people: PersonRow[];
}

const ACT_WORDS: Record<string, string> = {
  CALLED: "Called the customer", ASKED: "Asked a colleague", DATE_GIVEN: "Gave a date", DATE_MOVED: "Moved the date", RESOLVED: "Settled it",
  MATCHED_TO_BANK: "Matched it to the bank", EXPLAINED_ASK: "Asked a colleague",
};
const DONE_ACTIONS = ["CALLED", "ASKED", "DATE_GIVEN", "DATE_MOVED", "RESOLVED"];

export async function answeredTasks(ids: string[]): Promise<Map<string, Date>> {
  if (!ids.length) return new Map();
  const rows = await prisma.hrTask.findMany({
    where: { id: { in: ids }, status: { in: [...ANSWERED_TASK] } },
    select: { id: true, submittedAt: true, completedAt: true, cancelledAt: true, updatedAt: true },
  });
  return new Map(rows.map((t) => [t.id, t.submittedAt ?? t.completedAt ?? t.cancelledAt ?? t.updatedAt]));
}

/** Everything anyone did about these items, from the audit log, the Daily close and the closes themselves. */
export async function loadActs(items: { id: string; rule: string; entityId: string; occurrence: string }[]): Promise<Map<string, DatedAct[]>> {
  const out = new Map<string, DatedAct[]>(items.map((i) => [i.id, []]));
  if (!items.length) return out;
  const byEntity = new Map<string, string[]>();
  for (const i of items) if (["RECEIPT_UNMATCHED", "BANK_UNMATCHED", "CASH_NOT_DEPOSITED"].includes(i.rule)) byEntity.set(i.entityId, [...(byEntity.get(i.entityId) ?? []), i.id]);
  const closeDays = items.filter((i) => i.rule === "CLOSE_MISSING").map((i) => i.occurrence);
  const [audit, receiptAudit, closes] = await Promise.all([
    prisma.hrOpsAuditEvent.findMany({ where: { entityType: "FinChaseItem", entityId: { in: items.map((i) => i.id) }, action: { in: DONE_ACTIONS } }, select: { entityId: true, action: true, field: true, newValue: true, actorId: true, createdAt: true } }),
    byEntity.size
      ? prisma.hrOpsAuditEvent.findMany({
          where: { OR: [{ entityType: { in: ["Payment", "FinBankTxn"] }, entityId: { in: [...byEntity.keys()] }, OR: [{ action: { startsWith: "EXPLAINED_" } }, { action: "MATCHED_TO_BANK" }] }, { entityType: "Payment", action: "MATCHED_TO_BANK", newValue: { in: [...byEntity.keys()] } }] },
          select: { entityId: true, action: true, field: true, newValue: true, actorId: true, createdAt: true },
        })
      : [],
    closeDays.length ? prisma.finDailyClose.findMany({ where: { dayKey: { in: closeDays } }, select: { dayKey: true, closedById: true, closedAt: true } }) : [],
  ]);
  const done = await answeredTasks(uniq([...audit, ...receiptAudit].map((a) => taskOfAsk(a.field))));
  const ask = (a: { action: string; field: string | null; newValue: string | null }) => {
    if (a.action !== "ASKED" && a.action !== "EXPLAINED_ASK") return {};
    const task = taskOfAsk(a.field);
    return { askedId: a.newValue, doneAt: task ? (done.get(task) ?? null) : null };
  };
  for (const a of audit) out.get(a.entityId)?.push({ itemId: a.entityId, at: a.createdAt, byId: a.actorId, what: ACT_WORDS[a.action] ?? "Acted on it", date: a.action.startsWith("DATE_") ? (a.newValue?.slice(0, 10) ?? null) : null, ...ask(a) });
  for (const a of receiptAudit) {
    const targets = [...(byEntity.get(a.entityId) ?? []), ...(a.action === "MATCHED_TO_BANK" && a.newValue ? (byEntity.get(a.newValue) ?? []) : [])];
    for (const id of targets) out.get(id)?.push({ itemId: id, at: a.createdAt, byId: a.actorId, what: ACT_WORDS[a.action] ?? "Explained it", ...ask(a) });
  }
  const closeBy = new Map(closes.map((c) => [c.dayKey, c]));
  for (const i of items) {
    const c = i.rule === "CLOSE_MISSING" ? closeBy.get(i.occurrence) : undefined;
    if (c) out.get(i.id)!.push({ itemId: i.id, at: c.closedAt, byId: c.closedById, what: "Closed the day" });
  }
  return out;
}

export async function loadAccountability(month: string, now: Date): Promise<AccountabilityView> {
  const { start, end } = monthRange(month);
  const [cal, since, finance, mds, items, runs, accounts, credits] = await Promise.all([
    financeCalendar(now),
    chaseSince(now),
    financeUserIds(),
    mdUserIds(),
    prisma.finChaseItem.findMany({ where: { OR: [{ status: "OPEN" }, { firstSeenAt: { gte: start, lt: end } }] } }),
    prisma.finPaymentRun.findMany({ where: { OR: [{ status: "SUBMITTED" }, { submittedAt: { gte: start, lt: end } }] } }),
    prisma.finVendorBankAccount.findMany({ where: { OR: [{ status: "PENDING" }, { calledAt: { gte: start, lt: end } }] } }),
    prisma.finCorporateCredit.findMany({ where: { OR: [{ approvedAt: null, revokedAt: null }, { createdAt: { gte: start, lt: end } }] } }),
  ]);
  const [acts, taskDone, vendors, creditInvoices, runTotals, eventOps] = await Promise.all([
    loadActs(items),
    answeredTasks(uniq(items.map((i) => i.waitingTaskId))),
    prisma.vendor.findMany({ where: { id: { in: uniq(accounts.map((a) => a.vendorId)) } }, select: { id: true, name: true } }),
    prisma.invoice.findMany({ where: { id: { in: uniq(credits.map((c) => c.invoiceId)) } }, select: { id: true, invoiceNumber: true } }),
    prisma.payout.groupBy({ by: ["runId"], where: { runId: { in: runs.map((r) => r.id) }, status: "PENDING" }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.hrOpsRoleGrant.findMany({ where: { role: "EVENT_OPERATIONS", revokedAt: null }, select: { userId: true } }),
  ]);

  const slip = (i: (typeof items)[number]): SlipRow => ({ ...i, taskDoneAt: i.waitingTaskId ? (taskDone.get(i.waitingTaskId) ?? null) : null });
  const inMonth = (d: Date) => d >= start && d < end;

  // ---- who did, and who kept others waiting ----
  type Tally = { onTime: number; late: number; overdue: number; open: number; holding: number; waits: number; minutes: number; stillWaiting: number };
  const tally = new Map<string, Tally>();
  const of = (key: string) => {
    let t = tally.get(key);
    if (!t) tally.set(key, (t = { onTime: 0, late: 0, overdue: 0, open: 0, holding: 0, waits: 0, minutes: 0, stillWaiting: 0 }));
    return t;
  };
  // One Finance or MD person: that person. Several: the team, until someone acts.
  const FINANCE = finance.length === 1 ? finance[0] : "team:finance";
  const MD = mds.length === 1 ? mds[0] : "team:md";
  of(FINANCE);
  of(MD);
  const addWait = (w: Wait | null) => {
    if (!w || !inMonth(w.from)) return;
    const t = of(w.userId ?? MD);
    t.waits++;
    t.minutes += w.minutes;
    if (!w.over) t.stillWaiting++;
  };
  for (const i of items) {
    const row = slip(i);
    const a = acts.get(i.id) ?? [];
    if (inMonth(i.firstSeenAt)) {
      const o = outcomeOf(row, a, now, cal);
      const t = of(firstAct(a)?.byId ?? FINANCE);
      if (o === "ON_TIME") t.onTime++;
      else if (o === "LATE") t.late++;
      else if (o === "OVERDUE") t.overdue++;
      else if (o === "OPEN") t.open++;
    }
    asksOf(row, a, now, cal).forEach(addWait);
    addWait(mdWaitOf(row, now, cal));
  }
  const mdWait = (from: Date | null, to: Date | null): Wait | null => (from ? { userId: null, from, over: !!to, minutes: workingMinutesBetween(cal, from, to ?? now) } : null);
  for (const r of runs) addWait(mdWait(r.submittedAt, r.decidedAt));
  for (const a of accounts) addWait(mdWait(a.calledAt, a.approvedAt ?? a.retiredAt));
  for (const c of credits) addWait(mdWait(c.createdAt, c.approvedAt ?? c.revokedAt));

  // ---- who holds what now ----
  const raw: (Omit<HeldRow, "holder"> & { holderKey: string })[] = [];
  const hold = (key: string, holderKey: string, sinceAt: Date, due: Date | null, r: { title: string; detail: string | null; amount: number | null; link: string | null }, resting?: string) => {
    const lateMinutes = due && now > due ? Math.max(1, workingMinutesBetween(cal, due, now)) : 0;
    const waited = workingMinutesBetween(cal, sinceAt, now);
    raw.push({ key, holderKey, ...r, late: lateMinutes > 0, lateMinutes, state: lateMinutes ? `${workingTime(lateMinutes, cal)} late` : (resting ?? (waited < 1 ? "New" : `Waiting ${workingTime(waited, cal)}`)) });
    of(holderKey).holding++;
  };
  for (const i of items.filter((x) => x.status === "OPEN")) {
    const a = acts.get(i.id) ?? [];
    const h = holderOf(slip(i), a, now, cal);
    const promised = i.promisedDate && h.side === "FINANCE" ? `Date given: ${shortDay(i.promisedDate.toISOString().slice(0, 10))}` : undefined;
    const resting = promised ?? (h.side === "FINANCE" && !h.due ? (i.callCount ? `Called ${i.callCount === 1 ? "once" : `${i.callCount} times`}, money not in yet` : "Acted on, not cleared yet") : undefined);
    hold(i.id, h.side === "PERSON" ? h.userId! : h.side === "MD" ? MD : FINANCE, h.since, h.due, { title: i.title, detail: i.detail, amount: num(i.amount), link: i.link ?? "/finance/today" }, resting);
  }
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
  const invoiceNo = new Map(creditInvoices.map((i) => [i.id, i.invoiceNumber]));
  const pending = new Map(runTotals.map((t) => [t.runId, t]));
  for (const r of runs) {
    const p = pending.get(r.id);
    if (r.status !== "SUBMITTED" || !r.submittedAt || !p) continue;
    hold(`run:${r.id}`, MD, r.submittedAt, addWorkingDays(cal, r.submittedAt, 1), { title: `${runTitle(r.runDate.toISOString().slice(0, 10), r.kind)} to approve`, detail: `${p._count._all} ${p._count._all === 1 ? "payment" : "payments"}`, amount: num(p._sum.amount), link: "/finance/approve-payments" });
  }
  for (const a of accounts.filter((x) => x.status === "PENDING")) {
    const from = a.calledAt ?? a.createdAt;
    hold(`bank:${a.id}`, a.calledAt ? MD : FINANCE, from, addWorkingDays(cal, from, 1), { title: a.calledAt ? "Vendor's bank account to approve" : "Vendor to call about their bank account", detail: vendorName.get(a.vendorId) ?? "Vendor", amount: null, link: a.calledAt ? "/finance/approve-payments" : "/finance/payment-runs" });
  }
  for (const c of credits.filter((x) => !x.approvedAt && !x.revokedAt)) {
    hold(`credit:${c.id}`, MD, c.createdAt, addWorkingDays(cal, c.createdAt, 1), { title: "Corporate credit to approve", detail: `${invoiceNo.get(c.invoiceId) ?? "Invoice"}, PO ${c.poNumber}`, amount: null, link: "/finance/today" });
  }

  // ---- names, and how much each person did ----
  const eventOpsIds = eventOps.map((e) => e.userId);
  eventOpsIds.forEach(of);
  const counts = await actionCounts(start, end, finance);
  for (const id of counts.keys()) of(id);
  const names = await namesOf([...tally.keys()].filter((k) => !k.startsWith("team:")));
  const nameOf = (k: string) => (k === "team:finance" ? "Finance team" : k === "team:md" ? "MD" : (names.get(k)?.name ?? "Someone"));
  const people = [...tally.entries()].map(([key, t]): PersonRow => ({
    key, name: nameOf(key),
    roles: [mds.includes(key) || key === "team:md" ? "MD" : null, finance.includes(key) || key === "team:finance" ? "Finance" : null, eventOpsIds.includes(key) ? "Event Operations" : null].filter(Boolean).join(", ") || roleWord(names.get(key)?.role),
    onTime: t.onTime, late: t.late, overdue: t.overdue, open: t.open, holding: t.holding, waits: t.waits, waited: t.waits ? workingTime(t.minutes, cal) : null, stillWaiting: t.stillWaiting, actions: counts.get(key) ?? 0,
  }));
  const rank = (p: PersonRow) => (p.roles.includes("Finance") ? 0 : p.roles.includes("MD") ? 1 : p.roles.includes("Event Operations") ? 2 : 3);
  people.sort((a, b) => rank(a) - rank(b) || b.holding - a.holding || b.actions - a.actions || a.name.localeCompare(b.name));
  const held = raw.map(({ holderKey, ...r }) => ({ ...r, holder: nameOf(holderKey) })).sort((a, b) => b.lateMinutes - a.lateMinutes || (b.amount ?? 0) - (a.amount ?? 0));
  return { since, held, people };
}

const shortDay = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const roleWord = (r: string | undefined) => (r ? r.toLowerCase().split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : "");

async function namesOf(ids: string[]) {
  const rows = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, role: true } }) : [];
  return new Map(rows.map((u) => [u.id, { name: u.name ?? "Someone", role: u.role as string }]));
}

// ------------------------------------------------------------
// The history: one list from the audit log and the activity log
// ------------------------------------------------------------

const AUDIT_TYPES = ["FinChaseItem", "FinCorporateCredit", "Payment", "FinBankTxn", "Payout", "FinPaymentRun", "VendorBill", "FinDuePayment", "FinEventClose", "FinVendorBankAccount", "FinDailyClose", "FinBankStatement", "FinanceOpsSetting", "FinanceOps"];
const auditWhere = (start: Date, end: Date): Prisma.HrOpsAuditEventWhereInput => ({
  createdAt: { gte: start, lt: end },
  OR: [
    { entityType: { in: AUDIT_TYPES } },
    { entityType: "Invoice", action: "FIN_REFUSED" },
    { entityType: "HrOpsFlag", entityId: "finance_ops" },
    { entityType: "HrOpsRoleGrant", action: { in: ["ROLE_GRANTED", "ROLE_REVOKED"] } },
  ],
});
const activityWhere = (start: Date, end: Date): Prisma.ActivityLogWhereInput => ({
  createdAt: { gte: start, lt: end },
  OR: [
    { entityType: "Payment", action: { in: ["created", "verified", "rejected_proof", "requested_cancellation", "cancelled", "rejected_cancellation", "refunded"] } },
    { entityType: "Invoice", action: { in: ["created", "invoice_amounts_adjusted", "requested_cancellation", "cancelled", "rejected_cancellation"] } },
    { entityType: "Payout", action: { in: ["created", "updated"] } },
    { entityType: "VendorBill", action: "vendor_payment_recorded" },
  ],
});

interface LoggedEvent {
  id: string;
  at: Date;
  byId: string | null;
  entityType: string;
  entityId: string;
  group: HistoryGroup;
  what: string;
  note: string | null;
}

const MAX_EVENTS = 5000;

export async function loadEvents(start: Date, end: Date, nameOf?: (id: string) => string): Promise<{ events: LoggedEvent[]; cut: boolean }> {
  const [audit, activity, bills, claims] = await Promise.all([
    prisma.hrOpsAuditEvent.findMany({ where: auditWhere(start, end), orderBy: { createdAt: "desc" }, take: MAX_EVENTS, select: { id: true, createdAt: true, actorId: true, entityType: true, entityId: true, action: true, oldValue: true, newValue: true, reason: true } }),
    prisma.activityLog.findMany({ where: activityWhere(start, end), orderBy: { createdAt: "desc" }, take: MAX_EVENTS, select: { id: true, createdAt: true, userId: true, entityType: true, entityId: true, action: true, changes: true } }),
    // Neither writes to the logs above: read them from the records themselves.
    prisma.vendorBill.findMany({ where: { approvedAt: { gte: start, lt: end } }, orderBy: { approvedAt: "desc" }, take: MAX_EVENTS, select: { id: true, approvedAt: true, approvedById: true } }),
    prisma.hrClaimEvent.findMany({ where: { action: "PAID", createdAt: { gte: start, lt: end } }, orderBy: { createdAt: "desc" }, take: MAX_EVENTS, select: { id: true, claimId: true, actorId: true, createdAt: true } }),
  ]);
  const say = nameOf ?? (() => "someone");
  const events: LoggedEvent[] = [];
  for (const a of audit) {
    const d = describeEvent(a, say);
    if (d) events.push({ id: `a:${a.id}`, at: a.createdAt, byId: a.actorId, entityType: a.entityType, entityId: a.entityId, ...d });
  }
  for (const a of activity) {
    const c = (a.changes && typeof a.changes === "object" && !Array.isArray(a.changes) ? a.changes : {}) as Record<string, unknown>;
    // "Payout updated" carries what happened in its status.
    const action = a.entityType === "Payout" && a.action === "updated" ? String(c.status ?? "") : a.action;
    const d = describeEvent({ entityType: a.entityType, action, oldValue: null, newValue: action === "invoice_amounts_adjusted" ? JSON.stringify(c) : null, reason: typeof c.reason === "string" ? c.reason : null }, say);
    if (d) events.push({ id: `l:${a.id}`, at: a.createdAt, byId: a.userId, entityType: a.entityType, entityId: a.entityId, ...d });
  }
  for (const b of bills) events.push({ id: `b:${b.id}`, at: b.approvedAt!, byId: b.approvedById, entityType: "VendorBill", entityId: b.id, group: "payments", what: "Approved a vendor bill", note: null });
  for (const c of claims) events.push({ id: `c:${c.id}`, at: c.createdAt, byId: c.actorId, entityType: "HrReimbursementClaim", entityId: c.claimId, group: "payments", what: "Paid a staff claim", note: null });
  events.sort((x, y) => y.at.getTime() - x.at.getTime());
  return { events, cut: [audit, activity, bills, claims].some((l) => l.length === MAX_EVENTS) };
}

/** Things done this month, by person. What the system stopped is not something done. */
async function actionCounts(start: Date, end: Date, finance: readonly string[]): Promise<Map<string, number>> {
  const { events } = await loadEvents(start, end);
  const out = new Map<string, number>();
  // Sales raises invoices too; that is their work, not Finance's.
  const notFinance = (e: LoggedEvent) => e.what === "Raised an invoice" && !finance.includes(e.byId ?? "");
  for (const e of events) if (e.byId && e.group !== "blocked" && !notFinance(e)) out.set(e.byId, (out.get(e.byId) ?? 0) + 1);
  return out;
}

export interface HistoryRow {
  id: string;
  at: string;
  day: string;
  time: string;
  by: string;
  group: HistoryGroup;
  what: string;
  about: string | null;
  amount: number | null;
  note: string | null;
  link: string | null;
}

export interface HistoryView {
  rows: HistoryRow[];
  total: number;
  page: number;
  pages: number;
  people: { id: string; name: string }[];
  cut: boolean;
}

export const HISTORY_PAGE = 50;

export async function loadHistory(q: { month: string; person?: string; group?: string; text?: string; page?: number }): Promise<HistoryView> {
  const { start, end } = monthRange(q.month);
  const users = await prisma.user.findMany({ select: { id: true, name: true } });
  const nameBy = new Map(users.map((u) => [u.id, u.name ?? "Someone"]));
  const { events, cut } = await loadEvents(start, end, (id) => nameBy.get(id) ?? "someone");
  const about = await subjectsOf(events);
  const people = uniq(events.map((e) => e.byId)).map((id) => ({ id, name: nameBy.get(id) ?? "Someone" })).sort((a, b) => a.name.localeCompare(b.name));
  const needle = q.text?.trim().toLowerCase();
  const all = events
    .filter((e) => (!q.person || e.byId === q.person) && (!q.group || e.group === q.group))
    .map((e): HistoryRow => {
      const s = about.get(`${e.entityType}|${e.entityId}`);
      return {
        id: e.id, at: e.at.toISOString(), day: istDayKey(e.at), time: e.at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }),
        by: e.byId ? (nameBy.get(e.byId) ?? "Someone") : "The system", group: e.group, what: e.what, about: s?.label ?? null, amount: s?.amount ?? null, note: e.note, link: s?.link ?? null,
      };
    })
    .filter((r) => !needle || [r.what, r.about, r.note, r.by].some((x) => x?.toLowerCase().includes(needle)));
  const pages = Math.max(1, Math.ceil(all.length / HISTORY_PAGE));
  const page = Math.min(Math.max(1, Math.floor(q.page ?? 1) || 1), pages);
  return { rows: all.slice((page - 1) * HISTORY_PAGE, page * HISTORY_PAGE), total: all.length, page, pages, people, cut };
}

type Subject = { label: string; amount?: number | null; link?: string };

/** What each event is about: the receipt and its event, the vendor, the run. */
async function subjectsOf(events: LoggedEvent[]): Promise<Map<string, Subject>> {
  const ids = (t: string) => uniq(events.filter((e) => e.entityType === t).map((e) => e.entityId));
  const out = new Map<string, Subject>();
  const put = (t: string, id: string, s: Subject) => out.set(`${t}|${id}`, s);
  const inv = { select: { id: true, invoiceNumber: true, salesQuotationId: true, booking: { select: { eventName: true, venue: { select: { name: true } } } } } } as const;
  const [items, credits, payments, lines, payouts, runs, bills, dues, accounts, ownInvoices, closes, banks, claims] = await Promise.all([
    prisma.finChaseItem.findMany({ where: { id: { in: ids("FinChaseItem") } }, select: { id: true, title: true, detail: true, amount: true, link: true, entityType: true, entityId: true } }),
    prisma.finCorporateCredit.findMany({ where: { id: { in: ids("FinCorporateCredit") } }, select: { id: true, invoiceId: true, poNumber: true } }),
    prisma.payment.findMany({ where: { id: { in: ids("Payment") } }, select: { id: true, amount: true, receiptNumber: true, invoice: inv } }),
    prisma.finBankTxn.findMany({ where: { id: { in: ids("FinBankTxn") } }, select: { id: true, description: true, credit: true } }),
    prisma.payout.findMany({ where: { id: { in: ids("Payout") } }, select: { id: true, amount: true, referenceNumber: true, description: true, vendor: { select: { name: true } } } }),
    prisma.finPaymentRun.findMany({ where: { id: { in: ids("FinPaymentRun") } }, select: { id: true, runDate: true, kind: true } }),
    prisma.vendorBill.findMany({ where: { id: { in: ids("VendorBill") } }, select: { id: true, billNumber: true, amount: true, vendorId: true } }),
    prisma.finDuePayment.findMany({ where: { id: { in: ids("FinDuePayment") } }, select: { id: true, label: true, amount: true } }),
    prisma.finVendorBankAccount.findMany({ where: { id: { in: ids("FinVendorBankAccount") } }, select: { id: true, vendorId: true } }),
    prisma.invoice.findMany({ where: { id: { in: ids("Invoice") } }, ...inv }),
    prisma.finEventClose.findMany({ where: { OR: [{ id: { in: ids("FinEventClose") } }, { eventKey: { in: ids("FinEventClose") } }] }, select: { id: true, eventKey: true } }),
    prisma.finBankAccount.findMany({ where: { id: { in: ids("FinBankStatement") } }, select: { id: true, name: true } }),
    prisma.hrReimbursementClaim.findMany({ where: { id: { in: ids("HrReimbursementClaim") } }, select: { id: true, amount: true, paidAmount: true } }),
  ]);
  for (const c of claims) put("HrReimbursementClaim", c.id, { label: "Staff claim", amount: num(c.paidAmount ?? c.amount) });
  const creditInvoices = credits.length ? await prisma.invoice.findMany({ where: { id: { in: uniq(credits.map((c) => c.invoiceId)) } }, ...inv }) : [];
  const vendors = accounts.length || bills.length ? await prisma.vendor.findMany({ where: { id: { in: uniq([...accounts, ...bills].map((a) => a.vendorId)) } }, select: { id: true, name: true } }) : [];
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));

  const invoices = [...new Map([...payments.map((p) => p.invoice), ...ownInvoices, ...creditInvoices].map((i) => [i.id, i])).values()];
  const quoteOf = await quoteIdsForInvoices(invoices);
  const quotes = quoteOf.size ? await prisma.salesQuotation.findMany({ where: { id: { in: uniq([...quoteOf.values()]) } }, select: { id: true, occasion: true, customVenueName: true, venue: { select: { name: true } } } }) : [];
  const quoteBy = new Map(quotes.map((q) => [q.id, q]));
  const eventOf = new Map(invoices.map((i) => {
    const q = quoteBy.get(quoteOf.get(i.id) ?? "");
    const kind = i.booking?.eventName || q?.occasion;
    const place = i.booking?.venue?.name || q?.venue?.name || q?.customVenueName;
    return [i.id, [i.invoiceNumber, kind, place].filter(Boolean).join(", ")];
  }));

  for (const i of items) put("FinChaseItem", i.id, { label: [i.title, i.detail].filter(Boolean).join(": "), amount: num(i.amount), link: i.link ?? "/finance/today" });
  for (const c of credits) put("FinCorporateCredit", c.id, { label: `${eventOf.get(c.invoiceId) ?? "Invoice"}, PO ${c.poNumber}`, link: `/invoices/${c.invoiceId}` });
  for (const p of payments) put("Payment", p.id, { label: [p.receiptNumber, eventOf.get(p.invoice.id)].filter(Boolean).join(", "), amount: num(p.amount), link: `/invoices/${p.invoice.id}` });
  for (const i of ownInvoices) put("Invoice", i.id, { label: eventOf.get(i.id) ?? i.invoiceNumber, link: `/invoices/${i.id}` });
  for (const l of lines) put("FinBankTxn", l.id, { label: l.description ?? "Bank line", amount: num(l.credit), link: "/finance/daily-close" });
  for (const p of payouts) put("Payout", p.id, { label: [p.vendor?.name ?? p.description, p.referenceNumber].filter(Boolean).join(", ") || "Payment", amount: num(p.amount), link: `/payouts/${p.id}` });
  for (const r of runs) put("FinPaymentRun", r.id, { label: `${runTitle(r.runDate.toISOString().slice(0, 10), r.kind)}, ${shortDay(r.runDate.toISOString().slice(0, 10))}`, link: "/finance/payment-runs" });
  for (const b of bills) put("VendorBill", b.id, { label: `${vendorName.get(b.vendorId) ?? "Vendor"}, bill ${b.billNumber}`, amount: num(b.amount), link: "/payouts/bills" });
  for (const d of dues) put("FinDuePayment", d.id, { label: d.label, amount: num(d.amount), link: "/finance/money/known-payments" });
  for (const a of accounts) put("FinVendorBankAccount", a.id, { label: vendorName.get(a.vendorId) ?? "Vendor", link: "/finance/payment-runs" });
  for (const b of banks) put("FinBankStatement", b.id, { label: b.name, link: "/finance/daily-close" });
  for (const id of ids("FinDailyClose")) put("FinDailyClose", id, { label: /^\d{4}-\d{2}-\d{2}$/.test(id) ? shortDay(id) : id, link: "/finance/daily-close" });
  // An event's costs are keyed by its booking, lead or invoice.
  const eventKeys = uniq([...ids("FinEventClose"), ...closes.map((c) => c.eventKey)]);
  const bare = (p: string) => eventKeys.filter((k) => k.startsWith(p)).map((k) => k.slice(2));
  const [bk, ld, iv] = await Promise.all([
    prisma.booking.findMany({ where: { id: { in: bare("b:") } }, select: { id: true, eventName: true, bookingNumber: true } }),
    prisma.lead.findMany({ where: { id: { in: bare("l:") } }, select: { id: true, title: true } }),
    prisma.invoice.findMany({ where: { id: { in: bare("i:") } }, select: { id: true, invoiceNumber: true } }),
  ]);
  const keyName = new Map<string, string>([...bk.map((b) => [`b:${b.id}`, `${b.eventName}, ${b.bookingNumber}`] as const), ...ld.map((l) => [`l:${l.id}`, l.title] as const), ...iv.map((i) => [`i:${i.id}`, i.invoiceNumber] as const)]);
  const keyOf = new Map(closes.map((c) => [c.id, c.eventKey]));
  for (const id of ids("FinEventClose")) put("FinEventClose", id, { label: keyName.get(keyOf.get(id) ?? id) ?? "Event", link: "/finance/money/profit" });
  return out;
}
