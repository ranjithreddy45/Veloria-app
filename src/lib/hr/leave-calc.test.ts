import { describe, it, expect } from "vitest";
import { workingDays, rangesOverlap, dateKey } from "./leave-calc";

const d = (s: string) => new Date(s + "T00:00:00.000Z");

describe("workingDays", () => {
  it("counts a single full weekday as 1", () => {
    expect(workingDays(d("2026-06-15"), d("2026-06-15"))).toBe(1); // Mon
  });
  it("counts a single half-day as 0.5", () => {
    expect(workingDays(d("2026-06-15"), d("2026-06-15"), "FIRST_HALF")).toBe(0.5);
  });
  it("charges a Saturday or Sunday like any day (one week off a week, on any day)", () => {
    expect(workingDays(d("2026-06-13"), d("2026-06-13"))).toBe(1); // Sat
    expect(workingDays(d("2026-06-14"), d("2026-06-14"))).toBe(1); // Sun
    // Mon 15 → Mon 22 June 2026: all 8 days
    expect(workingDays(d("2026-06-15"), d("2026-06-22"))).toBe(8);
  });
  it("still skips a holiday that falls on a weekend", () => {
    const hol = new Set([dateKey(d("2026-06-13"))]);
    expect(workingDays(d("2026-06-12"), d("2026-06-14"), "FULL", "FULL", hol)).toBe(2);
  });
  it("weekendsOff: the old Mon–Fri count, kept for leave requested before the change", () => {
    expect(workingDays(d("2026-06-13"), d("2026-06-13"), "FULL", "FULL", new Set(), { weekendsOff: true })).toBe(0);
    // Mon 15 → Mon 22 June 2026: weekdays = 15,16,17,18,19, 22 = 6 days (skips 20,21)
    expect(workingDays(d("2026-06-15"), d("2026-06-22"), "FULL", "FULL", new Set(), { weekendsOff: true })).toBe(6);
  });
  it("excludes holidays", () => {
    const hol = new Set([dateKey(d("2026-06-17"))]);
    expect(workingDays(d("2026-06-15"), d("2026-06-19"), "FULL", "FULL", hol)).toBe(4);
  });
  it("applies half-day on first (second-half) and last (first-half) days", () => {
    // Mon 15 second half + Tue 16 full + Wed 17 first half = 0.5 + 1 + 0.5 = 2
    expect(workingDays(d("2026-06-15"), d("2026-06-17"), "SECOND_HALF", "FIRST_HALF")).toBe(2);
  });
  it("returns 0 when end is before start", () => {
    expect(workingDays(d("2026-06-20"), d("2026-06-15"))).toBe(0);
  });
});

describe("rangesOverlap", () => {
  it("detects overlap", () => {
    expect(rangesOverlap(d("2026-06-10"), d("2026-06-15"), d("2026-06-14"), d("2026-06-20"))).toBe(true);
  });
  it("detects no overlap", () => {
    expect(rangesOverlap(d("2026-06-10"), d("2026-06-12"), d("2026-06-14"), d("2026-06-20"))).toBe(false);
  });
});
