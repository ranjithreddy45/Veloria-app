import { describe, it, expect } from "vitest";
import { computeQuotation, type QuotationInput, type PackageLine } from "./quotation-calc";
import {
  applyVendorCosts,
  bookedFieldChanges,
  buildChangeSummary,
  dayKey,
  joinWords,
  keepFrozenLineTerms,
  keptPriceFloorErrors,
  legacyReplacedQuoteNumbers,
  packageLineKeys,
  quotedValue,
  stripVendorCosts,
} from "./quote-revision";

const buffet = (over: Partial<PackageLine> = {}): PackageLine => ({
  vendorPackageId: "pkg-veg",
  name: "Veg buffet",
  category: "Catering",
  unitPrice: 1200,
  revisedUnitPrice: 1200,
  qty: 300,
  ...over,
});

function side(input: QuotationInput, meta = {}) {
  return { input, result: computeQuotation(input), meta };
}

describe("buildChangeSummary", () => {
  it("reads like the owner's example: guests, per-unit price and the total", () => {
    const before = side({ guestCount: 300, packageLines: [buffet()] });
    const after = side({ guestCount: 350, packageLines: [buffet({ revisedUnitPrice: 1150, qty: 350 })] });
    const s = buildChangeSummary(before, after);
    expect(s).toContain("Guests 300→350");
    expect(s).toContain("Veg buffet ₹1,200→₹1,150/unit");
    expect(s).toContain("Veg buffet qty 300→350");
    // 300 × 1200 = 3,60,000 + 5% = 3,78,000 ; 350 × 1150 = 4,02,500 + 5% = 4,22,625
    expect(s.endsWith("total ₹3,78,000→₹4,22,625")).toBe(true);
  });

  it("names per-plate food changes", () => {
    const before = side({ guestCount: 100, foodPackageId: "veg_gold" });
    const after = side({ guestCount: 100, foodPackageId: "veg_gold", foodPerPlateOverride: 650 });
    expect(buildChangeSummary(before, after)).toContain("Veg Gold package ₹699→₹650/plate");
  });

  it("lists added and removed lines, discount and notes", () => {
    const before = side({ guestCount: 100, decorId: "bday_single", packageLines: [buffet({ qty: 100 })] }, { notes: "a" });
    const after = side({ guestCount: 100, cakeId: "basic", cakeKg: 2, discountPct: 5 }, { notes: "b" });
    const s = buildChangeSummary(before, after);
    expect(s).toContain("Removed Veg buffet");
    expect(s).toContain("Removed Decor Plan");
    expect(s).toMatch(/Added Cake Plan/);
    expect(s).toContain("Discount 0%→5%");
    expect(s).toContain("Notes updated");
  });

  it("returns empty when nothing changed (the action refuses a no-op edit)", () => {
    const input: QuotationInput = { guestCount: 120, packageLines: [buffet({ qty: 120 })] };
    expect(buildChangeSummary(side(input, { notes: "x" }), side({ ...input }, { notes: "x" }))).toBe("");
  });

  it("ignores frozen vendor cost — it is internal and never a customer change", () => {
    const a: QuotationInput = { guestCount: 120, packageLines: [buffet({ qty: 120 })] };
    const b: QuotationInput = { guestCount: 120, packageLines: [buffet({ qty: 120, vendorId: "v1", vendorUnitCost: 900 })] };
    expect(buildChangeSummary(side(a), side(b))).toBe("");
  });

  it("mentions a GST rate change", () => {
    const s = buildChangeSummary(
      side({ guestCount: 10, decorId: "engagement", taxRate: 0.05 }),
      side({ guestCount: 10, decorId: "engagement", taxRate: 0.18 })
    );
    expect(s).toContain("GST 5%→18%");
  });
});

describe("bookedFieldChanges", () => {
  const placed = { eventDate: new Date("2027-01-10T00:00:00.000Z"), venueId: "v1", timeSlot: "Evening" };
  it("same India day typed back by the editor is not a change", () => {
    expect(bookedFieldChanges(placed, { eventDate: "2027-01-10", venueId: "v1", timeSlot: "Evening" })).toEqual([]);
  });
  it("flags date, hall and slot moves", () => {
    expect(bookedFieldChanges(placed, { eventDate: "2027-01-11", venueId: "v2", timeSlot: "Morning" })).toEqual([
      "event date",
      "hall",
      "time slot",
    ]);
    expect(joinWords(["event date", "hall", "time slot"])).toBe("event date, hall and time slot");
    expect(joinWords(["hall"])).toBe("hall");
  });
  it("dayKey reads stored UTC-midnight dates and typed dates alike", () => {
    expect(dayKey(new Date("2027-01-10T00:00:00.000Z"))).toBe("2027-01-10");
    expect(dayKey("2027-01-10T00:00:00.000Z")).toBe("2027-01-10");
    expect(dayKey(null)).toBe("");
  });
});

describe("vendor cost freeze / strip", () => {
  it("freezes from the catalogue and discards whatever the client sent", () => {
    const forged = buffet({ vendorId: "evil", vendorUnitCost: 1 });
    const [line] = applyVendorCosts([forged], new Map([["pkg-veg", { vendorId: "v-cater", vendorPrice: 850.456 }]]));
    expect(line.vendorId).toBe("v-cater");
    expect(line.vendorUnitCost).toBe(850.46);
  });
  it("keeps the vendor but no cost when the catalogue has no vendor price", () => {
    const [line] = applyVendorCosts([buffet()], new Map([["pkg-veg", { vendorId: "v-cater", vendorPrice: null }]]));
    expect(line.vendorId).toBe("v-cater");
    expect(line).not.toHaveProperty("vendorUnitCost");
  });
  it("strips both fields and leaves everything else", () => {
    const input: QuotationInput = { guestCount: 5, packageLines: [buffet({ vendorId: "v", vendorUnitCost: 10 })] };
    const out = stripVendorCosts(input);
    expect(out.packageLines?.[0]).not.toHaveProperty("vendorId");
    expect(out.packageLines?.[0]).not.toHaveProperty("vendorUnitCost");
    expect(out.packageLines?.[0].revisedUnitPrice).toBe(1200);
    expect(input.packageLines?.[0].vendorUnitCost).toBe(10); // not mutated
    expect(stripVendorCosts(null)).toBeNull();
  });
});

describe("quotedValue", () => {
  const q = (id: string, status: string, grandTotal: number, extra: Record<string, unknown> = {}) => ({
    id,
    quoteNumber: `VG-Q-${id}`,
    status,
    grandTotal,
    ...extra,
  });

  it("₹10k + ₹10k for one event counts once when the old copy is superseded", () => {
    const rows = [q("00001", "SENT", 10000, { supersededById: "x" }), q("00002", "APPROVED", 10000)];
    expect(quotedValue(rows)).toEqual({ total: 10000, count: 1 });
  });

  it("legacy copies (before supersede tracking) are found from the version note", () => {
    const legacy = legacyReplacedQuoteNumbers(["VG-Q-00002 from VG-Q-00001", "VG-Q-00009 created", null]);
    expect([...legacy]).toEqual(["VG-Q-00001"]);
    const rows = [q("00001", "SENT", 10000), q("00002", "SENT", 10000)];
    expect(quotedValue(rows, legacy).total).toBe(10000);
  });

  it("a legacy OLD copy that was booked after the new one was made stays counted (the newer copy drops out)", () => {
    const notes = ["VG-Q-00002 from VG-Q-00001"];
    const status = new Map([
      ["VG-Q-00001", "CONVERTED"],
      ["VG-Q-00002", "SENT"],
    ]);
    const legacy = legacyReplacedQuoteNumbers(notes, status);
    expect([...legacy]).toEqual(["VG-Q-00002"]);
    const rows = [q("00001", "CONVERTED", 12000), q("00002", "SENT", 10000)];
    expect(quotedValue(rows, legacy)).toEqual({ total: 12000, count: 1 });
  });

  it("leaves out drafts, pending and rejected quotes; counts booked ones", () => {
    const rows = [
      q("1", "DRAFT", 5000),
      q("2", "PENDING_APPROVAL", 6000),
      q("3", "REJECTED", 7000),
      q("4", "CONVERTED", 8000),
      q("5", "SENT", 1000.5),
    ];
    expect(quotedValue(rows)).toEqual({ total: 9000.5, count: 2 });
  });

  it("a tier set counts one option: the booked one, else the lowest", () => {
    const g = { quoteGroupId: "qg1" };
    expect(quotedValue([q("1", "SENT", 50000, g), q("2", "SENT", 70000, g), q("3", "SENT", 90000, g)]).total).toBe(50000);
    expect(quotedValue([q("1", "SENT", 50000, g), q("2", "CONVERTED", 70000, g)]).total).toBe(70000);
  });

  it("two independent live quotes on one lead count once: the newest", () => {
    const rows = [
      q("1", "APPROVED", 10000, { leadId: "L1", createdAt: "2026-12-01T00:00:00Z" }),
      q("2", "SENT", 12000, { leadId: "L1", createdAt: "2026-12-05T00:00:00Z" }),
      q("3", "SENT", 5000, { leadId: "L2", createdAt: "2026-12-02T00:00:00Z" }),
      q("4", "SENT", 7000, { leadId: null }),
    ];
    expect(quotedValue(rows)).toEqual({ total: 24000, count: 3 });
  });

  it("on one lead the booked quote wins over a newer unbooked one", () => {
    const rows = [
      q("1", "CONVERTED", 10000, { leadId: "L1", createdAt: "2026-12-01T00:00:00Z" }),
      q("2", "SENT", 15000, { leadId: "L1", createdAt: "2026-12-09T00:00:00Z" }),
    ];
    expect(quotedValue(rows)).toEqual({ total: 10000, count: 1 });
  });

  it("a quote raised for a separate event counts on its own", () => {
    const rows = [
      q("1", "SENT", 10000, { leadId: "L1", createdAt: "2026-12-01T00:00:00Z" }),
      q("2", "SENT", 30000, { leadId: "L1", createdAt: "2026-12-05T00:00:00Z" }),
    ];
    expect(quotedValue(rows, new Set(), new Set(["2"]))).toEqual({ total: 40000, count: 2 });
  });

  it("a separate event's new version and tier options stay separate", () => {
    const wedding = q("1", "SENT", 100000, { leadId: "L1", createdAt: "2026-12-01T00:00:00Z" });
    const engagementOld = q("2", "SENT", 30000, { leadId: "L1", supersededById: "3", createdAt: "2026-12-02T00:00:00Z" });
    const engagementNew = q("3", "APPROVED", 32000, { leadId: "L1", createdAt: "2026-12-03T00:00:00Z" });
    expect(quotedValue([wedding, engagementOld, engagementNew], new Set(), new Set(["2"]))).toEqual({ total: 132000, count: 2 });
    const g = { leadId: "L1", quoteGroupId: "qg" };
    const tiers = [q("4", "SENT", 30000, g), q("5", "SENT", 40000, { ...g, tierLabel: "GOLD" })];
    expect(quotedValue([wedding, ...tiers], new Set(), new Set(["4"]))).toEqual({ total: 130000, count: 2 });
  });

  it("two booked quotes on one lead both count; an unbooked duplicate beside them doesn't", () => {
    const rows = [
      q("1", "CONVERTED", 10000, { leadId: "L1", createdAt: "2026-12-01T00:00:00Z" }),
      q("2", "CONVERTED", 20000, { leadId: "L1", createdAt: "2026-12-02T00:00:00Z" }),
      q("3", "SENT", 50000, { leadId: "L1", createdAt: "2026-12-09T00:00:00Z" }),
    ];
    expect(quotedValue(rows)).toEqual({ total: 30000, count: 2 });
  });

  it("a replaced quote still counts while its new version waits for approval (with its version note)", () => {
    const legacy = legacyReplacedQuoteNumbers(["VG-Q-2 from VG-Q-1"]);
    const rows = [q("1", "SENT", 10000, { supersededById: "2", leadId: "L1" }), q("2", "PENDING_APPROVAL", 11000, { leadId: "L1" })];
    expect(quotedValue(rows, legacy)).toEqual({ total: 10000, count: 1 });
  });

  it("a replaced quote still counts while its new version waits for approval", () => {
    const rows = [q("1", "SENT", 10000, { supersededById: "2", leadId: "L1" }), q("2", "PENDING_APPROVAL", 11000, { leadId: "L1" })];
    expect(quotedValue(rows)).toEqual({ total: 10000, count: 1 });
    const approved = [q("1", "SENT", 10000, { supersededById: "2", leadId: "L1" }), q("2", "APPROVED", 11000, { leadId: "L1" })];
    expect(quotedValue(approved)).toEqual({ total: 11000, count: 1 });
  });
});

describe("packageLineKeys", () => {
  it("matches the vendor-payables keying (id, else package#index, repeated id falls back)", () => {
    expect(
      packageLineKeys([
        { id: "a", vendorPackageId: "p1" },
        { vendorPackageId: "p2" },
        { id: "a", vendorPackageId: "p3" },
        { name: "not a package line" },
      ])
    ).toEqual(["a", "p2#1", "p3#2", ""]);
  });
});

describe("keepFrozenLineTerms", () => {
  // What the server builds for an edit: catalogue price today + catalogue vendor terms today.
  const freshLine = (over: Partial<PackageLine> = {}): PackageLine => ({
    vendorPackageId: "pkg-veg",
    name: "Veg buffet",
    category: "Catering",
    unitPrice: 1300, // catalogue moved since approval
    qty: 300,
    vendorId: "vendor-new",
    vendorUnitCost: 950,
    ...over,
  });
  const storedLine = (over: Record<string, unknown> = {}) => ({
    vendorPackageId: "pkg-veg",
    name: "Veg buffet",
    category: "Catering",
    unitPrice: 1200,
    qty: 300,
    vendorId: "vendor-old",
    vendorUnitCost: 900,
    ...over,
  });

  it("keeps the frozen vendor, cost and customer price on an unchanged line", () => {
    const r = keepFrozenLineTerms([freshLine({ qty: 350 })], [storedLine()]);
    expect(r.lines[0]).toMatchObject({ vendorId: "vendor-old", vendorUnitCost: 900, unitPrice: 1200, qty: 350 });
    expect(r.keptVendorIndexes).toEqual([0]);
    expect(r.keptPriceIndexes).toEqual([0]);
    expect(r.belowCatalogIndexes).toEqual([0]); // 1200 < today's 1300
  });

  it("keeps a frozen 0 vendor cost", () => {
    const r = keepFrozenLineTerms([freshLine()], [storedLine({ vendorUnitCost: 0 })]);
    expect(r.lines[0]).toMatchObject({ vendorId: "vendor-old", vendorUnitCost: 0 });
  });

  it("keeps a frozen vendor with no cost as 'no cost' (not today's catalogue cost)", () => {
    const r = keepFrozenLineTerms([freshLine()], [storedLine({ vendorUnitCost: undefined })]);
    expect(r.lines[0].vendorId).toBe("vendor-old");
    expect(r.lines[0]).not.toHaveProperty("vendorUnitCost");
  });

  it("uses catalogue values for a legacy line that was never frozen (price still kept)", () => {
    const r = keepFrozenLineTerms([freshLine()], [storedLine({ vendorId: undefined, vendorUnitCost: undefined })]);
    expect(r.lines[0]).toMatchObject({ vendorId: "vendor-new", vendorUnitCost: 950, unitPrice: 1200 });
    expect(r.keptVendorIndexes).toEqual([]);
  });

  it("uses catalogue values for a switched package and for a new line", () => {
    const switched = keepFrozenLineTerms([freshLine({ vendorPackageId: "pkg-nonveg" })], [storedLine({ id: "L1" })]);
    // no id on either → key is package#index, which differs; with ids, same id + other package
    expect(switched.lines[0]).toMatchObject({ vendorId: "vendor-new", vendorUnitCost: 950, unitPrice: 1300 });
    const sameId = keepFrozenLineTerms([freshLine({ id: "L1", vendorPackageId: "pkg-nonveg" })], [storedLine({ id: "L1" })]);
    expect(sameId.lines[0]).toMatchObject({ vendorId: "vendor-new", vendorUnitCost: 950, unitPrice: 1300 });
    const added = keepFrozenLineTerms([freshLine({ id: "L1" }), freshLine({ id: "L2" })], [storedLine({ id: "L1" })]);
    expect(added.lines[1]).toMatchObject({ vendorId: "vendor-new", vendorUnitCost: 950, unitPrice: 1300 });
    expect(added.lines[0]).toMatchObject({ vendorId: "vendor-old", vendorUnitCost: 900, unitPrice: 1200 });
  });

  it("matches by line id even when lines are reordered", () => {
    const r = keepFrozenLineTerms(
      [freshLine({ id: "B", vendorPackageId: "pkg-b" }), freshLine({ id: "A" })],
      [storedLine({ id: "A" }), storedLine({ id: "B", vendorPackageId: "pkg-b", vendorId: "vendor-b", vendorUnitCost: 50 })]
    );
    expect(r.lines[0]).toMatchObject({ vendorId: "vendor-b", vendorUnitCost: 50 });
    expect(r.lines[1]).toMatchObject({ vendorId: "vendor-old", vendorUnitCost: 900 });
  });

  it("pairs a legacy id-less stored line with the edit's line at the same index (editor gave it a new id)", () => {
    const r = keepFrozenLineTerms([freshLine({ id: "rnd-1" }), freshLine({ id: "rnd-2", vendorPackageId: "pkg-dj" })], [storedLine()]);
    expect(r.lines[0]).toMatchObject({ id: "pkg-veg#0", vendorId: "vendor-old", vendorUnitCost: 900, unitPrice: 1200 });
    expect(packageLineKeys(r.lines)[0]).toBe("pkg-veg#0"); // the vendor bill's key is unchanged
    expect(r.lines[1]).toMatchObject({ id: "rnd-2", vendorId: "vendor-new" });
    // A stored line that HAD an id is matched by id only.
    const withId = keepFrozenLineTerms([freshLine({ id: "rnd-1" })], [storedLine({ id: "L1" })]);
    expect(withId.lines[0]).toMatchObject({ id: "rnd-1", vendorId: "vendor-new", unitPrice: 1300 });
  });

  it("a revised price wins: the stored unitPrice is not kept", () => {
    const r = keepFrozenLineTerms([freshLine({ revisedUnitPrice: 1250 })], [storedLine()]);
    expect(r.lines[0]).toMatchObject({ unitPrice: 1300, revisedUnitPrice: 1250, vendorUnitCost: 900 });
    expect(r.keptPriceIndexes).toEqual([]);
  });

  it("does not flag a kept price at or above today's catalogue", () => {
    const r = keepFrozenLineTerms([freshLine({ unitPrice: 1100 })], [storedLine()]);
    expect(r.lines[0].unitPrice).toBe(1200);
    expect(r.belowCatalogIndexes).toEqual([]);
  });

  it("tolerates a missing or malformed stored list", () => {
    expect(keepFrozenLineTerms([freshLine()], undefined).lines[0]).toMatchObject({ vendorId: "vendor-new", unitPrice: 1300 });
    expect(keepFrozenLineTerms([freshLine()], [null, 5]).lines[0]).toMatchObject({ vendorId: "vendor-new" });
  });

  it("vendor cost still scales with quantity (unit cost frozen, qty from the edit)", () => {
    const r = keepFrozenLineTerms([freshLine({ qty: 400 })], [storedLine()]);
    expect((r.lines[0].vendorUnitCost ?? 0) * r.lines[0].qty).toBe(360000);
  });
});

describe("keptPriceFloorErrors", () => {
  const line = (over: Partial<PackageLine> = {}): PackageLine => ({
    vendorPackageId: "pkg-veg",
    name: "Veg buffet",
    category: "Catering",
    unitPrice: 1000,
    qty: 100,
    ...over,
  });
  const caps = new Map([["pkg-veg", { maxDiscountType: "PERCENT", maxDiscountValue: 10 }]]);

  it("passes a discount within the cap of the kept price", () => {
    expect(keptPriceFloorErrors([line({ discountType: "PERCENT", discountValue: 10 })], [0], caps)).toEqual([]);
    expect(keptPriceFloorErrors([line({ discountType: "AMOUNT", discountValue: 10000 })], [0], caps)).toEqual([]);
  });

  it("refuses a discount beyond the cap of the kept price", () => {
    const errs = keptPriceFloorErrors([line({ discountType: "AMOUNT", discountValue: 12000 })], [0], caps);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatch(/Veg buffet.*10%/);
  });

  it("refuses any discount when the package has no cap, allows none at all", () => {
    expect(keptPriceFloorErrors([line({ discountType: "PERCENT", discountValue: 5 })], [0], new Map())).toHaveLength(1);
    expect(keptPriceFloorErrors([line()], [0], new Map())).toEqual([]);
  });

  it("only checks the indexes it is given", () => {
    expect(keptPriceFloorErrors([line({ discountType: "PERCENT", discountValue: 50 })], [], caps)).toEqual([]);
  });
});
