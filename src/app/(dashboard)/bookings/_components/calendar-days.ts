// ============================================================
// Calendar days as keys ("YYYY-MM-DD").
// ------------------------------------------------------------
// The grid, the week and the day card all work on day keys, never on Date
// objects read off the device clock, so a day cannot slide to its neighbour
// in any timezone (the business runs on India time, the server on UTC).
// The only Date maths here is on UTC parts of a key, the same way
// shiftDayKey (src/lib/crm/ist-month.ts) does it.
// ============================================================

import { shiftDayKey } from "@/lib/crm/ist-month";

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12" for year 2026, month 12 (months count from 1). */
export function monthKeyOf(year: number, month: number): string {
  return `${year}-${pad(month)}`;
}

/** The year and month (1-12) a day key or a month key belongs to. */
export function monthOfKey(key: string): { year: number; month: number } {
  const [y, m] = key.split("-").map(Number);
  return { year: y!, month: m! };
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOfKey(dayKey: string): number {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

/** How many days the month has. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The seven day keys, Sunday to Saturday, of the week a day is in. */
export function weekOf(dayKey: string): string[] {
  const sunday = shiftDayKey(dayKey, -weekdayOfKey(dayKey));
  return Array.from({ length: 7 }, (_, i) => shiftDayKey(sunday, i));
}

export interface GridDay {
  key: string;
  /** False for the grey days of the months before and after. */
  inMonth: boolean;
}

/**
 * The month as whole weeks, Sunday to Saturday: the last days of the month
 * before, every day of the month, the first days of the month after.
 */
export function monthGrid(year: number, month: number): GridDay[][] {
  const first = `${monthKeyOf(year, month)}-01`;
  const last = `${monthKeyOf(year, month)}-${pad(daysInMonth(year, month))}`;
  const prefix = monthKeyOf(year, month);
  const weeks: GridDay[][] = [];
  for (let sunday = weekOf(first)[0]!; sunday <= last; sunday = shiftDayKey(sunday, 7)) {
    weeks.push(weekOf(sunday).map((key) => ({ key, inMonth: key.startsWith(prefix) })));
  }
  return weeks;
}

/** The same day of the month `months` later (or earlier), kept inside a shorter month: 31 Jan + 1 → 28 Feb. */
export function shiftMonthKey(dayKey: string, months: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const first = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth() + 1;
  return `${monthKeyOf(year, month)}-${pad(Math.min(d!, daysInMonth(year, month)))}`;
}

/**
 * The day the day card shows when nobody has picked one: today when the month
 * on screen is this month, else the 1st.
 */
export function defaultDayKey(monthKey: string, todayKey: string): string {
  return todayKey.startsWith(monthKey) ? todayKey : `${monthKey}-01`;
}
