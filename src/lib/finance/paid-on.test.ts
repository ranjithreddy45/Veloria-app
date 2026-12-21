import { describe, it, expect } from "vitest";
import { parsePaidOn, paidOnBounds } from "./paid-on";

// 21 Dec 2026, 10:00 in India (04:30 UTC).
const NOW = new Date("2026-12-21T04:30:00Z");
// 21 Dec 2026, 01:00 in India — still 20 Dec in UTC.
const EARLY = new Date("2026-12-20T19:30:00Z");

describe("parsePaidOn", () => {
  it("empty means now (the old behaviour)", () => {
    for (const v of [undefined, null, "", "   "]) {
      expect(parsePaidOn(v, NOW)).toEqual({ ok: true, date: NOW, backdated: false });
    }
  });

  it("today keeps the current time of day", () => {
    expect(parsePaidOn("2026-12-21", NOW)).toEqual({ ok: true, date: NOW, backdated: false });
  });

  it("today is India's day, not the server's UTC day", () => {
    expect(parsePaidOn("2026-12-21", EARLY)).toEqual({ ok: true, date: EARLY, backdated: false });
    // 20 Dec is yesterday in India, so it is a past day at noon.
    const r = parsePaidOn("2026-12-20", EARLY);
    expect(r).toEqual({ ok: true, date: new Date("2026-12-20T06:30:00Z"), backdated: true });
  });

  it("a past day is 12:00 noon India time on that day", () => {
    const r = parsePaidOn("2026-12-18", NOW);
    expect(r).toEqual({ ok: true, date: new Date("2026-12-18T06:30:00Z"), backdated: true });
  });

  it("early in a month, the last days of last month still stay in their own month", () => {
    const r = parsePaidOn("2026-11-30", new Date("2026-12-02T04:30:00Z"));
    expect(r.ok && r.date.toISOString()).toBe("2026-11-30T06:30:00.000Z");
  });

  it("refuses a future day", () => {
    expect(parsePaidOn("2026-12-22", NOW)).toEqual({ ok: false, error: "Date paid can't be in the future." });
    // 21 Dec is already today in India even though it is 20 Dec in UTC: 22 Dec is future.
    expect(parsePaidOn("2026-12-22", EARLY).ok).toBe(false);
  });

  it("allows back to the 1st of this month and refuses last month after the first days", () => {
    expect(parsePaidOn("2026-12-01", NOW).ok).toBe(true);
    expect(parsePaidOn("2026-11-30", NOW)).toEqual({
      ok: false,
      error: "Date paid can't be earlier than 1 Dec 2026. For older payments, ask Finance.",
    });
  });

  it("on the 2nd, allows 3 days back into last month and no further", () => {
    const d2 = new Date("2026-12-02T04:30:00Z");
    expect(parsePaidOn("2026-11-29", d2).ok).toBe(true);
    expect(parsePaidOn("2026-11-28", d2).ok).toBe(false);
  });

  it("refuses a bad format or a date that does not exist", () => {
    for (const v of ["21-12-2026", "2026/12/18", "2026-12-1", "yesterday", "2026-02-30", "2026-13-01"]) {
      const r = parsePaidOn(v, NOW);
      expect(r.ok).toBe(false);
    }
  });
});

describe("paidOnBounds", () => {
  it("runs from the 1st of this India month (or 3 days back, if earlier) to today", () => {
    expect(paidOnBounds(NOW)).toEqual({ min: "2026-12-01", max: "2026-12-21" });
    expect(paidOnBounds(EARLY)).toEqual({ min: "2026-12-01", max: "2026-12-21" });
    expect(paidOnBounds(new Date("2027-01-01T04:30:00Z"))).toEqual({ min: "2026-12-29", max: "2027-01-01" });
  });

  it("its ends are exactly what parsePaidOn accepts", () => {
    const { min, max } = paidOnBounds(NOW);
    expect(parsePaidOn(min, NOW).ok).toBe(true);
    expect(parsePaidOn(max, NOW).ok).toBe(true);
  });
});
