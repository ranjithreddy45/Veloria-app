import { describe, expect, it } from "vitest";
import { isNewThisWeek, TREND_STEPS, trendOf } from "./lead-trend";

// 31 Dec 2026, 11:30 in India.
const now = new Date("2026-12-31T06:00:00Z");

describe("trendOf", () => {
  it("counts in three-day steps that end today, oldest first", () => {
    const t = trendOf(["2026-12-31T05:00:00Z", "2026-12-29T05:00:00Z", "2026-12-28T05:00:00Z", "2026-11-26T05:00:00Z"], now);
    expect(t).toHaveLength(TREND_STEPS);
    expect(t.at(-1)).toBe(2); // 29, 30, 31 Dec
    expect(t.at(-2)).toBe(1); // 26, 27, 28 Dec
    expect(t[0]).toBe(1); // 26, 27, 28 Nov
  });
  it("leaves out what is older or in the future", () => {
    expect(trendOf(["2026-11-25T05:00:00Z", "2027-01-02T05:00:00Z"], now).every((n) => n === 0)).toBe(true);
  });
  it("uses India's day: 11:30 pm UTC on the 28th is the 29th", () => {
    expect(trendOf(["2026-12-28T23:30:00Z"], now).at(-1)).toBe(1);
  });
});

describe("isNewThisWeek", () => {
  it("is seven India days, today included", () => {
    expect(isNewThisWeek("2026-12-24T18:30:00Z", now)).toBe(true); // 25 Dec 00:00 in India
    expect(isNewThisWeek("2026-12-24T18:29:00Z", now)).toBe(false);
  });
});
