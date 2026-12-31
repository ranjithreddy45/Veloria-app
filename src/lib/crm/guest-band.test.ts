import { describe, expect, it } from "vitest";
import { guestLabel, parseGuestBand } from "./guest-band";

describe("parseGuestBand", () => {
  it.each([
    // The shared "Get a Free Venue Quote" form
    ["Under 50", null, 49, 49],
    ["50-100", 50, 100, 50],
    ["100-200", 100, 200, 100],
    ["500+", 500, null, 500],
    // The KR Puram "Large Event Quote" form
    ["300–500", 300, 500, 300],
    ["500–800", 500, 800, 500],
    ["800–1,200", 800, 1200, 800],
    ["1,200+", 1200, null, 1200],
    // Machine-shaped and free-typed answers
    ["less_than_50", null, 49, 49],
    ["800_1200", 800, 1200, 800],
    ["above 1000", 1000, null, 1000],
    ["up to 100", null, 100, 100],
    ["250", 250, 250, 250],
    ["approx 250 guests", 250, 250, 250],
    ["200 to 150", 150, 200, 150],
  ])("%s → min %s, max %s, count %s", (raw, min, max, count) => {
    expect(parseGuestBand(raw)).toEqual({ band: raw, min, max, count });
  });

  it("keeps Under 50 out of the at-least-50 rule and apart from 50-100", () => {
    expect(parseGuestBand("Under 50")!.count).toBeLessThan(50);
    expect(parseGuestBand("Under 50")!.count).not.toBe(parseGuestBand("50-100")!.count);
  });

  it("returns null when there is no number", () => {
    expect(parseGuestBand("not sure")).toBeNull();
    expect(parseGuestBand("")).toBeNull();
    expect(parseGuestBand(null)).toBeNull();
  });
});

describe("guestLabel", () => {
  it("prefers the band as answered", () => {
    expect(guestLabel({ guestBand: "800–1,200", guestCount: 800 })).toBe("800–1,200 guests");
    expect(guestLabel({ guestBand: "under_50", guestCount: 49 })).toBe("under 50 guests");
    expect(guestLabel({ guestBand: "100-200 Guests" })).toBe("100-200 Guests");
  });
  it("falls back to the count, then nothing", () => {
    expect(guestLabel({ guestBand: null, guestCount: 250 })).toBe("250 guests");
    expect(guestLabel({ guestCount: null })).toBeNull();
  });
});
