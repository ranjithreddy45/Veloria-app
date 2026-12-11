import { describe, it, expect, vi, beforeEach } from "vitest";

// ============================================================
// The one-tap proforma must invoice at the quote's OWN frozen GST, not a
// hardcoded 5%: an 18% hotel quote paid by one-tap was being invoiced at
// 2.5% + 2.5%. It also stamps the quote back-reference so quote edits can
// sync into the invoice. Prisma is stubbed.
// ============================================================

const h = vi.hoisted(() => ({
  db: {
    quoteShareLink: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    salesQuotation: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    invoice: { findUnique: vi.fn(), findFirst: vi.fn() },
    installment: { findFirst: vi.fn() },
    venueTaxSlab: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  create: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/lib/ops-alert", () => ({ reportSystemFailure: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyAwait: vi.fn() }));
vi.mock("@/lib/sales/booking-number", () => ({ generateBookingNumber: vi.fn() }));
vi.mock("@/lib/sales/confirm-booking", () => ({ maybeConfirmBookingOnPayment: vi.fn() }));
vi.mock("@/lib/lead-capture", () => ({ getSystemUserId: async () => "sys-admin" }));
vi.mock("@/lib/sales/resolve-quotation-contact", () => ({ resolveQuotationContact: vi.fn() }));

import { ensureProformaForShareLink } from "./quote-onetap";

const LINK = { id: "link-1", status: "ACTIVE", primaryQuotationId: "q-1", payInvoiceId: null, contactId: null };
const QUOTE = {
  id: "q-1",
  status: "APPROVED",
  bookingId: null,
  supersededById: null,
  contactId: "c-1",
  invoiceId: null,
  leadId: null,
  clientName: "Asha Rao",
  clientPhone: "9876543210",
  clientEmail: null,
  quoteNumber: "VG-Q-00042",
  guestCount: 100,
  discountPct: 0,
  revisionCount: 2,
  taxSlabId: null as string | null,
  eventDate: new Date("2027-01-10T00:00:00.000Z"),
  inputsJson: { guestCount: 100, taxRate: 0.18 },
  outputsJson: {
    lines: [{ sl: 1, particulars: "Decor Plan", plan: "Wedding Premium", amount: 100000 }],
    taxRate: 0.18,
    tax: 18000,
    grandTotal: 118000,
    discountPct: 0,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.db.quoteShareLink.findUnique.mockResolvedValue(LINK);
  h.db.quoteShareLink.update.mockResolvedValue({});
  h.db.salesQuotation.updateMany.mockResolvedValue({ count: 1 });
  h.db.salesQuotation.update.mockResolvedValue({});
  h.db.invoice.findFirst.mockResolvedValue(null);
  h.db.installment.findFirst.mockResolvedValue({ amount: 35400 });
  h.create.mockResolvedValue({ id: "inv-new" });
  h.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn({ invoice: { create: h.create } }));
});

describe("ensureProformaForShareLink — GST", () => {
  it("uses the quote's frozen 18% (9 + 9) when there is no slab row", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue(QUOTE);
    const res = await ensureProformaForShareLink("link-1");
    expect(res.success).toBe(true);
    const data = h.create.mock.calls[0][0].data;
    expect(Number(data.cgstRate)).toBe(9);
    expect(Number(data.sgstRate)).toBe(9);
    expect(Number(data.cgstAmount)).toBe(9000);
    expect(Number(data.totalAmount)).toBe(118000);
    expect(data.salesQuotationId).toBe("q-1");
    expect(data.quoteRevisionNo).toBe(2);
  });

  it("uses the property's slab split (IGST) when the quote has one", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, taxSlabId: "slab-1" });
    h.db.venueTaxSlab.findUnique.mockResolvedValue({ cgstRate: 0, sgstRate: 0, igstRate: 18 });
    await ensureProformaForShareLink("link-1");
    const data = h.create.mock.calls[0][0].data;
    expect(Number(data.igstRate)).toBe(18);
    expect(Number(data.igstAmount)).toBe(18000);
    expect(Number(data.totalAmount)).toBe(118000);
  });

  it("still invoices an old 5% quote at 2.5 + 2.5", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({
      ...QUOTE,
      inputsJson: { guestCount: 100 },
      outputsJson: { ...QUOTE.outputsJson, taxRate: undefined, tax: 5000, grandTotal: 105000 },
    });
    await ensureProformaForShareLink("link-1");
    const data = h.create.mock.calls[0][0].data;
    expect(Number(data.cgstRate)).toBe(2.5);
    expect(Number(data.totalAmount)).toBe(105000);
  });

  it("refuses to take money on a quote replaced by a newer version", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, supersededById: "q-2" });
    const res = await ensureProformaForShareLink("link-1");
    expect(res.success).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });
});
