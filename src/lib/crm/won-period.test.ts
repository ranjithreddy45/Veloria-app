import { describe, expect, it } from "vitest";
import { countWonIn, isWonIn, wonInWhere } from "./won-period";

// 1 Dec 2026 00:00 IST
const DEC = new Date("2026-11-30T18:30:00Z");
const JAN = new Date("2026-12-31T18:30:00Z");

describe("won in a period", () => {
  it("an October lead won in December is a December win", () => {
    expect(isWonIn({ status: "WON", wonAt: new Date("2026-12-07T10:00:00Z") }, DEC, JAN)).toBe(true);
  });
  it("uses India's month: 1 Dec 00:10 IST is December, 30 Nov 23:50 IST is not", () => {
    expect(isWonIn({ status: "WON", wonAt: new Date("2026-11-30T18:40:00Z") }, DEC, JAN)).toBe(true);
    expect(isWonIn({ status: "WON", wonAt: new Date("2026-11-30T18:20:00Z") }, DEC, JAN)).toBe(false);
  });
  it("a lead won in November is not a December win", () => {
    expect(isWonIn({ status: "WON", wonAt: new Date("2026-11-20T10:00:00Z") }, DEC, JAN)).toBe(false);
  });
  it("a lead no longer Won does not count, even with a won date", () => {
    expect(isWonIn({ status: "LOST", wonAt: new Date("2026-12-07T10:00:00Z") }, DEC, JAN)).toBe(false);
  });
  it("an old Won lead with no won date is in no month, but counts for all time", () => {
    expect(isWonIn({ status: "WON", wonAt: null }, DEC, JAN)).toBe(false);
    expect(isWonIn({ status: "WON", wonAt: null }, null)).toBe(true);
  });
  it("counts", () => {
    const leads = [
      { status: "WON", wonAt: "2026-12-05T06:00:00Z" },
      { status: "WON", wonAt: "2026-12-19T06:00:00Z" },
      { status: "WON", wonAt: null },
      { status: "NEW", wonAt: null },
    ];
    expect(countWonIn(leads, DEC)).toBe(2);
    expect(countWonIn(leads, null)).toBe(3);
  });
  it("builds the database filter", () => {
    expect(wonInWhere({ gte: DEC })).toEqual({ status: "WON", wonAt: { gte: DEC } });
    expect(wonInWhere(undefined)).toEqual({ status: "WON" });
    expect(wonInWhere({})).toEqual({ status: "WON" });
  });
});
