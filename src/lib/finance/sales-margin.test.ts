import { describe, expect, it } from "vitest";
import { costLinesOfQuote, marginOfQuote, pickMonthKey, summarizeMargin, type MarginQuote } from "./sales-margin";
import type { PlanCatalogPackage } from "./vendor-payables-plan";
import type { QuotationInput } from "@/lib/sales/quotation-calc";

const packages = new Map<string, PlanCatalogPackage>([
  ["decor", { id: "decor", vendorId: "v1", vendorPrice: 20_000, name: "Decor", category: "decor" }],
  ["mic", { id: "mic", vendorId: "v2", vendorPrice: 0, name: "Hand mic", category: "hall" }],
  ["uncosted", { id: "uncosted", vendorId: "v2", vendorPrice: null, name: "Hall", category: "hall" }],
]);

const input = (over: Partial<QuotationInput> = {}): QuotationInput => ({
  guestCount: 100,
  packageLines: [{ vendorPackageId: "decor", name: "Decor", category: "decor", unitPrice: 25_000, qty: 2, vendorUnitCost: 15_000 }],
  ...over,
});
const quote = (over: Partial<MarginQuote> = {}): MarginQuote => ({ taxable: 1_00_000, input: input(), ...over });

describe("costLinesOfQuote", () => {
  it("takes the frozen cost on a package line times its quantity", () => {
    expect(costLinesOfQuote(input(), packages)).toEqual([{ key: "pkg:decor#0", label: "Decor × 2", amount: 50_000, cost: 30_000, source: "frozen" }]);
  });

  it("falls back to the catalogue vendor price when the line froze no cost", () => {
    const [l] = costLinesOfQuote(input({ packageLines: [{ vendorPackageId: "decor", name: "Decor", category: "decor", unitPrice: 25_000, qty: 1 }] }), packages);
    expect(l).toMatchObject({ cost: 20_000, source: "catalogue" });
  });

  it("a frozen or catalogue 0 is a known cost of nothing (an in-house item)", () => {
    const lines = costLinesOfQuote(
      input({
        packageLines: [
          { vendorPackageId: "mic", name: "Hand mic", category: "hall", unitPrice: 500, qty: 2 },
          { vendorPackageId: "decor", name: "Decor", category: "decor", unitPrice: 25_000, qty: 1, vendorUnitCost: 0 },
        ],
      }),
      packages,
    );
    expect(lines.map((l) => [l.cost, l.source])).toEqual([
      [0, "catalogue"],
      [0, "frozen"],
    ]);
  });

  it("a package with no vendor price has no cost", () => {
    const [l] = costLinesOfQuote(input({ packageLines: [{ vendorPackageId: "uncosted", name: "Hall", category: "hall", unitPrice: 30_000, qty: 1 }] }), packages);
    expect(l).toMatchObject({ key: "pkg:uncosted#0", cost: null, source: null });
  });

  it("Finance's recorded cost wins over the frozen and catalogue costs", () => {
    const [l] = costLinesOfQuote(input(), packages, new Map([["pkg:decor#0", 28_000]]));
    expect(l).toMatchObject({ cost: 28_000, source: "finance" });
  });

  it("lists every priced non-package line with no cost until Finance records one", () => {
    const i = input({
      packageLines: [],
      foodMode: "HALL_ONLY",
      hallRate: 6_000,
      hallHours: 5,
      decorId: "engagement",
      activityIds: ["balloon", "keychain"],
      cakeId: "basic",
      cakeKg: 2,
      photographyId: "other",
      photographyCustomAmount: 12_000,
      drinksPerPerson: 100,
      rooms: 2,
      roomCharge: 3_000,
      customLines: [
        { id: "x1", label: "Valet", amount: 0, unitPrice: 500, qty: 4 },
        { label: "Nothing", amount: 0 },
      ],
    });
    const lines = costLinesOfQuote(i, packages, new Map([["hall", 10_000]]));
    expect(lines.map((l) => [l.key, l.amount, l.cost])).toEqual([
      ["hall", 30_000, 10_000],
      ["decor", 25_000, null],
      ["activity", 5_000, null],
      ["cake", 3_000, null],
      ["photography", 12_000, null],
      ["drinks", 10_000, null],
      ["rooms", 6_000, null],
      ["custom:x1", 2_000, null],
    ]);
  });

  it("prices food per plate when the quote is with food", () => {
    const lines = costLinesOfQuote(input({ packageLines: [], foodPackageId: "veg_gold", foodPerPlateOverride: 650 }), packages);
    expect(lines).toEqual([{ key: "food", label: "Veg Gold package (₹650 × 100)", amount: 65_000, cost: null, source: null }]);
  });
});

describe("marginOfQuote", () => {
  it("is revenue less the cost of every line", () => {
    expect(marginOfQuote(quote(), packages)).toMatchObject({ revenue: 1_00_000, cost: 30_000, margin: 70_000 });
  });

  it("does not treat an unknown cost as a 100% margin", () => {
    const lines = [
      { vendorPackageId: "decor", name: "Decor", category: "decor", unitPrice: 25_000, qty: 1, vendorUnitCost: 15_000 },
      { vendorPackageId: "uncosted", name: "Hall", category: "hall", unitPrice: 30_000, qty: 1 },
    ];
    expect(marginOfQuote(quote({ input: input({ packageLines: lines }) }), packages)).toMatchObject({ cost: null, margin: null, why: "LINE_WITHOUT_COST" });
    expect(marginOfQuote(quote({ input: input({ packageLines: [] }) }), packages)).toMatchObject({ cost: null, why: "NO_LINES" });
    expect(marginOfQuote(null, packages)).toMatchObject({ revenue: 0, cost: null, why: "NO_QUOTE" });
  });

  it("becomes known once Finance records the missing line", () => {
    const i = input({ packageLines: [], foodMode: "HALL_ONLY", hallRate: 6_000, hallHours: 4 });
    expect(marginOfQuote(quote({ input: i, taxable: 24_000 }), packages).why).toBe("LINE_WITHOUT_COST");
    expect(marginOfQuote(quote({ input: i, taxable: 24_000, recorded: new Map([["hall", 9_000]]) }), packages)).toMatchObject({ cost: 9_000, margin: 15_000 });
  });
});

describe("summarizeMargin", () => {
  it("sums the costed bookings only and gives the share of revenue", () => {
    const s = summarizeMargin([
      { revenue: 1_00_000, cost: 30_000, margin: 70_000 },
      { revenue: 50_000, cost: 40_000, margin: 10_000 },
      { revenue: 2_00_000, cost: null, margin: null },
    ]);
    expect(s).toEqual({ bookings: 3, costed: 2, revenue: 1_50_000, cost: 70_000, margin: 80_000, pct: 53 });
  });
  it("has no percentage when nothing is costed", () => {
    expect(summarizeMargin([{ revenue: 10, cost: null, margin: null }])).toMatchObject({ bookings: 1, costed: 0, pct: null });
    expect(summarizeMargin([])).toMatchObject({ bookings: 0, costed: 0, pct: null });
  });
});

describe("pickMonthKey", () => {
  it("takes a well-formed month and otherwise this month", () => {
    expect(pickMonthKey("2026-11", "2026-12-28")).toBe("2026-11");
    expect(pickMonthKey("2026-13", "2026-12-28")).toBe("2026-12");
    expect(pickMonthKey(undefined, "2026-12-28")).toBe("2026-12");
  });
});
