import { describe, it, expect } from "vitest";
import {
  buildQuotationInvoiceFigures,
  coverageByInstallment,
  invoiceStatusForAmounts,
  planInstallmentSpread,
  quotationInvoiceLines,
  replaceQuotationNote,
  revisionInstallmentDueDate,
  rupees,
  type InstallmentForSpread,
} from "./quote-invoice-figures";
import type { QuotationResult } from "@/lib/sales/quotation-calc";

const d = (iso: string) => new Date(iso);
const FAR = d("2027-03-01T00:00:00Z");

/** The canonical 30 / 50 / 20 plan on ₹10,000. */
function plan10k(): InstallmentForSpread[] {
  return [
    { id: "a", amount: 3000, dueDate: d("2027-01-01T00:00:00Z"), order: 0 },
    { id: "b", amount: 5000, dueDate: d("2027-02-01T00:00:00Z"), order: 1 },
    { id: "c", amount: 2000, dueDate: d("2027-02-27T00:00:00Z"), order: 2 },
  ];
}

/** Apply a plan to the rows, the way the sync writes it. */
function applied(rows: InstallmentForSpread[], p: ReturnType<typeof planInstallmentSpread>) {
  const out = rows
    .filter((r) => !p.deletes.includes(r.id))
    .map((r) => ({ id: r.id, amount: p.updates.find((u) => u.id === r.id)?.amount ?? r.amount }));
  if (p.create) out.push({ id: "new", amount: p.create.amount });
  return out;
}
const paiseSum = (rows: { amount: number }[]) => rows.reduce((s, r) => s + Math.round(r.amount * 100), 0);

describe("planInstallmentSpread", () => {
  it("₹10k → ₹12k with all 3 instalments unpaid: ₹2,000 spread 30/50/20", () => {
    const rows = plan10k();
    const p = planInstallmentSpread({ installments: rows, paidAmount: 0, newTotal: 12000, newInstallmentDueDate: FAR });
    expect(p.delta).toBe(2000);
    expect(p.spreadOver).toBe(3);
    expect(p.create).toBeNull();
    expect(applied(rows, p)).toEqual([
      { id: "a", amount: 3600 },
      { id: "b", amount: 6000 },
      { id: "c", amount: 2400 },
    ]);
  });

  it("is paise-exact: the last unpaid instalment takes the rounding remainder", () => {
    const rows: InstallmentForSpread[] = [
      { id: "a", amount: 3333.33, dueDate: d("2027-01-01"), order: 0 },
      { id: "b", amount: 3333.33, dueDate: d("2027-01-02"), order: 1 },
      { id: "c", amount: 3333.34, dueDate: d("2027-01-03"), order: 2 },
    ];
    const p = planInstallmentSpread({ installments: rows, paidAmount: 0, newTotal: 11000, newInstallmentDueDate: FAR });
    const after = applied(rows, p);
    expect(paiseSum(after)).toBe(1100000);
    // floor shares 333.33 / 333.33 and the remainder 333.34 on the last
    expect(after.map((r) => r.amount)).toEqual([3666.66, 3666.66, 3666.68]);
  });

  it("decrease with the advance paid: only the unpaid instalments shrink, proportionally", () => {
    const rows = plan10k();
    const p = planInstallmentSpread({ installments: rows, paidAmount: 3000, newTotal: 9000, newInstallmentDueDate: FAR });
    expect(p.delta).toBe(-1000);
    expect(p.spreadOver).toBe(2);
    const after = applied(rows, p);
    expect(after).toEqual([
      { id: "a", amount: 3000 }, // paid — untouched
      { id: "b", amount: 4285.72 },
      { id: "c", amount: 1714.28 },
    ]);
    expect(paiseSum(after)).toBe(900000);
  });

  it("all instalments paid and the total goes up → one new instalment for the increase", () => {
    const rows = plan10k();
    const p = planInstallmentSpread({ installments: rows, paidAmount: 10000, newTotal: 11500, newInstallmentDueDate: FAR });
    expect(p.updates).toEqual([]);
    expect(p.deletes).toEqual([]);
    expect(p.create).toEqual({ amount: 1500, dueDate: FAR, order: 3 });
    expect(p.spreadOver).toBe(0);
    expect(paiseSum(applied(rows, p))).toBe(1150000);
  });

  it("all instalments paid and the total goes down → refuses (the caller must block this first)", () => {
    expect(() =>
      planInstallmentSpread({ installments: plan10k(), paidAmount: 10000, newTotal: 9000, newInstallmentDueDate: FAR }),
    ).toThrow(/can't absorb a reduction/);
  });

  it("partly paid instalment never drops below what has been paid on it", () => {
    const rows = plan10k();
    // ₹4,000 paid: a fully covered, ₹1,000 of b covered, c untouched.
    const p = planInstallmentSpread({ installments: rows, paidAmount: 4000, newTotal: 5000, newInstallmentDueDate: FAR });
    const after = applied(rows, p);
    expect(after).toEqual([
      { id: "a", amount: 3000 },
      { id: "b", amount: 1666.67 },
      { id: "c", amount: 333.33 },
    ]);
    expect(after[1].amount).toBeGreaterThanOrEqual(1000);
    expect(paiseSum(after)).toBe(500000);
  });

  it("cutting the total to exactly what's paid: partly paid one stops at its paid part, untouched one is removed", () => {
    const rows = plan10k();
    const p = planInstallmentSpread({ installments: rows, paidAmount: 4000, newTotal: 4000, newInstallmentDueDate: FAR });
    expect(p.deletes).toEqual(["c"]);
    expect(applied(rows, p)).toEqual([
      { id: "a", amount: 3000 },
      { id: "b", amount: 1000 },
    ]);
  });

  it("partly paid instalment grows with the increase like any unpaid one", () => {
    const rows = plan10k();
    const p = planInstallmentSpread({ installments: rows, paidAmount: 4000, newTotal: 13000, newInstallmentDueDate: FAR });
    // unpaid: b ₹4,000, c ₹2,000 → ₹3,000 split 2:1
    expect(applied(rows, p)).toEqual([
      { id: "a", amount: 3000 },
      { id: "b", amount: 7000 },
      { id: "c", amount: 3000 },
    ]);
  });

  it("no change → no writes; no plan → nothing to do", () => {
    expect(planInstallmentSpread({ installments: plan10k(), paidAmount: 0, newTotal: 10000, newInstallmentDueDate: FAR })).toMatchObject({
      updates: [],
      deletes: [],
      create: null,
      delta: 0,
    });
    expect(planInstallmentSpread({ installments: [], paidAmount: 0, newTotal: 12000, newInstallmentDueDate: FAR }).create).toBeNull();
  });

  it("spreads against the plan's own sum (a drifted plan is brought back to the new total)", () => {
    const rows = plan10k().map((r) => (r.id === "c" ? { ...r, amount: 1999.99 } : r)); // plan sums to 9,999.99
    const p = planInstallmentSpread({ installments: rows, paidAmount: 0, newTotal: 10000, newInstallmentDueDate: FAR });
    expect(paiseSum(applied(rows, p))).toBe(1000000);
  });
});

describe("coverageByInstallment", () => {
  it("walks oldest-due-first, like the payment allocator", () => {
    const rows = [...plan10k()].reverse(); // input order doesn't matter
    const c = coverageByInstallment(rows, 4500);
    expect(c.get("a")).toBe(3000);
    expect(c.get("b")).toBe(1500);
    expect(c.get("c")).toBe(0);
  });
});

describe("revisionInstallmentDueDate", () => {
  it("uses the invoice due date when it is after every instalment and in the future", () => {
    const due = revisionInstallmentDueDate({
      invoiceDueDate: d("2027-03-01T00:00:00Z"),
      installmentDueDates: [d("2027-01-01T00:00:00Z"), d("2027-02-27T00:00:00Z")],
      now: d("2026-12-10T00:00:00Z"),
    });
    expect(due.toISOString()).toBe("2027-03-01T00:00:00.000Z");
  });
  it("lands just after the last instalment when the invoice due date equals it", () => {
    const due = revisionInstallmentDueDate({
      invoiceDueDate: d("2027-02-27T00:00:00Z"),
      installmentDueDates: [d("2027-01-01T00:00:00Z"), d("2027-02-27T00:00:00Z")],
      now: d("2026-12-10T00:00:00Z"),
    });
    expect(due.getTime()).toBe(d("2027-02-27T00:00:00Z").getTime() + 1000);
  });
  it("is never in the past", () => {
    const now = d("2027-04-01T00:00:00Z");
    const due = revisionInstallmentDueDate({
      invoiceDueDate: d("2027-02-27T00:00:00Z"),
      installmentDueDates: [d("2027-02-27T00:00:00Z")],
      now,
    });
    expect(due.getTime()).toBe(now.getTime());
  });
});

describe("invoiceStatusForAmounts", () => {
  it("follows the money", () => {
    expect(invoiceStatusForAmounts("PAID", 12000, 10000)).toBe("PARTIALLY_PAID");
    expect(invoiceStatusForAmounts("PARTIALLY_PAID", 10000, 10000)).toBe("PAID");
    expect(invoiceStatusForAmounts("SENT", 12000, 0)).toBe("SENT");
    expect(invoiceStatusForAmounts("OVERDUE", 12000, 0)).toBe("OVERDUE");
    expect(invoiceStatusForAmounts("DRAFT", 12000, 0)).toBe("DRAFT");
  });
});

describe("quotation → invoice mapping", () => {
  const result = {
    lines: [
      { sl: 1, particulars: "Food Plan", plan: "Veg Gold (₹14,285.71 × 7)", amount: 100000 },
      { sl: 2, particulars: "Decor", plan: "Classic", amount: 20000 },
      { sl: 3, particulars: "DJ", plan: "None", amount: 0 },
    ],
    subtotal: 120000,
    discountPct: 0,
    discountAmount: 0,
    lineDiscountsTotal: 0,
    taxableAmount: 120000,
    taxRate: 0.05,
    tax: 6000,
    grandTotal: 126000,
    paymentSchedule: [],
  } as QuotationResult;

  it("per-plate food with a paise remainder line; zero lines dropped", () => {
    expect(quotationInvoiceLines(result, 7)).toEqual([
      { description: "Food Plan — Veg Gold (₹14,285.71 × 7)", quantity: 7, unitPrice: 14285.71 },
      { description: "Food Plan — Veg Gold (₹14,285.71 × 7) (rounding adjustment)", quantity: 1, unitPrice: 0.03 },
      { description: "Decor — Classic", quantity: 1, unitPrice: 20000 },
    ]);
  });

  it("reconstructs the quoted grand total; no slab → the quote's rate halved", () => {
    const f = buildQuotationInvoiceFigures(
      { inputsJson: { guestCount: 7 }, outputsJson: result, guestCount: 7, discountPct: 0, quoteNumber: "VG-Q-00042" },
      null,
    );
    expect(f.gst).toEqual({ cgstRate: 2.5, sgstRate: 2.5, igstRate: 0 });
    expect(f.calc.subtotal).toBe(120000);
    expect(f.calc.totalAmount).toBe(126000);
    expect(f.note).toBe("Generated from quotation VG-Q-00042. Effective per-plate: ₹18,000 (grand total ÷ 7 guests).");
  });

  it("uses the property's split when it matches the quote's frozen rate", () => {
    const f = buildQuotationInvoiceFigures(
      { inputsJson: {}, outputsJson: { ...result, taxRate: 0.18 }, guestCount: 7, discountPct: 0, quoteNumber: "Q" },
      { cgstRate: 0, sgstRate: 0, igstRate: 18 },
    );
    expect(f.gst).toEqual({ cgstRate: 0, sgstRate: 0, igstRate: 18 });
    expect(f.calc.totalAmount).toBe(141600);
  });

  it("bills the quote's frozen rate when the property rate was changed after approval", () => {
    const f = buildQuotationInvoiceFigures(
      { inputsJson: {}, outputsJson: result, guestCount: 7, discountPct: 0, quoteNumber: "Q" },
      { cgstRate: 9, sgstRate: 9, igstRate: 0 },
    );
    expect(f.gst.cgstRate + f.gst.sgstRate + f.gst.igstRate).toBeCloseTo(Number(result.taxRate) * 100, 5);
  });

  it("replaces only the quotation line in existing notes", () => {
    const notes = "Generated from quotation Q-1. Effective per-plate: ₹1,000 (grand total ÷ 10 guests).\nCall before delivery.";
    expect(replaceQuotationNote(notes, "Generated from quotation Q-1. Effective per-plate: ₹1,200 (grand total ÷ 10 guests).")).toBe(
      "Generated from quotation Q-1. Effective per-plate: ₹1,200 (grand total ÷ 10 guests).\nCall before delivery.",
    );
    expect(replaceQuotationNote(null, "Generated from quotation Q-2.")).toBe("Generated from quotation Q-2.");
  });

  it("formats rupees Indian-style", () => {
    expect(rupees(120000)).toBe("₹1,20,000");
    expect(rupees(4285.72)).toBe("₹4,285.72");
  });
});
