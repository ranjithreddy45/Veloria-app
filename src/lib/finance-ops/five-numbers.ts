// ============================================================
// finance-ops: the five numbers (spec §4). Pure: the server loads the facts,
// this decides what counts and scores it. Unit-tested in five-numbers.test.ts.
// Time comes in as an IST day key ("YYYY-MM-DD"); nothing here reads a clock.
//
// Points for each = actual ÷ target × points, never more than the full points.
// Number 5 is special: on time = full points, up to 2 days late = half, later
// = none. A number with no records in the period is left out and its points
// are spread over the rest in proportion, so the total stays out of 100.
// Scores support decisions. They never trigger pay or discipline.
// ============================================================

import { HR_DEFAULT_CALENDAR, isWorkingDay, shiftDayKey, type WorkCalendar } from "@/lib/hr-ops/calendar";

export type NumberKey = "paid3d" | "matched" | "onTime" | "profit7d" | "closed";

export interface NumberDef {
  key: NumberKey;
  n: 1 | 2 | 3 | 4 | 5;
  label: string;
  points: number;
}

export const FIVE_NUMBERS: readonly NumberDef[] = [
  { key: "paid3d", n: 1, label: "Events fully paid 3 days before", points: 30 },
  { key: "matched", n: 2, label: "Receipts matched to bank next day", points: 20 },
  { key: "onTime", n: 3, label: "Bills, owners and taxes paid on time", points: 20 },
  { key: "profit7d", n: 4, label: "Event profit ready in 7 days", points: 15 },
  { key: "closed", n: 5, label: "Last month closed by the 5th", points: 15 },
];

/** Targets: percentages for 1–4, the day of the month for 5. Only the MD edits them. */
export interface Targets {
  paid3d: number;
  matched: number;
  onTime: number;
  profit7d: number;
  closeDay: number;
}

export const DEFAULT_TARGETS: Targets = { paid3d: 100, matched: 100, onTime: 95, profit7d: 90, closeDay: 5 };

/** Finance works 10:00–19:00, Sunday off (spec §5, owner decision 4). */
export const FINANCE_CALENDAR: WorkCalendar = HR_DEFAULT_CALENDAR;

/** Days late on number 5 that still earn half the points. */
export const CLOSE_GRACE_DAYS = 2;

const DAY = 86_400_000;
const ord = (k: string) => Math.round(Date.parse(`${k}T00:00:00Z`) / DAY);
export const daysFrom = (from: string, to: string) => ord(to) - ord(from);
const maxKey = (a: string, b: string) => (a > b ? a : b);

/** "2027-01" → first and last day keys. */
export function monthBounds(month: string): { first: string; last: string } {
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { first, last };
}

export const monthOfKey = (dayKey: string) => dayKey.slice(0, 7);
export const inMonth = (dayKey: string, month: string) => dayKey.slice(0, 7) === month;

export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

// ------------------------------------------------------------
// Number 1: events fully paid 3 days before
// ------------------------------------------------------------

export interface EventPaidFacts {
  key: string;
  /** IST day of the event. */
  eventKey: string;
  /** IST day the event was booked (its first invoice was raised). */
  madeKey: string;
  /** IST day the payments first covered everything owed; null = not fully paid. */
  fullyPaidKey: string | null;
  /** Paid in full with no dated payment behind it (an adjustment): left out. */
  settledUndated?: boolean;
  /** An MD-approved corporate purchase order with credit: due on this IST day instead. */
  creditKey?: string | null;
}

export type PaidOutcome = "on-time" | "late" | "not-due" | "left-out";

/**
 * When the event had to be fully paid: 3 days before; at booking when booked
 * less than 3 days before; on the credit date for an approved corporate credit.
 */
export function paidDueKey(e: EventPaidFacts): string {
  if (e.creditKey) return e.creditKey;
  return maxKey(shiftDayKey(e.eventKey, -3), e.madeKey);
}

/**
 * An event the MD allowed to run unpaid still counts as not paid on time: the
 * only thing that matters is the day the money was in. A corporate credit
 * event is never late before its credit date (test 9).
 */
export function paidOutcome(e: EventPaidFacts, todayKey: string): PaidOutcome {
  if (e.settledUndated) return "left-out";
  const due = paidDueKey(e);
  if (e.fullyPaidKey && e.fullyPaidKey <= due) return "on-time";
  if (todayKey <= due) return "not-due";
  return "late";
}

/** Events held this month (event day in the month, up to today). */
export function countPaid<T extends EventPaidFacts>(events: readonly T[], month: string, todayKey: string) {
  const rows = events
    .filter((e) => inMonth(e.eventKey, month) && e.eventKey <= todayKey)
    .map((e) => ({ ...e, dueKey: paidDueKey(e), outcome: paidOutcome(e, todayKey) }));
  const counted = rows.filter((r) => r.outcome === "on-time" || r.outcome === "late");
  return { done: counted.filter((r) => r.outcome === "on-time").length, total: counted.length, rows };
}

// ------------------------------------------------------------
// Number 2: receipts matched to bank next day
// ------------------------------------------------------------

export interface ReceiptFacts {
  id: string;
  /** IST day the receipt was recorded as paid. */
  receiptKey: string;
  /** IST day it was matched to a bank or gateway entry; null = not matched. */
  matchedKey: string | null;
}

/** End of the next working day after the receipt (Finance's calendar). */
export function matchDeadline(receiptKey: string, cal: WorkCalendar = FINANCE_CALENDAR): string {
  let k = shiftDayKey(receiptKey, 1);
  for (let i = 0; i < 14 && !isWorkingDay(cal, k); i++) k = shiftDayKey(k, 1);
  return k;
}

export type MatchOutcome = "in-time" | "late" | "not-due";

export function matchOutcome(r: ReceiptFacts, todayKey: string, cal: WorkCalendar = FINANCE_CALENDAR): MatchOutcome {
  const deadline = matchDeadline(r.receiptKey, cal);
  if (r.matchedKey && r.matchedKey <= deadline) return "in-time";
  if (todayKey <= deadline) return "not-due"; // the next working day has not ended yet
  return "late";
}

/** Receipts recorded this month whose next working day has ended (or that are already matched). */
export function countMatched<T extends ReceiptFacts>(receipts: readonly T[], month: string, todayKey: string, cal: WorkCalendar = FINANCE_CALENDAR) {
  const rows = receipts
    .filter((r) => inMonth(r.receiptKey, month) && r.receiptKey <= todayKey)
    .map((r) => ({ ...r, deadlineKey: matchDeadline(r.receiptKey, cal), outcome: matchOutcome(r, todayKey, cal) }));
  const counted = rows.filter((r) => r.outcome !== "not-due");
  return { done: counted.filter((r) => r.outcome === "in-time").length, total: counted.length, rows };
}

// ------------------------------------------------------------
// Number 3: bills, owners and taxes paid on time
// ------------------------------------------------------------

export interface DueFacts {
  id: string;
  kind: string;
  label: string;
  amount: number;
  dueKey: string;
  /** IST day it was paid; null = not paid. */
  paidKey: string | null;
  /**
   * Finance could not pay before this day because it waited on someone else
   * (proof from Event Operations, the MD's approval). Null = nothing waited.
   */
  excusedUntilKey?: string | null;
  /** Still waiting on someone else today (e.g. a bill sent back for missing proof). */
  waitingOn?: string | null;
}

export type DueOutcome = "on-time" | "late" | "not-due" | "waiting";

/** The day Finance is judged against: the due day, or later when it waited on someone else. */
export function effectiveDueKey(d: DueFacts): string {
  return d.excusedUntilKey ? maxKey(d.dueKey, d.excusedUntilKey) : d.dueKey;
}

export function dueOutcome(d: DueFacts, todayKey: string): DueOutcome {
  const due = effectiveDueKey(d);
  if (d.paidKey) return d.paidKey <= due ? "on-time" : "late";
  if (d.waitingOn) return "waiting"; // not late for Finance while it waits on someone else
  if (todayKey <= due) return "not-due";
  return "late";
}

/** Payments due this month (by the day Finance is judged against), up to today. */
export function countOnTime<T extends DueFacts>(dues: readonly T[], month: string, todayKey: string) {
  const rows = dues
    .map((d) => ({ ...d, effectiveKey: effectiveDueKey(d), outcome: dueOutcome(d, todayKey) }))
    .filter((r) => inMonth(r.effectiveKey, month) && (r.effectiveKey < todayKey || r.paidKey != null));
  const counted = rows.filter((r) => r.outcome === "on-time" || r.outcome === "late");
  return { done: counted.filter((r) => r.outcome === "on-time").length, total: counted.length, rows };
}

// ------------------------------------------------------------
// Number 4: event profit ready in 7 days
// ------------------------------------------------------------

export interface EventCloseFacts {
  key: string;
  eventKey: string;
  /** IST day Finance closed it with its final cost; null = not closed. */
  closedKey: string | null;
}

export const PROFIT_READY_DAYS = 7;

/** Events whose 7 days ended this month (before today). */
export function countProfitReady<T extends EventCloseFacts>(events: readonly T[], month: string, todayKey: string) {
  const rows = events
    .map((e) => {
      const endKey = shiftDayKey(e.eventKey, PROFIT_READY_DAYS);
      const outcome = e.closedKey && e.closedKey <= endKey ? "in-time" : e.closedKey ? "late" : todayKey <= endKey ? "not-due" : "late";
      return { ...e, endKey, outcome: outcome as "in-time" | "late" | "not-due" };
    })
    .filter((r) => inMonth(r.endKey, month) && r.endKey < todayKey);
  return { done: rows.filter((r) => r.outcome === "in-time").length, total: rows.length, rows };
}

// ------------------------------------------------------------
// Number 5: last month closed by the 5th
// ------------------------------------------------------------

export interface CloseFacts {
  /** The month being closed, "YYYY-MM" (the month before the scored month). */
  closingMonth: string;
  /** IST day it was closed; null = still open. */
  closedKey: string | null;
}

export type CloseOutcome = { state: "on-time" | "half" | "late"; dueKey: string; daysLate: number } | { state: "pending"; dueKey: string; daysLate: 0 };

/** Due on the target day of the scored month (the month after the one being closed). */
export function closeOutcome(f: CloseFacts, scoredMonth: string, closeDay: number, todayKey: string): CloseOutcome {
  const dueKey = `${scoredMonth}-${String(Math.min(Math.max(1, Math.round(closeDay)), 28)).padStart(2, "0")}`;
  if (f.closedKey) {
    const daysLate = Math.max(0, daysFrom(dueKey, f.closedKey));
    return { state: daysLate === 0 ? "on-time" : daysLate <= CLOSE_GRACE_DAYS ? "half" : "late", dueKey, daysLate };
  }
  const daysLate = daysFrom(dueKey, todayKey);
  // Still open: no score until the grace days are over (it can still earn half).
  if (daysLate <= CLOSE_GRACE_DAYS) return { state: "pending", dueKey, daysLate: 0 };
  return { state: "late", dueKey, daysLate };
}

// ------------------------------------------------------------
// Scoring
// ------------------------------------------------------------

export interface FiveInputs {
  paid3d: { done: number; total: number };
  matched: { done: number; total: number };
  onTime: { done: number; total: number };
  profit7d: { done: number; total: number };
  closed: CloseOutcome;
}

export interface ScoredNumber {
  key: NumberKey;
  n: number;
  label: string;
  /** Percent achieved (1–4), null when there are no records. */
  pct: number | null;
  /** The target as shown: "100%", "95%", or the close day "5 Jan". */
  target: number;
  /** The points this number can earn after spreading; 0 when left out. */
  maxPoints: number;
  /** Points earned, unrounded; null when left out. */
  points: number | null;
  done: number;
  total: number;
  leftOut: boolean;
}

export interface FiveScore {
  rows: ScoredNumber[];
  /** Unrounded total of the points earned. */
  total: number;
  /** Rounded for display. */
  totalShown: number;
  /** Points that could be earned: 100 unless every number is left out. */
  possible: number;
}

/** One decimal, as shown on the screen. */
export const round1 = (n: number) => Math.round(n * 10) / 10;

export function scoreFive(inp: FiveInputs, targets: Targets = DEFAULT_TARGETS): FiveScore {
  const pctTargets: Record<Exclude<NumberKey, "closed">, number> = {
    paid3d: targets.paid3d,
    matched: targets.matched,
    onTime: targets.onTime,
    profit7d: targets.profit7d,
  };
  const present = (d: NumberDef) => (d.key === "closed" ? inp.closed.state !== "pending" : inp[d.key].total > 0);
  const kept = FIVE_NUMBERS.filter(present);
  const keptPoints = kept.reduce((n, d) => n + d.points, 0);
  const scale = keptPoints > 0 ? 100 / keptPoints : 0;

  const rows: ScoredNumber[] = FIVE_NUMBERS.map((d) => {
    const leftOut = !present(d);
    const maxPoints = leftOut ? 0 : d.points * scale;
    if (d.key === "closed") {
      const c = inp.closed;
      const share = c.state === "on-time" ? 1 : c.state === "half" ? 0.5 : 0;
      return { key: d.key, n: d.n, label: d.label, pct: null, target: targets.closeDay, maxPoints, points: leftOut ? null : maxPoints * share, done: share === 1 ? 1 : 0, total: leftOut ? 0 : 1, leftOut };
    }
    const { done, total } = inp[d.key];
    const target = pctTargets[d.key];
    const pct = total > 0 ? (done / total) * 100 : null;
    const ratio = pct == null || target <= 0 ? 0 : Math.min(1, pct / target);
    return { key: d.key, n: d.n, label: d.label, pct, target, maxPoints, points: leftOut ? null : maxPoints * ratio, done, total, leftOut };
  });
  const total = rows.reduce((n, r) => n + (r.points ?? 0), 0);
  return { rows, total, totalShown: Math.round(total), possible: kept.length ? 100 : 0 };
}
