import { describe, it, expect } from "vitest";
import { weeklyOffAllowance, monthWorkingDays, weekOffLimitFor, weekOffDayFull, WEEK_OFF_DAY_LIMIT } from "./work-week";

// ============================================================
// One week off a week, on any day (owner, 22 Dec 2026). December 2026 showed
// 22 working days on the attendance sheet because every Saturday and Sunday
// was treated as off; Sales and Events work weekends.
// ============================================================

describe("working days in a month", () => {
  it("December 2026: 31 days − Christmas − 4 week offs = 26 (was 22 under Sat+Sun off)", () => {
    expect(weeklyOffAllowance(2026, 12)).toBe(4);
    expect(monthWorkingDays(2026, 12, 1)).toBe(26);
  });
  it("a month with five Sundays allows five week offs", () => {
    // November 2026 starts on a Sunday: 1, 8, 15, 22, 29
    expect(weeklyOffAllowance(2026, 11)).toBe(5);
    expect(monthWorkingDays(2026, 11, 1)).toBe(24); // 30 − Rajyotsava − 5
  });
  it("February 2027 (28 days) allows four", () => {
    expect(monthWorkingDays(2027, 2, 0)).toBe(24);
  });
  it("never goes below zero", () => {
    expect(monthWorkingDays(2027, 2, 40)).toBe(0);
  });
});

describe("same-day week-off limit", () => {
  it("Sales and Operations (the Events team) allow 2 people off on one day", () => {
    expect(weekOffLimitFor("Sales")).toBe(2);
    expect(weekOffLimitFor(" operations ")).toBe(2);
    expect(WEEK_OFF_DAY_LIMIT.sales).toBe(2);
  });
  it("other departments, or none, have no limit", () => {
    expect(weekOffLimitFor("Human Resources")).toBeNull();
    expect(weekOffLimitFor(null)).toBeNull();
    expect(weekOffDayFull(10, null)).toBe(false);
  });
  it("the third person asking for a day two colleagues already have is refused", () => {
    expect(weekOffDayFull(0, 2)).toBe(false);
    expect(weekOffDayFull(1, 2)).toBe(false);
    expect(weekOffDayFull(2, 2)).toBe(true);
  });
});
