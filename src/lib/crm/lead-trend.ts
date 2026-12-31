import { istDayKey, shiftDayKey } from "./ist-month";

// The small charts on the Leads page: how many leads came in (or closed) in
// each three-day step of the last 36 days, by the India calendar. Pure.

export const TREND_STEPS = 12;
export const TREND_STEP_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / DAY_MS;

/** Counts per step, oldest first. The last step ends today; anything outside the 36 days is left out. */
export function trendOf(days: Iterable<Date | string>, now: Date): number[] {
  const today = dayNumber(istDayKey(now));
  const out = Array<number>(TREND_STEPS).fill(0);
  for (const d of days) {
    const ago = today - dayNumber(istDayKey(d));
    if (ago < 0) continue;
    const step = TREND_STEPS - 1 - Math.floor(ago / TREND_STEP_DAYS);
    if (step >= 0) out[step] += 1;
  }
  return out;
}

/** Came in during the last seven India days, today included. */
export function isNewThisWeek(createdAt: Date | string, now: Date): boolean {
  const day = istDayKey(createdAt);
  const today = istDayKey(now);
  return day <= today && day >= shiftDayKey(today, -6);
}
