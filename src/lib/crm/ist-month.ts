// A calendar month as India sees it. The server runs on UTC, so a month built
// from UTC (or server-local) midnights starts 5½ hours late: an event or
// follow-up on the 1st, saved at India midnight (18:30 UTC the day before),
// lands in the previous month's window and is missing from its own month.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** [1st 00:00 IST, next month's 1st 00:00 IST) for month 1-12. */
export function istMonthWindow(year: number, month: number): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - IST_OFFSET_MS),
    end: new Date(Date.UTC(year, month, 1) - IST_OFFSET_MS),
  };
}

/** India's calendar day ("YYYY-MM-DD") of an instant. */
export function istDayKey(instant: Date | string): string {
  return new Date(new Date(instant).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** India's month and year right now (the server clock is UTC). */
export function istMonthOf(now: Date = new Date()): { month: number; year: number } {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return { month: d.getUTCMonth() + 1, year: d.getUTCFullYear() };
}

/** Today's day of the month in India, and how many days that month has. */
export function istDayOfMonth(now: Date = new Date()): { day: number; days: number } {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return { day: d.getUTCDate(), days: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() };
}

const IST_TIME = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

/** India clock time of an instant as { time: "9:00", meridiem: "AM" }. Same on server and browser. */
export function istClockLabel(instant: Date | string): { time: string; meridiem: string } {
  const parts = IST_TIME.formatToParts(new Date(instant));
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return { time: `${get("hour")}:${get("minute")}`, meridiem: get("dayPeriod").toUpperCase() };
}

/** A "YYYY-MM-DD" day key as a Date at local noon, safe to hand to date-fns `format` for day labels. */
export function dayKeyToDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/** The day key `days` after (or before) a "YYYY-MM-DD" key. */
export function shiftDayKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
