// ============================================================
// Sales accountability: the rules, with no database in them.
// Safe in client components and tests.
// ============================================================

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface Reason {
  value: string;
  label: string;
}

/** Why a lead is deleted. "Other" needs a note. */
export const DELETE_REASONS: readonly Reason[] = [
  { value: "DUPLICATE", label: "Duplicate of another lead" },
  { value: "NOT_ENQUIRY", label: "Not an enquiry" },
  { value: "WRONG_NUMBER", label: "Wrong number" },
  { value: "VENDOR_STAFF", label: "Vendor or staff call" },
  { value: "TEST", label: "Test lead" },
  { value: "OTHER", label: "Other" },
];

export const DELETE_REASON_NEEDED = "Pick a reason for deleting.";

/** Why a Won lead has no payment yet. "Other" needs a note. */
export const UNPAID_REASONS: readonly Reason[] = [
  { value: "PAYING_ON_DATE", label: "Customer pays on a date" },
  { value: "PAID_NOT_RECORDED", label: "Paid, Finance to record it" },
  { value: "COMPANY_CREDIT", label: "Company pays after the event" },
  { value: "OTHER", label: "Other" },
];

/** What the Head of Sales did about a missed follow-up. "Something else" needs a note. */
export const LEADER_ACTIONS: readonly Reason[] = [
  { value: "SPOKE", label: "Spoke to the salesperson" },
  { value: "CALLED_CUSTOMER", label: "Called the customer myself" },
  { value: "OTHER", label: "Something else" },
];

export const NOTE_MAX = 500;

export function reasonLabel(list: readonly Reason[], value: string | null | undefined): string {
  return list.find((r) => r.value === value)?.label ?? "No reason given";
}

/** What was done about a missed follow-up: always with a line saying what happened. */
export function checkLeaderAction(input: { kind?: unknown; note?: unknown }): { ok: true; kind: string; note: string } | { ok: false; error: string } {
  const r = checkReason(LEADER_ACTIONS, { reason: input.kind, note: input.note }, "Pick what you did.");
  if (!r.ok) return r;
  if ((r.note ?? "").length < 3) return { ok: false, error: "Write a short note to say what happened." };
  return { ok: true, kind: r.reason, note: r.note! };
}

/** The answer tidied up, or what is wrong with it. */
export function checkReason(
  list: readonly Reason[],
  input: { reason?: unknown; note?: unknown } | null | undefined,
  missing: string,
): { ok: true; reason: string; note: string | null } | { ok: false; error: string } {
  const reason = typeof input?.reason === "string" ? input.reason : "";
  const note = typeof input?.note === "string" ? input.note.trim().slice(0, NOTE_MAX) : "";
  if (!list.some((r) => r.value === reason)) return { ok: false, error: missing };
  if (reason === "OTHER" && note.length < 3) return { ok: false, error: "Write a short note to say what happened." };
  return { ok: true, reason, note: note || null };
}

export interface UnpaidAnswer {
  reason: string;
  note?: string | null;
  /** "2026-12-31": the day the customer pays. Needed for PAYING_ON_DATE. */
  expectedOn?: string | null;
}

export const UNPAID_NEEDED = "No payment is recorded for this lead. Say why before marking it Won.";
const MAX_WAIT_DAYS = 400;

export function checkUnpaid(
  a: UnpaidAnswer | null | undefined,
  now: Date,
): { ok: true; reason: string; note: string | null; expectedAt: Date | null } | { ok: false; error: string } {
  const r = checkReason(UNPAID_REASONS, a, UNPAID_NEEDED);
  if (!r.ok) return r;
  let expectedAt: Date | null = null;
  const on = a?.expectedOn ?? "";
  if (on) {
    // The end of that day in India.
    const d = /^\d{4}-\d{2}-\d{2}$/.test(on) ? new Date(`${on}T23:59:59+05:30`) : null;
    if (!d || Number.isNaN(d.getTime())) return { ok: false, error: "Pick a valid payment date." };
    if (d < now) return { ok: false, error: "The payment date has already passed. Pick a later one." };
    if (d.getTime() - now.getTime() > MAX_WAIT_DAYS * DAY) return { ok: false, error: "That payment date is too far away." };
    expectedAt = d;
  }
  if (r.reason === "PAYING_ON_DATE" && !expectedAt) return { ok: false, error: "Pick the date the customer will pay." };
  return { ...r, expectedAt };
}

/** A reason holds until its date, or for a week when it has none. After that it is asked for again. */
export const UNPAID_REASON_DAYS = 7;
export function unpaidReasonHolds(r: { expectedAt: Date | null; updatedAt: Date } | null | undefined, now: Date): boolean {
  if (!r) return false;
  return now <= (r.expectedAt ?? new Date(r.updatedAt.getTime() + UNPAID_REASON_DAYS * DAY));
}

// ---- Missed follow-ups ---------------------------------------------------

/** Told to the Head of Sales this long after the follow-up was due. */
export const RAISE_AFTER_MS = 3 * HOUR;
/** Older misses are only raised when the event is this close. */
export const RAISE_LOOKBACK_MS = 7 * DAY;
export const EVENT_SOON_MS = 60 * DAY;
/** Acted on, but the customer still not contacted after this long: back on the list. */
export const BACK_AFTER_MS = 2 * DAY;

/** Does this missed follow-up belong on the Head of Sales' list? (Nobody has contacted the customer.) */
export function shouldRaise(l: { dueAt: Date; eventDate: Date | null }, now: Date): boolean {
  const late = now.getTime() - l.dueAt.getTime();
  if (late < RAISE_AFTER_MS) return false;
  if (late <= RAISE_LOOKBACK_MS) return true;
  if (!l.eventDate) return false;
  const toEvent = l.eventDate.getTime() - now.getTime();
  return toEvent > -DAY && toEvent <= EVENT_SOON_MS;
}

export interface ItemTimes {
  raisedAt: Date;
  clearedAt: Date | null;
  clearedHow: string | null;
  /** When someone acted on it, any order. */
  acted: readonly Date[];
}

/** Waiting for the Head of Sales at this moment. */
export function waitingAt(i: ItemTimes, at: Date): boolean {
  if (i.raisedAt > at || (i.clearedAt && i.clearedAt <= at)) return false;
  return !i.acted.some((a) => a <= at && at.getTime() - a.getTime() < BACK_AFTER_MS);
}

/** Waiting for more than a day since it was raised, or since it came back. */
export function lateAt(i: ItemTimes, at: Date): boolean {
  if (!waitingAt(i, at)) return false;
  const last = i.acted.filter((a) => a <= at).sort((a, b) => b.getTime() - a.getTime())[0];
  const from = last ? last.getTime() + BACK_AFTER_MS : i.raisedAt.getTime();
  return at.getTime() - from > DAY;
}

export interface DayCount {
  /** The Head of Sales or management did something about it that day. */
  acted: number;
  /** The salesperson contacted the customer before anyone had to act. */
  contacted: number;
  /** Still waiting when the day ended (or now). */
  waiting: number;
  late: number;
}

/**
 * One day's work. "Acted" needs a person to have recorded something: an item
 * that went away because its date was moved, or the lead was closed or
 * deleted, is never counted as work done.
 */
export function dayCount(items: readonly ItemTimes[], start: Date, end: Date, now: Date): DayCount {
  const at = end < now ? end : now;
  const inDay = (d: Date) => d >= start && d < end;
  const c: DayCount = { acted: 0, contacted: 0, waiting: 0, late: 0 };
  for (const i of items) {
    const acted = i.acted.some(inDay);
    if (acted) c.acted++;
    else if (i.clearedAt && inDay(i.clearedAt) && i.clearedHow === "CONTACTED") c.contacted++;
    if (waitingAt(i, at)) c.waiting++;
    if (lateAt(i, at)) c.late++;
  }
  return c;
}

// ---- Deleted leads ---------------------------------------------------------

export const PURGE_AFTER_MS = 30 * DAY;

/**
 * May a deleted lead be erased for good? Only once somebody agreed to THIS
 * deletion, and 30 days after they did.
 */
export function mayErase(deletedAt: Date, decisions: readonly { decision: string | null; deletedAt: Date; decidedAt: Date | null }[], now: Date): boolean {
  return decisions.some(
    (d) => d.decision === "AGREED" && d.decidedAt !== null && d.deletedAt.getTime() === deletedAt.getTime() && now.getTime() - d.decidedAt.getTime() > PURGE_AFTER_MS,
  );
}
