import type { TeamTarget } from "@/lib/crm/lead-team";

// ============================================================
// From "₹15 L of ₹80 L" to what is left to do: how much to go, how much a day,
// and whether that is on track. Pure. Every day is a working day.
// ============================================================

export interface TargetPlan {
  /** What the target counts: rupees, or bookings when only a booking target is set. */
  unit: "value" | "bookings";
  target: number;
  achieved: number;
  toGo: number;
  /** Percent done, not capped: 120 means a fifth over. */
  pct: number;
  /** Where an even month would be at the start of today. */
  expected: number;
  expectedPct: number;
  /** How far below that. 0 = on track. */
  behind: number;
  /** Today included. */
  daysLeft: number;
  perDay: number;
}

export function targetPlan(m: TeamTarget | null | undefined, day: number, daysInMonth: number): TargetPlan | null {
  if (!m || (m.targetValue <= 0 && m.targetBookings <= 0)) return null;
  const unit = m.targetValue > 0 ? "value" : "bookings";
  const target = unit === "value" ? m.targetValue : m.targetBookings;
  const achieved = unit === "value" ? m.value : m.bookings;
  const toGo = Math.max(0, target - achieved);
  const daysLeft = Math.max(1, daysInMonth - day + 1);
  const expected = (target * (day - 1)) / daysInMonth;
  return {
    unit,
    target,
    achieved,
    toGo,
    pct: Math.round((achieved / target) * 100),
    expected,
    expectedPct: Math.round((expected / target) * 100),
    behind: Math.max(0, expected - achieved),
    daysLeft,
    perDay: toGo / daysLeft,
  };
}

/** A few bookings say nothing about the usual size of one. */
const ENOUGH = 5;

/** Bookings that would close the gap, at the size of this month's bookings. Null when there are too few to tell. */
export function bookingsToGo(plan: TargetPlan, won: { count: number; value: number }): { count: number; each: number } | null {
  if (plan.unit === "bookings" || plan.toGo === 0 || won.count < ENOUGH || won.value <= 0) return null;
  const each = won.value / won.count;
  return { count: Math.ceil(plan.toGo / each), each };
}
