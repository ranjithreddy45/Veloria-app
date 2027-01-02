// ============================================================
// India time for everything the app SHOWS.
//
// The server runs on UTC; staff and customers are in India (UTC+05:30, no
// daylight saving). A date formatted with the machine's own clock is
// therefore one day early on the server for anything saved at India midnight
// (18:30 UTC the day before), 5 h 30 min early for a time, and different
// between the server's HTML and the browser, so the page changes under the
// reader.
//
// The rule: a date or time that is drawn is India's, whatever machine draws
// it. Three tools, all pure and safe in a "use client" file (no imports that
// reach the server):
//
//   INDIA_TZ          for Intl / toLocaleDateString: { timeZone: INDIA_TZ }
//   istWallClock(d)   for date-fns and the get*() readers, which only know the
//                     machine's clock: format(istWallClock(d), "dd MMM yyyy")
//   istDateKey(d)     India's day as yyyy-mm-dd, to compare days
//
// A calendar day saved at UTC midnight (@db.Date columns) stays on the same
// day in India time (05:30 that morning), so one rule serves both kinds.
// The one exception: a value that means a UTC day but sits late in it (a
// range end saved as 23:59:59 UTC). India time would show the next day; use
// { timeZone: "UTC" } for those and say why.
//
// Windows for queries ("today's payments") are a different job: src/lib/home/ist.ts.
// ============================================================

import { istDateKey as homeIstDateKey } from "@/lib/home/ist";

export const INDIA_TZ = "Asia/Kolkata";

const IST_OFFSET_MIN = 330;

type DateInput = Date | string | number;

/**
 * A Date whose LOCAL fields (getDate, getHours, and what date-fns reads) are
 * the India wall clock of `value`, on any machine. It is for reading and
 * formatting only: never save it, send it to the server or compare it with a
 * real instant.
 */
export function istWallClock(value: DateInput): Date {
  const d = new Date(value);
  return new Date(d.getTime() + (IST_OFFSET_MIN + d.getTimezoneOffset()) * 60_000);
}

/** India's calendar day of `value` as yyyy-mm-dd. */
export function istDateKey(value: DateInput): string {
  return homeIstDateKey(new Date(value));
}

/** India's today as yyyy-mm-dd. */
export function istTodayKey(): string {
  return homeIstDateKey(new Date());
}

/** True when both fall on the same India day. */
export function isSameIstDay(a: DateInput, b: DateInput): boolean {
  return istDateKey(a) === istDateKey(b);
}

/**
 * True once the India day of `value` is over. For "expires on" and "due on"
 * days, which last through the end of the day they name.
 */
export function istDayHasPassed(value: DateInput): boolean {
  return istDateKey(value) < istTodayKey();
}

const TIME_FMT = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: INDIA_TZ });

/** "8:27 pm" on the India clock. */
export function formatIndiaTime(value: DateInput | null | undefined): string {
  if (value === null || value === undefined || value === "") return "--";
  return TIME_FMT.format(new Date(value));
}
