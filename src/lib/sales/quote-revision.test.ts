import { describe, it, expect } from "vitest";
import { computeQuotation, type QuotationInput, type PackageLine } from "./quotation-calc";
import {
  applyVendorCosts,
  bookedFieldChanges,
  buildChangeSummary,
  dayKey,
  joinWords,
  legacyReplacedQuoteNumbers,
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
});
