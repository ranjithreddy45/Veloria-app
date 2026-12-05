import { describe, it, expect, vi, beforeEach } from "vitest";

// ============================================================
// ensureProformaForShareLink prepares the invoice the customer's one-tap
// "Pay to block your date" button charges. Three dead-ends it must not have:
//  - a quote reopened for editing (DRAFT) kept its old proforma, so the
//    customer could pay an advance the slot block then refused;
//  - a cancelled proforma was reused forever, so Pay always failed;
//  - a quote built without picking a lead (no contact) always failed with
//    "Link a customer to the quotation first", with no screen to do that.
// Prisma is stubbed.
// ============================================================

const h = vi.hoisted(() => ({
  db: {
    quoteShareLink: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    salesQuotation: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    invoice: { findUnique: vi.fn(), findFirst: vi.fn() },
    installment: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
  resolveContact: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/lib/ops-alert", () => ({ reportSystemFailure: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyAwait: vi.fn() }));
vi.mock("@/lib/sales/booking-number", () => ({ generateBookingNumber: vi.fn() }));
vi.mock("@/lib/sales/confirm-booking", () => ({ maybeConfirmBookingOnPayment: vi.fn() }));
vi.mock("@/lib/lead-capture", () => ({ getSystemUserId: async () => "sys-admin" }));
vi.mock("@/lib/sales/resolve-quotation-contact", () => ({ resolveQuotationContact: h.resolveContact }));

import { ensureProformaForShareLink } from "./quote-onetap";

const LINK = { id: "link-1", status: "ACTIVE", primaryQuotationId: "q-1", payInvoiceId: null, contactId: null };
const QUOTE = {
  id: "q-1",
  status: "APPROVED",
  bookingId: null,
  contactId: "c-1",
  invoiceId: null,
  leadId: null,
  clientName: "Asha Rao",
  clientPhone: "9876543210",
  clientEmail: null,
  quoteNumber: "VG-Q-00042",
  guestCount: 100,
  discountPct: 0,
  eventDate: new Date("2027-01-10T00:00:00.000Z"),
  inputsJson: {},
  outputsJson: {
    lines: [{ sl: 1, particulars: "Hall", plan: "Evening", amount: 100000 }],
    grandTotal: 105000,
    discountPct: 0,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.db.quoteShareLink.update.mockResolvedValue({});
  h.db.quoteShareLink.updateMany.mockResolvedValue({ count: 1 });
  h.db.salesQuotation.updateMany.mockResolvedValue({ count: 1 });
  h.db.salesQuotation.update.mockResolvedValue({});
  h.db.installment.findFirst.mockResolvedValue({ amount: 31500 });
  h.db.invoice.findFirst.mockResolvedValue(null);
  h.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn({ invoice: { create: vi.fn().mockResolvedValue({ id: "inv-new" }) } })
  );
});

describe("ensureProformaForShareLink", () => {
  it("refuses a reopened (DRAFT) quote even though its link already has a proforma", async () => {
    h.db.quoteShareLink.findUnique.mockResolvedValue({ ...LINK, payInvoiceId: "inv-old" });
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, status: "DRAFT", invoiceId: "inv-old" });

    const res = await ensureProformaForShareLink("link-1");

    expect(res.success).toBe(false);
    expect(h.db.installment.findFirst).not.toHaveBeenCalled();
  });

  it("keeps a booked quote payable on its existing invoice", async () => {
    h.db.quoteShareLink.findUnique.mockResolvedValue({ ...LINK, payInvoiceId: "inv-1" });
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, status: "CONVERTED", bookingId: "b-1", invoiceId: "inv-1" });
    h.db.invoice.findUnique.mockResolvedValue({ status: "PARTIALLY_PAID" });

    const res = await ensureProformaForShareLink("link-1");

    expect(res).toEqual({ success: true, data: { invoiceId: "inv-1", advanceAmount: 31500 } });
  });

  it("unlinks a cancelled proforma and raises a fresh one", async () => {
    h.db.quoteShareLink.findUnique.mockResolvedValue({ ...LINK, payInvoiceId: "inv-dead" });
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, invoiceId: "inv-dead" });
    h.db.invoice.findUnique.mockResolvedValue({ status: "CANCELLED" });

    const res = await ensureProformaForShareLink("link-1");

    expect(h.db.salesQuotation.updateMany).toHaveBeenCalledWith({
      where: { invoiceId: "inv-dead" },
      data: { invoiceId: null },
    });
    expect(h.db.quoteShareLink.updateMany).toHaveBeenCalledWith({
      where: { payInvoiceId: "inv-dead" },
      data: { payInvoiceId: null, paymentLinkUrl: null },
    });
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.invoiceId).toBe("inv-new");
  });

  it("finds the customer for a quote built without a lead instead of failing", async () => {
    h.db.quoteShareLink.findUnique.mockResolvedValue(LINK);
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, contactId: null });
    h.resolveContact.mockResolvedValue("c-new");

    const res = await ensureProformaForShareLink("link-1");

    expect(h.resolveContact).toHaveBeenCalled();
    expect(h.db.salesQuotation.update).toHaveBeenCalledWith({ where: { id: "q-1" }, data: { contactId: "c-new" } });
    expect(res.success).toBe(true);
  });

  it("asks the customer to contact us only when the quote has no phone or email", async () => {
    h.db.quoteShareLink.findUnique.mockResolvedValue(LINK);
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...QUOTE, contactId: null, clientPhone: null });
    h.resolveContact.mockResolvedValue(null);

    const res = await ensureProformaForShareLink("link-1");

    expect(res.success).toBe(false);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });
});
