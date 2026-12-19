import { describe, expect, it } from "vitest";
import { istDayOfMonth } from "./ist-month";
import { NO_MONTH } from "./lead-team";
import { bookingsToGo, targetPlan } from "./target-plan";

const month = (value: number, targetValue: number, over = {}) => ({ ...NO_MONTH, value, targetValue, ...over });

describe("what is left of a target", () => {
  it("the team on 19 December: 80 lakh, 15.2 done, 13 days left", () => {
    const p = targetPlan(month(1_520_000, 8_000_000), 19, 31)!;
    expect(p).toMatchObject({ toGo: 6_480_000, daysLeft: 13, pct: 19, expectedPct: 58 });
    expect(Math.round(p.perDay)).toBe(498_462);
    expect(Math.round(p.behind)).toBe(Math.round((8_000_000 * 18) / 31 - 1_520_000));
  });
  it("nobody is behind on the 1st, and the last day still counts as a day", () => {
    expect(targetPlan(month(0, 100), 1, 31)).toMatchObject({ behind: 0, daysLeft: 31 });
    expect(targetPlan(month(0, 100), 31, 31)).toMatchObject({ daysLeft: 1, perDay: 100 });
  });
  it("reached: nothing to do, and how far over", () => {
    expect(targetPlan(month(120, 100), 10, 30)).toMatchObject({ toGo: 0, perDay: 0, behind: 0, pct: 120 });
  });
  it("a target in bookings only counts bookings; no target, no plan", () => {
    expect(targetPlan(month(999, 0, { bookings: 2, targetBookings: 10 }), 16, 30)).toMatchObject({ unit: "bookings", toGo: 8, behind: 3 });
    expect(targetPlan(month(999, 0), 16, 30)).toBeNull();
    expect(targetPlan(null, 16, 30)).toBeNull();
  });
  it("turns the gap into bookings only when there are enough to judge by", () => {
    const p = targetPlan(month(0, 1_000_000), 10, 30)!;
    expect(bookingsToGo(p, { count: 10, value: 1_500_000 })).toEqual({ count: 7, each: 150_000 });
    expect(bookingsToGo(p, { count: 4, value: 600_000 })).toBeNull();
  });
  it("reads the day in India, not on the server", () => {
    expect(istDayOfMonth(new Date("2026-12-31T19:00:00Z"))).toEqual({ day: 1, days: 31 });
    expect(istDayOfMonth(new Date("2028-02-10T05:00:00Z"))).toEqual({ day: 10, days: 29 });
  });
});
