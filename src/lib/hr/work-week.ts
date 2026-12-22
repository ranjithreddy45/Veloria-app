// ============================================================
// The work week — pure.
//
// Owner, 22 Dec 2026: everyone gets ONE day off a week. Sales and Events
// (the Operations department) work Saturdays and Sundays and take their day
// off on another day, so no weekday is a weekend for the company as a whole.
// The attendance sheet used to treat every Saturday and Sunday as off (22
// working days in December 2026 instead of 26), and leave could not be taken
// or charged on a Saturday or Sunday at all.
//
// The rule now:
// - every day is a working day except a holiday;
// - each person is allowed one week off per week of the month (as many as
//   the month has Sundays: 4 or 5), whichever days they take;
// - Sales and Operations may have at most 2 people on a week off on the same
//   day, so the team is never all off together. Leave is never refused by
//   this limit (sickness can't be planned).
// ============================================================

/** How many people from one department may be on a week off on the same day. Keyed by lower-cased department name. */
export const WEEK_OFF_DAY_LIMIT: Readonly<Record<string, number>> = {
  sales: 2,
  operations: 2, // the Events team
};

/** How far ahead a week off may be booked. */
export const WEEK_OFF_PLAN_AHEAD_DAYS = 31;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Week offs a person is allowed in a month: one a week, i.e. one per Sunday the month has. */
export function weeklyOffAllowance(year: number, month: number): number {
  let n = 0;
  for (let d = 1; d <= daysInMonth(year, month); d++) {
    if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 0) n++;
  }
  return n;
}

/** Days a person is expected to work in the month: every day, less holidays and their weekly offs. */
export function monthWorkingDays(year: number, month: number, holidays: number): number {
  return Math.max(0, daysInMonth(year, month) - holidays - weeklyOffAllowance(year, month));
}

/** The same-day week-off limit for a department, or null when it has none. */
export function weekOffLimitFor(departmentName: string | null | undefined): number | null {
  const key = departmentName?.trim().toLowerCase();
  return key && key in WEEK_OFF_DAY_LIMIT ? WEEK_OFF_DAY_LIMIT[key] : null;
}

/** Is that day already full for a new week off? `othersOff` = colleagues in the department already off that day. */
export function weekOffDayFull(othersOff: number, limit: number | null): boolean {
  return limit != null && othersOff >= limit;
}

/** The message shown when the day is full. */
export function weekOffFullMessage(departmentName: string, limit: number): string {
  return `${limit} people from ${departmentName} already have a week off on this day. Pick another day so the team isn't short.`;
}
