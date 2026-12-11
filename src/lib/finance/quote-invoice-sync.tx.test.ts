import { describe, it, expect, vi, beforeEach } from "vitest";

// The sync's IO collaborators: the instalment allocator and the GL poster are
// exercised elsewhere; here they're stubs so the sync's own decisions show.
vi.mock("@/lib/payments/apply-capture", () => ({
  allocatePaidAmountToInstallments: vi.fn(async () => undefined),
}));
vi.mock("@/lib/finance/receivables", () => ({
  postInvoiceRevisionAdjustment: vi.fn(async () => ({ posted: false, reason: "issue-not-posted" })),
}));

import { syncInvoiceFromQuotation } from "./quote-invoice-sync";

type Row = Record<string, unknown>;

/** Quote whose frozen outputs are ₹12,000 + 5% = ₹12,600 (one fixed line). */
function quote(over: Row = {}): Row {
  return {
    id: "q1",
    quoteNumber: "QT-1",
    inputsJson: { guestCount: 100 },
    outputsJson: {
      lines: [{ sl: 1, particulars: "Hall", plan: "Day", amount: 12000 }],
      subtotal: 12000,
      discountPct: 0,
      discountAmount: 0,
      lineDiscountsTotal: 0,
      taxableAmount: 12000,
      taxRate: 0.05,
      tax: 600,
      grandTotal: 12600,
      paymentSchedule: [],
    },
    guestCount: 100,
    discountPct: 0,
    grandTotal: 12600,
    taxSlabId: null,
    invoiceId: null,
    bookingId: "b1",
    ...over,
  };
}

function invoice(over: Row = {}): Row {
  return {
    id: "inv1",
    invoiceNumber: "INV-1",
    status: "SENT",
    dueDate: new Date("2027-02-27T00:00:00Z"),
    notes: "Generated from quotation QT-1. Effective per-plate: ₹105 (grand total ÷ 100 guests).",
    totalAmount: 10500,
    paidAmount: 0,
    cgstAmount: 250,
    sgstAmount: 250,
    igstAmount: 0,
    bookingId: "b1",
    quoteRevisionNo: 0,
    installments: [],
    payments: [],
    ...over,
  };
}

function fakeTx(opts: {
  q: Row;
  revisionRow?: Row | null;
  previousRow?: Row | null;
  invoices: Row[];
  booking?: Row | null;
}) {
  const writes: { model: string; op: string; args: unknown }[] = [];
  const byId = (id: unknown) => opts.invoices.find((i) => i.id === id) ?? null;
  const tx = {
    salesQuotation: { findUnique: vi.fn(async () => opts.q) },
    salesQuotationRevision: {
      findFirst: vi.fn(async (a: { where: { revisionNo: unknown } }) =>
        typeof a.where.revisionNo === "number" ? (opts.revisionRow ?? null) : (opts.previousRow ?? null),
      ),
    },
    invoice: {
      findUnique: vi.fn(async (a: { where: { id: string } }) => byId(a.where.id)),
      findFirst: vi.fn(async (a: { where: { salesQuotationId: string } }) =>
        opts.invoices.find((i) => i.salesQuotationId === a.where.salesQuotationId && i.status !== "CANCELLED") ?? null,
      ),
      update: vi.fn(async (a: unknown) => {
        writes.push({ model: "invoice", op: "update", args: a });
        return {};
      }),
    },
    invoiceLineItem: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    installment: {
      update: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async () => ({})),
    },
    venueTaxSlab: { findUnique: vi.fn(async () => null) },
    booking: {
      findUnique: vi.fn(async () => opts.booking ?? null),
      update: vi.fn(async (a: unknown) => {
        writes.push({ model: "booking", op: "update", args: a });
        return {};
      }),
    },
    $queryRaw: vi.fn(async () => []),
  };
  return { tx: tx as never, writes };
}

describe("syncInvoiceFromQuotation (mocked transaction)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("no invoice, revision row not written yet: the booking follows via the previous revision's total", async () => {
    const { tx, writes } = fakeTx({
      q: quote(),
      revisionRow: null,
      previousRow: { grandTotalAfter: 10500 },
      invoices: [],
      booking: { totalAmount: 10500, bookingNumber: "BK-1" },
    });
    const r = await syncInvoiceFromQuotation(tx, { quotationId: "q1", revisionNo: 2, actorId: "u1" });
    expect(r.status).toBe("NO_INVOICE");
    expect(writes).toEqual([
      { model: "booking", op: "update", args: { where: { id: "b1" }, data: { totalAmount: 12600 } } },
    ]);
    expect(r.note).toContain("BK-1");
  });

  it("no invoice, first revision with no record of the old total: booking left alone and the note says so", async () => {
    const { tx, writes } = fakeTx({
      q: quote(),
      revisionRow: null,
      previousRow: null,
      invoices: [],
      booking: { totalAmount: 10500, bookingNumber: "BK-1" },
    });
    const r = await syncInvoiceFromQuotation(tx, { quotationId: "q1", revisionNo: 1, actorId: "u1" });
    expect(r.status).toBe("NO_INVOICE");
    expect(writes).toEqual([]);
    expect(r.note).toContain("Booking BK-1 still shows ₹10,500");
  });

  it("'being raised' placeholder but the invoice already carries the back-reference → it is synced", async () => {
    const { tx, writes } = fakeTx({
      q: quote({ invoiceId: "__pending__" }),
      invoices: [invoice({ salesQuotationId: "q1" })],
      booking: { totalAmount: 10500, bookingNumber: "BK-1" },
    });
    const r = await syncInvoiceFromQuotation(tx, { quotationId: "q1", revisionNo: 1, actorId: "u1" });
    expect(r.status).toBe("SYNCED");
    expect(r.totalBefore).toBe(10500);
    expect(r.totalAfter).toBe(12600);
    const invUpdate = writes.find((w) => w.model === "invoice")?.args as { data: Row };
    expect(invUpdate.data.totalAmount).toBe(12600);
    expect(invUpdate.data.balanceDue).toBe(12600);
    expect(invUpdate.data.quoteRevisionNo).toBe(1);
    // Booking mirrored the invoice's old total → follows.
    expect(writes.some((w) => w.model === "booking")).toBe(true);
  });

  it("a revised quote with no billable lines BLOCKS (the edit must roll back) instead of leaving the invoice stale", async () => {
    const q = quote();
    (q.outputsJson as { lines: unknown[] }).lines = [];
    const { tx, writes } = fakeTx({ q: { ...q, invoiceId: "inv1" }, invoices: [invoice()] });
    const r = await syncInvoiceFromQuotation(tx, { quotationId: "q1", revisionNo: 1, actorId: "u1" });
    expect(r.status).toBe("BLOCKED");
    expect(writes).toEqual([]);
  });

  it("a cut below what's been paid is BLOCKED with the owner's wording and writes nothing", async () => {
    const { tx, writes } = fakeTx({
      q: quote({ invoiceId: "inv1", grandTotal: 12600 }),
      invoices: [invoice({ totalAmount: 20000, paidAmount: 15000, payments: [{ amount: 15000 }] })],
    });
    const r = await syncInvoiceFromQuotation(tx, { quotationId: "q1", revisionNo: 1, actorId: "u1" });
    expect(r.status).toBe("BLOCKED");
    expect(r.note).toBe(
      "₹15,000 has already been paid, so the total can't go below that. Refund first or keep the total at least ₹15,000.",
    );
    expect(writes).toEqual([]);
  });
});
