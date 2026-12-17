import { describe, expect, it } from "vitest";
import {
  CUSTOM_VENUE_GST_OPTIONS,
  CUSTOM_VENUE_MAX_LENGTH,
  cleanCustomVenueName,
  isOutsideVenue,
  nextVenueFields,
  quoteHallLabel,
  validCustomVenueTaxRate,
} from "./custom-venue";

describe("cleanCustomVenueName", () => {
  it("trims and collapses whitespace", () => {
    expect(cleanCustomVenueName("  Taj   West End\n Hall ")).toBe("Taj West End Hall");
  });
  it("empty or non-string is no custom venue", () => {
    expect(cleanCustomVenueName("   ")).toBeNull();
    expect(cleanCustomVenueName(null)).toBeNull();
    expect(cleanCustomVenueName(42)).toBeNull();
  });
  it("drops control characters and caps the length", () => {
    expect(cleanCustomVenueName("A\u0000B\u0007C")).toBe("A B C");
    expect(cleanCustomVenueName("x".repeat(500))).toHaveLength(CUSTOM_VENUE_MAX_LENGTH);
  });
});

describe("validCustomVenueTaxRate", () => {
  it("accepts only the GST presets", () => {
    expect(CUSTOM_VENUE_GST_OPTIONS.map((o) => o.rate)).toEqual([0.18, 0.12, 0.05, 0]);
    expect(validCustomVenueTaxRate(0.18)).toBe(0.18);
    expect(validCustomVenueTaxRate("0.05")).toBe(0.05);
    expect(validCustomVenueTaxRate(0)).toBe(0);
  });
  it("rejects anything else", () => {
    expect(validCustomVenueTaxRate(0.01)).toBeNull();
    expect(validCustomVenueTaxRate(18)).toBeNull();
    expect(validCustomVenueTaxRate(-0.18)).toBeNull();
    expect(validCustomVenueTaxRate(undefined)).toBeNull();
    expect(validCustomVenueTaxRate("")).toBeNull();
    expect(validCustomVenueTaxRate(NaN)).toBeNull();
  });
});

describe("nextVenueFields", () => {
  it("our hall wins and clears the typed name", () => {
    expect(nextVenueFields({ venueId: "v1", customVenueName: "Taj" })).toEqual({ venueId: "v1", customVenueName: null });
    expect(nextVenueFields({ venueId: "v1" }, { venueId: null, customVenueName: "Taj" })).toEqual({
      venueId: "v1",
      customVenueName: null,
    });
  });
  it("a typed name with no hall is kept (cleaned)", () => {
    expect(nextVenueFields({ venueId: null, customVenueName: "  Taj  " })).toEqual({ venueId: null, customVenueName: "Taj" });
  });
  it("undefined keeps what is stored; null clears", () => {
    const stored = { venueId: null, customVenueName: "Taj" };
    expect(nextVenueFields({}, stored)).toEqual(stored);
    expect(nextVenueFields({ customVenueName: null }, stored)).toEqual({ venueId: null, customVenueName: null });
    expect(nextVenueFields({}, { venueId: "v2", customVenueName: null })).toEqual({ venueId: "v2", customVenueName: null });
  });
  it("clearing the hall without a name leaves no venue", () => {
    expect(nextVenueFields({ venueId: null }, { venueId: "v2", customVenueName: null })).toEqual({
      venueId: null,
      customVenueName: null,
    });
  });
});

describe("quoteHallLabel / isOutsideVenue", () => {
  it("prefers our hall, then the typed name", () => {
    expect(quoteHallLabel({ venue: { name: "Pearl Hall" }, customVenueName: "Taj" })).toBe("Pearl Hall");
    expect(quoteHallLabel({ venue: null, customVenueName: "Taj" })).toBe("Taj");
    expect(quoteHallLabel({ venue: null, customVenueName: null })).toBeNull();
  });
  it("outside venue = typed name and no hall", () => {
    expect(isOutsideVenue({ venueId: null, customVenueName: "Taj" })).toBe(true);
    expect(isOutsideVenue({ venueId: "v1", customVenueName: "Taj" })).toBe(false);
    expect(isOutsideVenue({ venueId: null, customVenueName: " " })).toBe(false);
  });
});

import { outsideVenueTax, withTaxRate } from "./custom-venue";

describe("outsideVenueTax / withTaxRate", () => {
  it("only an allowed rate survives, never a slab", () => {
    expect(outsideVenueTax(0.18)).toEqual({ taxRate: 0.18, taxSlabId: null });
    expect(outsideVenueTax(0.07)).toEqual({ taxRate: null, taxSlabId: null });
  });
  it("replaces or drops the browser's taxRate", () => {
    expect(withTaxRate({ guestCount: 10, taxRate: 0 }, 0.18)).toEqual({ guestCount: 10, taxRate: 0.18 });
    expect(withTaxRate({ guestCount: 10, taxRate: 0 }, null)).toEqual({ guestCount: 10 });
  });
});
