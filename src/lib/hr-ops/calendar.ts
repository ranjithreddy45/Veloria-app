// ============================================================
// HR-ops business calendar — the ONE place "working hour" and "working day"
// are computed (spec 2.2). Pure: callers pass the calendar (hours, weekly
// offs), the holidays and the person's approved-leave days; nothing here
// reads the database or the clock.
// ------------------------------------------------------------
// All calendars are in India time. India has no daylight saving, so IST is a
// fixed UTC+05:30 offset and every conversion below is exact.
//
// Deliberately separate from src/lib/hr/leave-calc.ts (hard-coded Sat/Sun,
// feeds leave counts and payroll) and src/lib/crm/working-hours.ts (sales
// window, 7 days): changing either would change payroll or sales behaviour
// (DECISIONS D8).
// ============================================================

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export interface WorkCalendar {
  /** "HH:MM" in IST, e.g. "10:00". */
  workStart: string;
  /** "HH:MM" in IST, e.g. "19:00". Must be after workStart. */
  workEnd: string;
  /** Days of the week off: 0 = Sunday … 6 = Saturday. */
  weeklyOffs: number[];
  /** Holiday dates, "YYYY-MM-DD" (IST). */
  holidays?: ReadonlySet<string> | string[];
  /** The person's approved-leave dates, "YYYY-MM-DD" (IST). */
  leaveDays?: ReadonlySet<string> | string[];
}

/** HR's calendar from the spec: 10:00–19:00, Monday to Saturday, Sunday off. */
export const HR_DEFAULT_CALENDAR: WorkCalendar = { workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] };

function minutesOf(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Bad time "${hhmm}" — expected HH:MM`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Bad time "${hhmm}"`);
  return h * 60 + min;
}

function asSet(v: ReadonlySet<string> | string[] | undefined): ReadonlySet<string> {
  if (!v) return new Set();
  return Array.isArray(v) ? new Set(v) : v;
}

interface Compiled {
  startMin: number;
  endMin: number;
  offs: ReadonlySet<number>;
  holidays: ReadonlySet<string>;
  leave: ReadonlySet<string>;
}

function compile(cal: WorkCalendar): Compiled {
  const startMin = minutesOf(cal.workStart);
  const endMin = minutesOf(cal.workEnd);
  if (endMin <= startMin) throw new Error("workEnd must be after workStart");
  if (cal.weeklyOffs.length >= 7) throw new Error("A calendar needs at least one working weekday");
  return { startMin, endMin, offs: new Set(cal.weeklyOffs), holidays: asSet(cal.holidays), leave: asSet(cal.leaveDays) };
}

/** "YYYY-MM-DD" of an instant, in IST. */
export function istDayKey(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

/** UTC midnight of the IST day key, used as a day ordinal. */
function dayOrdinal(dayKey: string): number {
  return Date.parse(`${dayKey}T00:00:00.000Z`);
}

function keyOfOrdinal(ord: number): string {
  return new Date(ord).toISOString().slice(0, 10);
}

/** The instant at `minuteOfDay` IST on `dayKey`. */
function istInstant(dayKey: string, minuteOfDay: number): Date {
  return new Date(dayOrdinal(dayKey) + minuteOfDay * 60_000 - IST_MS);
}

/** The instant at "HH:MM" IST on a day key. */
export function istTime(dayKey: string, hhmm: string): Date {
  return istInstant(dayKey, minutesOf(hhmm));
}

/** The day key `n` calendar days after (or before, if negative) `dayKey`. */
export function shiftDayKey(dayKey: string, n: number): string {
  return keyOfOrdinal(dayOrdinal(dayKey) + n * DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(dayKey: string): number {
  return weekday(dayKey);
}

function weekday(dayKey: string): number {
  return new Date(dayOrdinal(dayKey)).getUTCDay();
}

function isWorkingDayC(c: Compiled, dayKey: string): boolean {
  return !c.offs.has(weekday(dayKey)) && !c.holidays.has(dayKey) && !c.leave.has(dayKey);
}

/** Is this IST date a working day (not a weekly off, holiday or approved leave)? */
export function isWorkingDay(cal: WorkCalendar, dayKey: string): boolean {
  return isWorkingDayC(compile(cal), dayKey);
}

/** The working window [start, end) of a working day, as instants. */
export function workingWindow(cal: WorkCalendar, dayKey: string): { start: Date; end: Date } | null {
  const c = compile(cal);
  if (!isWorkingDayC(c, dayKey)) return null;
  return { start: istInstant(dayKey, c.startMin), end: istInstant(dayKey, c.endMin) };
}

/** Is `at` inside working hours? */
export function isWithinWorkingHours(cal: WorkCalendar, at: Date): boolean {
  const w = workingWindow(cal, istDayKey(at));
  return !!w && at >= w.start && at < w.end;
}

// A calendar always has a working weekday, but holidays and leave can block a
// long stretch; scanning more than a year means the input is wrong.
const MAX_SCAN_DAYS = 400;

/**
 * Add working minutes to an instant. Time outside working hours does not
 * count: starting on a Sunday evening, 60 working minutes ends at 11:00 on
 * Monday (for a 10:00 start). Adding 0 to a time outside working hours
 * returns the start of the next working window.
 */
export function addWorkingMinutes(cal: WorkCalendar, from: Date, minutes: number): Date {
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error("minutes must be a non-negative number");
  const c = compile(cal);
  let remaining = minutes;
  let day = istDayKey(from);
  let cursor = from;
  for (let i = 0; i < MAX_SCAN_DAYS; i++) {
    if (isWorkingDayC(c, day)) {
      const start = istInstant(day, c.startMin);
      const end = istInstant(day, c.endMin);
      const begin = cursor > start ? cursor : start;
      if (begin < end) {
        const available = (end.getTime() - begin.getTime()) / 60_000;
        if (remaining <= available) return new Date(begin.getTime() + remaining * 60_000);
        remaining -= available;
      }
    }
    day = keyOfOrdinal(dayOrdinal(day) + DAY_MS);
    cursor = istInstant(day, 0);
  }
  throw new Error("No working time found within a year — check the calendar, holidays and leave");
}

/** Add whole working days: the same clock time on the Nth next working day (or that day's window end/start if outside it). */
export function addWorkingDays(cal: WorkCalendar, from: Date, days: number): Date {
  const c = compile(cal);
  const perDay = c.endMin - c.startMin;
  return addWorkingMinutes(cal, from, days * perDay);
}

/** Working minutes between two instants (0 if `to` is not after `from`). */
export function workingMinutesBetween(cal: WorkCalendar, from: Date, to: Date): number {
  if (to <= from) return 0;
  const c = compile(cal);
  let total = 0;
  let day = istDayKey(from);
  const lastDay = istDayKey(to);
  for (let i = 0; i < MAX_SCAN_DAYS * 10; i++) {
    if (isWorkingDayC(c, day)) {
      const start = istInstant(day, c.startMin);
      const end = istInstant(day, c.endMin);
      const a = Math.max(start.getTime(), from.getTime());
      const b = Math.min(end.getTime(), to.getTime());
      if (b > a) total += (b - a) / 60_000;
    }
    if (day === lastDay) return total;
    day = keyOfOrdinal(dayOrdinal(day) + DAY_MS);
  }
  throw new Error("Range too long");
}

/** Whole working days elapsed between two instants (working minutes ÷ the length of a working day). */
export function workingDaysBetween(cal: WorkCalendar, from: Date, to: Date): number {
  const c = compile(cal);
  return Math.floor(workingMinutesBetween(cal, from, to) / (c.endMin - c.startMin));
}

/**
 * The last moment inside working hours at or before `at` (spec 4.1: a
 * pre-deadline reminder that falls outside working hours goes out in the last
 * working window before the deadline). Returns null if there is none within a year.
 */
export function lastWorkingMomentAtOrBefore(cal: WorkCalendar, at: Date): Date | null {
  const c = compile(cal);
  let day = istDayKey(at);
  for (let i = 0; i < MAX_SCAN_DAYS; i++) {
    if (isWorkingDayC(c, day)) {
      const start = istInstant(day, c.startMin);
      const end = istInstant(day, c.endMin);
      if (at >= start) {
        if (at < end) return at;
        // The window closes at `end`; the last moment inside it is one minute before.
        return new Date(end.getTime() - 60_000);
      }
    }
    day = keyOfOrdinal(dayOrdinal(day) - DAY_MS);
    at = istInstant(day, 24 * 60 - 1);
  }
  return null;
}

/** The start of the next working window at or after `at` (`at` itself if inside working hours). */
export function nextWorkingMoment(cal: WorkCalendar, at: Date): Date {
  return addWorkingMinutes(cal, at, 0);
}
