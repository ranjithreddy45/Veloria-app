import { describe, expect, it } from "vitest";
import { marginOfQuote, quoteHasOtherLines, summarizeMargin, type MarginQuote } from "./sales-margin";
import type { PlanCatalogPackage } from "./vendor-payables-plan";

const catalog = new Map<string, PlanCatalogPackage>([
  ["decor", { id: "decor", vendorId: "v1", vendorPrice: 20_000, name: "Decor", category: "decor" }],
  ["uncosted", { id: "uncosted", vendorId: "v2", vendorPrice: null, name: "Hall", category: "hall" }],
]);

const quote = (over: Partial<MarginQuote> = {}): MarginQuote => ({
  taxable: 1_00_000,
  packageLines: [{ vendorPackageId: "decor", qty: 2, vendorUnitCost: 15_000 }],
  hasOtherLines: false,
  ...over,
});

describe("marginOfQuote", () => {
  it("takes the frozen cost on the line times its quantity", () => {
    expect(marginOfQuote(quote(), catalog)).toEqual({ revenue: 1_00_000, cost: 30_000, margin: 70_000 });
  });

  it("falls back to the catalogue price when the line froze no cost", () => {
    const r = marginOfQuote(quote({ packageLines: [{ vendorPackageId: "decor", qty: 1 }] }), catalog);
    expect(r).toEqual({ revenue: 1_00_000, cost: 20_000, margin: 80_000 });
  });

  it("does not treat an unknown cost as a 100% margin", () => {
    const lines = [{ vendorPackageId: "decor", qty: 1, vendorUnitCost: 15_000 }, { vendorPackageId: "uncosted", qty: 1 }];
    expect(marginOfQuote(quote({ packageLines: lines }), catalog)).toMatchObject({ cost: null, margin: null, why: "LINE_WITHOUT_COST" });
    expect(marginOfQuote(quote({ packageLines: [] }), catalog)).toMatchObject({ cost: null, why: "NO_PACKAGE_LINES" });
    expect(marginOfQuote(quote({ hasOtherLines: true }), catalog)).toMatchObject({ cost: null, why: "OTHER_LINES" });
    expect(marginOfQuote(null, catalog)).toMatchObject({ revenue: 0, cost: null, why: "NO_QUOTE" });
  });

  it("a frozen zero is a known cost of nothing, as in Vendor Payments", () => {
    // resolveVendorLines turns a frozen 0 into "no price": the line cannot be paid, so the margin is unknown.
    const r = marginOfQuote(quote({ packageLines: [{ vendorPackageId: "decor", qty: 1, vendorUnitCost: 0 }] }), catalog);
    expect(r.why).toBe("LINE_WITHOUT_COST");
  });
});

describe("quoteHasOtherLines", () => {
  it("is false for a quote made only of package lines", () => {
    expect(quoteHasOtherLines({ packageLines: [{}], hallRate: 0, foodPackageId: null, customLines: [], activityIds: [] })).toBe(false);
  });
  it("is true for hall hours, a food package, a custom line or an activity", () => {
    expect(quoteHasOtherLines({ hallRate: 25_000 })).toBe(true);
    expect(quoteHasOtherLines({ foodPackageId: "fp1" })).toBe(true);
    expect(quoteHasOtherLines({ customLines: [{ name: "Extra" }] })).toBe(true);
    expect(quoteHasOtherLines({ activityIds: ["a1"] })).toBe(true);
    expect(quoteHasOtherLines({ rooms: 2, roomCharge: 3000 })).toBe(true);
  });
});

describe("summarizeMargin", () => {
  it("sums the costed bookings only and gives the share of revenue", () => {
    const s = summarizeMargin([
      { revenue: 1_00_000, cost: 30_000, margin: 70_000 },
      { revenue: 50_000, cost: 40_000, margin: 10_000 },
      { revenue: 2_00_000, cost: null, margin: null, why: "LINE_WITHOUT_COST" },
    ]);
    expect(s).toEqual({ bookings: 3, costed: 2, revenue: 1_50_000, cost: 70_000, margin: 80_000, pct: 53 });
  });
  it("has no percentage when nothing is costed", () => {
    expect(summarizeMargin([{ revenue: 10, cost: null, margin: null, why: "NO_QUOTE" }])).toMatchObject({ bookings: 1, costed: 0, pct: null });
    expect(summarizeMargin([])).toMatchObject({ bookings: 0, costed: 0, pct: null });
  });
});
