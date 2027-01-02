// Which day's attendance record a punch belongs to.
//
// A check-in belongs to India's today. Events run past midnight, so until
// 05:30 in the morning someone still checked in from the evening before is
// finishing that shift: their check-out closes yesterday's record. From 05:30
// a forgotten check-out is a regularization, not the button.
// Pure: `now` is always passed in.

import { istDateOnly, istDayWindow } from "@/lib/home/ist";

/** How long after India's midnight a check-out may still close yesterday. */
export const LATE_CHECK_OUT_MS = 5.5 * 60 * 60 * 1000;

interface PunchRow {
  /** UTC midnight of the attendance day. */
  date: Date;
  checkInAt: Date | null;
  checkOutAt: Date | null;
}

export interface PunchDay<T> {
  /** The attendance day the button acts on, as it is stored (UTC midnight). */
  date: Date;
  /** That day's record, if there is one. */
  rec: T | null;
  /** True when it is yesterday's shift, still waiting for its check-out. */
  fromYesterday: boolean;
}

/** The days whose records pickPunchDay needs: today, and yesterday before 05:30. */
export function punchDates(now: Date): Date[] {
  const late = now.getTime() - istDayWindow(now).start.getTime() < LATE_CHECK_OUT_MS;
  return late ? [istDateOnly(now), istDateOnly(now, -1)] : [istDateOnly(now)];
}

/** Picks the record the punch button acts on from one person's `rows`. */
export function pickPunchDay<T extends PunchRow>(now: Date, rows: readonly T[]): PunchDay<T> {
  const [today, yesterday] = punchDates(now);
  const on = (d: Date | undefined) => (d && rows.find((r) => r.date.getTime() === d.getTime())) ?? null;
  const isOpen = (r: T | null) => !!r?.checkInAt && !r.checkOutAt;

  const todayRec = on(today);
  const yesterdayRec = on(yesterday);
  if (!isOpen(todayRec) && isOpen(yesterdayRec)) return { date: yesterday, rec: yesterdayRec, fromYesterday: true };
  return { date: today, rec: todayRec, fromYesterday: false };
}
