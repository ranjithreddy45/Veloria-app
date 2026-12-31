// ============================================================
// Finance accountability: who holds each open item, who acted on time, and
// how long others were kept waiting. Pure: rows and `now` come in.
//
// Fairness (spec §3): Finance is judged on acting in time (call, ask, give a
// date, explain, close), not on when a customer pays. Time spent waiting for
// someone else counts against that person, never against Finance.
// ============================================================

import { addWorkingDays, istDayKey, workingMinutesBetween, workingWindow, type WorkCalendar } from "@/lib/hr-ops/calendar";
import { rupees } from "./checks";

export interface SlipRow {
  id: string;
  rule: string;
  status: string; // OPEN | RESOLVED
  firstSeenAt: Date;
  dueAt: Date;
  mdAt: Date | null;
  resolvedAt: Date | null;
  resolvedHow: string | null;
  promisedDate: Date | null;
  mdDecision: string | null;
  mdDecidedAt: Date | null;
  waitingForUserId: string | null;
  askedAt: Date | null;
  /** When the person asked last finished the task Finance gave them. */
  taskDoneAt: Date | null;
}

/** One thing somebody did about an item. `askedId` when it was an ask. */
export interface Act {
  itemId: string;
  at: Date;
  byId: string | null;
  askedId?: string | null;
  /** For an ask: when that person finished the task it gave them. */
  doneAt?: Date | null;
}

export type Outcome = "ON_TIME" | "LATE" | "OVERDUE" | "OPEN" | "LEFT_OUT";

const byTime = (a: { at: Date }, b: { at: Date }) => a.at.getTime() - b.at.getTime();

/** The first thing done about an item, if anything was. */
export function firstAct(acts: readonly Act[]): Act | null {
  return [...acts].sort(byTime)[0] ?? null;
}

/**
 * When Finance should have acted. An item that first appeared after its own
 * deadline (an older invoice, or anything from before the controls began) gets
 * one working day from the moment it was shown: nobody is late for something
 * they were never given. A missed Daily close is the exception: it is only ever
 * raised once 18:30 has passed, and everyone knows that deadline.
 */
export function deadlineOf(i: SlipRow, cal: WorkCalendar): Date {
  return i.rule === "CLOSE_MISSING" || i.firstSeenAt < i.dueAt ? i.dueAt : addWorkingDays(cal, i.firstSeenAt, 1);
}

/** When an unpaid event reached the MD: never before it was first shown to anyone. */
function reachedMdAt(i: SlipRow): Date | null {
  if (i.rule !== "BALANCE_3" || !i.mdAt) return null;
  return i.mdAt > i.firstSeenAt ? i.mdAt : i.firstSeenAt;
}

/** Did Finance act in time on this item? */
export function outcomeOf(i: SlipRow, acts: readonly Act[], now: Date, cal: WorkCalendar): Outcome {
  const due = deadlineOf(i, cal);
  const first = firstAct(acts);
  if (first) return first.at <= due ? "ON_TIME" : "LATE";
  if (i.status !== "OPEN" && i.resolvedAt) {
    if (i.resolvedHow === "Booking cancelled") return "LEFT_OUT";
    if (i.resolvedAt <= due) return i.resolvedHow === "Moved on" ? "LEFT_OUT" : "ON_TIME";
    return "LATE";
  }
  return now > due ? "OVERDUE" : "OPEN";
}

export type Side = "PERSON" | "MD" | "FINANCE";

export interface Hold {
  side: Side;
  /** Set when one named person holds it because they were asked. */
  userId: string | null;
  since: Date;
  /** When the holder should have moved it on; null when only the customer can. */
  due: Date | null;
}

/** Who holds an open item right now. */
export function holderOf(i: SlipRow, acts: readonly Act[], now: Date, cal: WorkCalendar): Hold {
  if (i.waitingForUserId && !i.taskDoneAt) {
    const since = i.askedAt ?? i.firstSeenAt;
    return { side: "PERSON", userId: i.waitingForUserId, since, due: addWorkingDays(cal, since, 1) };
  }
  // The MD decides on an unpaid event close to its date (pay by a date, or allow).
  const md = reachedMdAt(i);
  if (md && md <= now && !i.mdDecision) {
    return { side: "MD", userId: null, since: md, due: addWorkingDays(cal, md, 1) };
  }
  // The person asked has answered: back with Finance, one working day to act on it.
  if (i.taskDoneAt && !acts.some((a) => a.at > i.taskDoneAt!)) return { side: "FINANCE", userId: null, since: i.taskDoneAt, due: addWorkingDays(cal, i.taskDoneAt, 1) };
  if (i.promisedDate) {
    const day = i.promisedDate.toISOString().slice(0, 10);
    return { side: "FINANCE", userId: null, since: i.firstSeenAt, due: workingWindow(cal, day)?.end ?? new Date(`${day}T23:59:59+05:30`) };
  }
  // Acted on, nothing promised: the customer's turn. Not late for Finance.
  return { side: "FINANCE", userId: null, since: i.firstSeenAt, due: acts.length ? null : deadlineOf(i, cal) };
}

export interface Wait {
  userId: string | null; // null = the MD
  minutes: number;
  over: boolean;
  from: Date;
}

/** Working time each asked person kept an item waiting. A second ask ends the first. */
export function asksOf(i: SlipRow, acts: readonly Act[], now: Date, cal: WorkCalendar): Wait[] {
  const asks = acts.filter((a) => a.askedId).sort(byTime);
  return asks.map((a, n) => {
    const ends = [asks[n + 1]?.at, a.doneAt, i.status === "OPEN" ? null : i.resolvedAt].filter((d): d is Date => !!d && d >= a.at);
    const end = ends.length ? new Date(Math.min(...ends.map((d) => d.getTime()))) : null;
    return { userId: a.askedId!, from: a.at, over: !!end, minutes: workingMinutesBetween(cal, a.at, end ?? now) };
  });
}

/** Working time an unpaid event waited for the MD's decision. */
export function mdWaitOf(i: SlipRow, now: Date, cal: WorkCalendar): Wait | null {
  const md = reachedMdAt(i);
  if (!md || md > now) return null;
  const end = i.mdDecidedAt ?? (i.status === "OPEN" ? null : i.resolvedAt);
  if (end && end <= md) return null;
  return { userId: null, from: md, over: !!end, minutes: workingMinutesBetween(cal, md, end ?? now) };
}

/** Working time in words: "3 days", "2 hours", "under an hour". A working day is 9 hours. */
export function workingTime(minutes: number, cal: WorkCalendar): string {
  const [h1, m1] = cal.workStart.split(":").map(Number);
  const [h2, m2] = cal.workEnd.split(":").map(Number);
  const perDay = h2 * 60 + m2 - (h1 * 60 + m1);
  const days = Math.floor(minutes / perDay);
  if (days >= 1) return `${days} working ${days === 1 ? "day" : "days"}`;
  const hours = Math.floor(minutes / 60);
  return hours >= 1 ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "under an hour";
}

/** The IST month as instants: from the 1st, up to the 1st of the next. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: new Date(`${month}-01T00:00:00+05:30`), end: new Date(`${next}-01T00:00:00+05:30`) };
}

/** A usable month: the one asked for, never a future one. */
export function pickMonth(asked: string | undefined, now: Date): string {
  const current = istDayKey(now).slice(0, 7);
  return asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked <= current ? asked : current;
}

// ------------------------------------------------------------
// The history in plain words
// ------------------------------------------------------------

export const HISTORY_GROUPS = {
  chasing: "Chasing money",
  receipts: "Receipts",
  payments: "Payments and bills",
  bank: "Vendor bank accounts",
  close: "Daily close and statements",
  settings: "Settings and roles",
  blocked: "Blocked by the system",
} as const;
export type HistoryGroup = keyof typeof HISTORY_GROUPS;

export interface RawEvent {
  entityType: string;
  action: string;
  oldValue: string | null;
  newValue: string | null;
  reason: string | null;
}

/** Actions that mean the system said no. GUARD_REFUSED = the database lock; FIN_REFUSED = the page's own check. */
export const REFUSED_ACTIONS = ["GUARD_REFUSED", "FIN_REFUSED"] as const;

const WORDS: Record<string, [HistoryGroup, string]> = {
  "FinChaseItem.CALLED": ["chasing", "Called the customer"],
  "FinChaseItem.RESOLVED": ["chasing", "Settled the item"],
  "FinChaseItem.ASKED": ["chasing", "Asked"],
  "FinChaseItem.DATE_GIVEN": ["chasing", "Gave a date"],
  "FinChaseItem.DATE_MOVED": ["chasing", "Moved the date"],
  "FinChaseItem.MD_PAY_BY": ["chasing", "Set a pay-by date"],
  "FinChaseItem.MD_ALLOWED_UNPAID": ["chasing", "Allowed the event unpaid"],
  "FinCorporateCredit.RECORDED": ["chasing", "Recorded corporate credit"],
  "FinCorporateCredit.CORRECTED": ["chasing", "Corrected corporate credit"],
  "FinCorporateCredit.APPROVED": ["chasing", "Approved corporate credit"],
  "FinCorporateCredit.REVOKED": ["chasing", "Removed corporate credit"],
  "Payment.MATCHED_TO_BANK": ["receipts", "Matched a receipt to the bank"],
  "Payment.created": ["receipts", "Recorded a receipt"],
  "Payment.verified": ["receipts", "Verified a payment proof"],
  "Payment.rejected_proof": ["receipts", "Turned down a payment proof"],
  "Payment.requested_cancellation": ["receipts", "Asked to cancel a receipt"],
  "Payment.cancelled": ["receipts", "Cancelled a receipt"],
  "Payment.rejected_cancellation": ["receipts", "Turned down a receipt cancellation"],
  "Payment.refunded": ["receipts", "Refunded a receipt"],
  "Invoice.created": ["receipts", "Raised an invoice"],
  "Invoice.invoice_amounts_adjusted": ["receipts", "Changed an invoice's amounts"],
  "Invoice.requested_cancellation": ["receipts", "Asked to cancel an invoice"],
  "Invoice.cancelled": ["receipts", "Cancelled an invoice"],
  "Invoice.rejected_cancellation": ["receipts", "Turned down an invoice cancellation"],
  "Payout.created": ["payments", "Prepared a payment"],
  "Payout.ADDED_TO_RUN": ["payments", "Put a payment in a run"],
  "Payout.REMOVED_FROM_RUN": ["payments", "Took a payment out of a run"],
  "Payout.APPROVED": ["payments", "Approved a payment"],
  "Payout.PAID": ["payments", "Marked a payment paid"],
  "Payout.CANCELLED": ["payments", "Cancelled a payment"],
  "FinPaymentRun.SUBMITTED": ["payments", "Sent a payment run to the MD"],
  "VendorBill.WORK_CONFIRMED": ["payments", "Confirmed the vendor's work"],
  "VendorBill.DUE_DATE_SET": ["payments", "Changed a bill's due date"],
  "VendorBill.vendor_payment_recorded": ["payments", "Recorded a vendor payment"],
  "FinDuePayment.CREATED": ["payments", "Added a payment due"],
  "FinDuePayment.PAID": ["payments", "Marked a payment due as paid"],
  "FinDuePayment.LINKED": ["payments", "Linked a payment due to its payout"],
  "FinDuePayment.UNLINKED": ["payments", "Unlinked a payment due from its payout"],
  "FinDuePayment.CANCELLED": ["payments", "Cancelled a payment due"],
  "FinEventClose.CLOSED": ["payments", "Closed an event's costs"],
  "FinVendorBankAccount.ADDED": ["bank", "Added a vendor's bank account"],
  "FinVendorBankAccount.CALL_RECORDED": ["bank", "Called the vendor to confirm the account"],
  "FinVendorBankAccount.APPROVED": ["bank", "Approved a vendor's bank account"],
  "FinVendorBankAccount.REJECTED": ["bank", "Turned down a vendor's bank account"],
  "FinDailyClose.CLOSED": ["close", "Closed the day"],
  "FinBankStatement.IMPORTED": ["close", "Imported a bank statement"],
  "FinanceOpsSetting.TARGETS_SET": ["settings", "Changed the targets"],
  "FinanceOpsSetting.WARNING_LEVEL_SET": ["settings", "Changed the cash warning level"],
  "HrOpsFlag.APPROVALS_RESET": ["settings", "Older approvals reset"],
  "HrOpsFlag.ENDED_MATCHES_RELEASED": ["settings", "Released bank matches of cancelled receipts"],
};

const EXPLAINED: Record<string, string> = {
  ASK: "asked a colleague",
  NOT_A_RECEIPT: "not a customer receipt",
  DEPOSITED: "cash deposited",
  BANK_TOMORROW: "cash to be banked tomorrow",
  BANK_DELAYED: "bank is delayed",
};

const ROLE_WORDS: Record<string, string> = { CEO: "MD", FINANCE: "Finance", EVENT_OPERATIONS: "Event Operations" };

const json = (s: string | null): Record<string, unknown> | null => {
  try {
    const v = s ? JSON.parse(s) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** One line of history in plain words, or null when it is not a Finance event. `nameOf` turns a user id into a name. */
export function describeEvent(e: RawEvent, nameOf: (id: string) => string): { group: HistoryGroup; what: string; note: string | null } | null {
  if ((REFUSED_ACTIONS as readonly string[]).includes(e.action)) return { group: "blocked", what: "Was stopped", note: e.newValue ?? e.reason };
  if (e.entityType === "HrOpsFlag" && e.action === "FLAG_SET") return { group: "settings", what: `Turned Finance controls ${e.newValue === "true" ? "on" : "off"}`, note: null };
  if (e.entityType === "HrOpsRoleGrant") {
    const v = json(e.action === "ROLE_GRANTED" ? e.newValue : e.oldValue);
    const role = ROLE_WORDS[String(v?.role ?? "")];
    if (!v || !role) return null;
    const who = nameOf(String(v.userId ?? ""));
    return { group: "settings", what: e.action === "ROLE_GRANTED" ? `Gave ${who} the ${role} role` : `Removed the ${role} role from ${who}`, note: null };
  }
  if (e.action.startsWith("EXPLAINED_")) {
    const answer = e.action.slice("EXPLAINED_".length);
    const extra = answer === "ASK" && e.newValue ? `asked ${nameOf(e.newValue)}` : answer === "DEPOSITED" && e.newValue ? `cash deposited, slip ${e.newValue}` : (EXPLAINED[answer] ?? "explained");
    return { group: "receipts", what: `Explained ${e.entityType === "FinBankTxn" ? "a bank line" : "a receipt"}: ${extra}`, note: e.reason };
  }
  const w = WORDS[`${e.entityType}.${e.action}`];
  if (!w) return null;
  const [group, what] = w;
  switch (e.action) {
    case "ASKED":
      return { group, what: e.newValue ? `Asked ${nameOf(e.newValue)}` : what, note: e.reason };
    case "CALLED":
    case "CALL_RECORDED":
    case "IMPORTED":
      return { group, what, note: e.newValue };
    case "DATE_GIVEN":
    case "MD_PAY_BY":
      return { group, what: e.newValue ? `${what}: ${dayWord(e.newValue)}` : what, note: e.reason };
    case "DATE_MOVED":
    case "DUE_DATE_SET":
      return { group, what: `${what}${e.oldValue ? ` from ${dayWord(e.oldValue)}` : ""}${e.newValue ? ` to ${dayWord(e.newValue)}` : ""}`, note: e.reason };
    case "invoice_amounts_adjusted":
      return { group, what: amountsChanged(json(e.newValue)) ?? what, note: e.reason };
    case "CLOSED":
      return { group, what, note: e.entityType === "FinDailyClose" ? e.newValue : e.reason };
    default:
      return { group, what, note: e.reason };
  }
}

/** "Changed an invoice by hand: paid amount from ₹90,000 to ₹40,000". */
function amountsChanged(v: Record<string, unknown> | null): string | null {
  if (!v) return null;
  const n = (k: string) => (typeof v[k] === "number" ? (v[k] as number) : null);
  const part = (word: string, a: number | null, b: number | null) => (a != null && b != null && a !== b ? `${word} from ${rupees(a)} to ${rupees(b)}` : null);
  const paid = part("paid amount", n("paidBefore"), n("paidAfter"));
  const parts = [part("total", n("totalBefore"), n("totalAfter")), paid].filter(Boolean);
  return parts.length ? `Changed an invoice by hand: ${parts.join(", ")}` : null;
}

function dayWord(v: string): string {
  const k = v.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(k) ? new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) : v;
}
