import { describe, it, expect } from "vitest";
import {
  resolveVendorLines,
  planVendorBillSync,
  lineKeyFor,
  expenseCodeForCategory,
  checkPaymentDetails,
  parseRupees,
  monthRange,
  type PlanCatalogPackage,
  type PlanExistingBill,
} from "./vendor-payables-plan";

const catalog = new Map<string, PlanCatalogPackage>([
  ["pkg-decor", { id: "pkg-decor", vendorId: "v-decor", vendorPrice: 40000, name: "Floral stage", category: "decor" }],
  ["pkg-food", { id: "pkg-food", vendorId: "v-food", vendorPrice: 450, name: "Veg Gold", category: "catering" }],
  ["pkg-noprice", { id: "pkg-noprice", vendorId: "v-dj", vendorPrice: null, name: "DJ night", category: "entertainment" }],
]);

const bill = (over: Partial<PlanExistingBill>): PlanExistingBill => ({
  id: "b1",
  billNumber: "VB-2612-1001",
  packageLineKey: "line-1",
  status: "DRAFT",
  vendorId: "v-food",
  amount: 45000,
  settled: 0,
  accrued: false,
  ...over,
});

describe("resolveVendorLines", () => {
  it("uses the cost frozen on the line, qty × unit at 2dp", () => {
    const [l] = resolveVendorLines(
      [{ id: "line-1", vendorPackageId: "pkg-food", name: "Veg Gold", category: "catering", qty: 101, vendorId: "v-food", vendorUnitCost: 449.995 }],
      catalog,
    );
    expect(l).toMatchObject({ key: "line-1", vendorId: "v-food", unitCost: 450, qty: 101, amount: 45450, usedFallback: false });
    expect(l.skipReason).toBeUndefined();
  });

  it("falls back to the catalogue vendor + vendor price and records that", () => {
    const [l] = resolveVendorLines([{ vendorPackageId: "pkg-decor", qty: 1 }], catalog);
    expect(l).toMatchObject({ key: "pkg-decor#0", vendorId: "v-decor", unitCost: 40000, amount: 40000, usedFallback: true });
  });

  it("frozen price wins over a later catalogue change", () => {
    const [l] = resolveVendorLines([{ id: "x", vendorPackageId: "pkg-decor", qty: 2, vendorId: "v-decor", vendorUnitCost: 35000 }], catalog);
    expect(l.amount).toBe(70000);
    expect(l.usedFallback).toBe(false);
  });

  it("a cost frozen as 0 stays 0 (skipped) — a later catalogue price is not picked up", () => {
    const [l] = resolveVendorLines([{ id: "z", vendorPackageId: "pkg-decor", qty: 1, vendorId: "v-decor", vendorUnitCost: 0 }], catalog);
    expect(l.unitCost).toBeNull();
    expect(l.usedFallback).toBe(false);
    expect(l.skipReason).toMatch(/no vendor price/);
  });

  it("skips lines with no vendor price, no vendor, or zero qty; ignores non-package lines", () => {
    const lines = resolveVendorLines(
      [
        { vendorPackageId: "pkg-noprice", qty: 1 },
        { vendorPackageId: "pkg-gone", qty: 1, name: "Old package" },
        { vendorPackageId: "pkg-food", qty: 0 },
        { name: "no package id", qty: 3 },
      ],
      catalog,
    );
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => !!l.skipReason)).toBe(true);
    expect(lines[0].skipReason).toMatch(/no vendor price/);
    expect(lines[1].skipReason).toMatch(/no vendor/);
    expect(lines[2].skipReason).toMatch(/zero/);
  });

  it("two lines sharing an id never share a key", () => {
    const lines = resolveVendorLines(
      [
        { id: "dup", vendorPackageId: "pkg-food", qty: 1 },
        { id: "dup", vendorPackageId: "pkg-food", qty: 2 },
      ],
      catalog,
    );
    expect(new Set(lines.map((l) => l.key)).size).toBe(2);
  });

  it("line key = id, else vendorPackageId#index", () => {
    expect(lineKeyFor({ id: " abc ", vendorPackageId: "p" }, 3)).toBe("abc");
    expect(lineKeyFor({ vendorPackageId: "p" }, 3)).toBe("p#3");
  });
});

describe("planVendorBillSync", () => {
  const line = (qty: number, extra: object = {}) =>
    resolveVendorLines([{ id: "line-1", vendorPackageId: "pkg-food", qty, vendorId: "v-food", vendorUnitCost: 450, ...extra }], catalog);

  it("creates a bill for a new line", () => {
    expect(planVendorBillSync(line(100), []).map((o) => o.kind)).toEqual(["create"]);
  });

  it("is idempotent: same amount → update with no money change", () => {
    const [op] = planVendorBillSync(line(100), [bill({})]);
    expect(op).toMatchObject({ kind: "update", moneyChanged: false, accrualDelta: 0 });
  });

  it("revision on a draft updates the amount without any GL delta", () => {
    const [op] = planVendorBillSync(line(120), [bill({})]);
    expect(op).toMatchObject({ kind: "update", moneyChanged: true, accrualDelta: 0, amountBefore: 45000 });
  });

  it("revision on an accrued bill carries the GL delta (up and down)", () => {
    expect(planVendorBillSync(line(120), [bill({ status: "APPROVED", accrued: true })])[0]).toMatchObject({ kind: "update", accrualDelta: 9000 });
    expect(planVendorBillSync(line(80), [bill({ status: "APPROVED", accrued: true })])[0]).toMatchObject({ kind: "update", accrualDelta: -9000 });
  });

  it("never cuts a bill below what's been paid — holds it", () => {
    const [op] = planVendorBillSync(line(50), [bill({ status: "APPROVED", accrued: true, settled: 30000 })]);
    expect(op.kind).toBe("hold");
    if (op.kind === "hold") expect(op.reason).toMatch(/already been paid/);
  });

  it("a reduction that stays above the paid amount is allowed", () => {
    const [op] = planVendorBillSync(line(80), [bill({ status: "APPROVED", accrued: true, settled: 20000 })]);
    expect(op).toMatchObject({ kind: "update", accrualDelta: -9000 });
  });

  it("vendor swapped after a payment → hold, no new bill", () => {
    const ops = planVendorBillSync(line(100, { vendorId: "v-other" }), [bill({ status: "APPROVED", accrued: true, settled: 1000 })]);
    expect(ops.map((o) => o.kind)).toEqual(["hold"]);
  });

  it("removed line: cancel if nothing paid (reversing the accrual), keep if paid", () => {
    const cancel = planVendorBillSync([], [bill({ status: "APPROVED", accrued: true })]);
    expect(cancel[0]).toMatchObject({ kind: "cancel", accrualDelta: -45000 });
    const draftCancel = planVendorBillSync([], [bill({})]);
    expect(draftCancel[0]).toMatchObject({ kind: "cancel", accrualDelta: 0 });
    const keep = planVendorBillSync([], [bill({ settled: 5000 })]);
    expect(keep[0].kind).toBe("hold");
  });

  it("cancelled bills are ignored, so the line gets a fresh bill", () => {
    expect(planVendorBillSync(line(100), [bill({ status: "CANCELLED" })]).map((o) => o.kind)).toEqual(["create"]);
  });

  it("a line that loses its price keeps the old bill untouched", () => {
    const lines = resolveVendorLines([{ id: "line-1", vendorPackageId: "pkg-noprice", qty: 1 }], catalog);
    expect(planVendorBillSync(lines, [bill({})]).map((o) => o.kind)).toEqual(["skip", "hold"]);
  });
});

describe("expenseCodeForCategory", () => {
  it("maps vendor categories to the event-cost accounts", () => {
    expect(expenseCodeForCategory("catering")).toBe("5010");
    expect(expenseCodeForCategory("decor")).toBe("5020");
    expect(expenseCodeForCategory("av_lighting")).toBe("5040");
    expect(expenseCodeForCategory("photography")).toBe("5040");
    expect(expenseCodeForCategory("")).toBe("5230");
  });
});

describe("checkPaymentDetails", () => {
  const now = new Date("2026-12-10T06:00:00Z"); // 11:30 IST

  it("accepts a NEFT payment with a UTR, stored as UTC midnight of the India day", () => {
    const r = checkPaymentDetails({ paidOn: "2026-12-09", paymentMode: "neft", transactionRef: " UTR123 " }, now);
    expect(r).toEqual({ ok: true, paidOn: new Date("2026-12-09T00:00:00.000Z"), paidOnKey: "2026-12-09", paymentMode: "NEFT", transactionRef: "UTR123" });
  });

  it("requires a reference unless it was cash", () => {
    expect(checkPaymentDetails({ paidOn: "2026-12-09", paymentMode: "UPI" }, now).ok).toBe(false);
    expect(checkPaymentDetails({ paidOn: "2026-12-09", paymentMode: "CASH" }, now)).toMatchObject({ ok: true, transactionRef: null });
  });

  it("rejects future dates (India time), bad dates and unknown modes", () => {
    expect(checkPaymentDetails({ paidOn: "2026-12-11", paymentMode: "CASH" }, now).ok).toBe(false);
    // 23:00 IST on 10 Dec is still 10 Dec in India even though UTC says 10 Dec 17:30.
    expect(checkPaymentDetails({ paidOn: "2026-12-10", paymentMode: "CASH" }, new Date("2026-12-10T17:30:00Z")).ok).toBe(true);
    expect(checkPaymentDetails({ paidOn: "2026-02-30", paymentMode: "CASH" }, now).ok).toBe(false);
    expect(checkPaymentDetails({ paidOn: "2026-12-09", paymentMode: "BITCOIN", transactionRef: "x" }, now).ok).toBe(false);
  });
});

describe("parseRupees / monthRange", () => {
  it("parses rupee amounts with at most 2 decimals", () => {
    expect(parseRupees("30,000")).toBe(30000);
    expect(parseRupees("₹1,250.50")).toBe(1250.5);
    expect(parseRupees(0)).toBeNull();
    expect(parseRupees("12.345")).toBeNull();
    expect(parseRupees("abc")).toBeNull();
  });
  it("month key → UTC-midnight bounds", () => {
    expect(monthRange("2026-12")).toEqual({ start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") });
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("")).toBeNull();
  });
});
