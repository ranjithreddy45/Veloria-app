import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    payment: { findUnique: vi.fn() },
    salesQuotation: { findFirst: vi.fn() },
    quoteShareLink: { findFirst: vi.fn() },
    user: { findMany: vi.fn() },
  },
  notifyAwait: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/lib/notify", () => ({ notifyAwait: h.notifyAwait }));

import { alertPaidProformaWithoutBooking } from "./paid-proforma-alert";

const PAYMENT = {
  amount: 30000,
  status: "COMPLETED",
  receiptNumber: "RCP-2026-0100",
  invoice: { id: "inv-1", invoiceNumber: "INV-2026-0100", bookingId: null, totalAmount: 100000, paidAmount: 30000 },
};
const QUOTE = {
  id: "q-1",
  quoteNumber: "VG-Q-00042",
  clientName: "Asha Rao",
  bookingId: null,
  createdById: "rep-1",
  sentById: "rep-2",
  lead: { assignedToId: "rep-1" },
};

beforeEach(() => {
  vi.resetAllMocks();
  h.db.payment.findUnique.mockResolvedValue(PAYMENT);
  h.db.salesQuotation.findFirst.mockResolvedValue(QUOTE);
  h.db.quoteShareLink.findFirst.mockResolvedValue(null);
  h.db.user.findMany.mockResolvedValue([{ id: "rep-1" }, { id: "rep-2" }, { id: "fin-1" }, { id: "rep-1" }]);
  h.notifyAwait.mockResolvedValue(undefined);
});

describe("alertPaidProformaWithoutBooking", () => {
  it("tells the quote's reps, Finance and admins once each, pointing at the quotation", async () => {
    expect(await alertPaidProformaWithoutBooking("pay-1")).toBe(3);
    expect(h.notifyAwait).toHaveBeenCalledTimes(3);
    const call = h.notifyAwait.mock.calls[0][0];
    expect(call.actionUrl).toBe("/quotations/q-1");
    expect(call.message).toContain("INV-2026-0100");
    expect(call.message).toContain("block the slot");
  });

  it("stays quiet when the invoice already has a booking", async () => {
    h.db.payment.findUnique.mockResolvedValue({ ...PAYMENT, invoice: { ...PAYMENT.invoice, bookingId: "b-1" } });
    expect(await alertPaidProformaWithoutBooking("pay-1")).toBe(0);
    expect(h.notifyAwait).not.toHaveBeenCalled();
  });

  it("stays quiet when no quotation raised the invoice", async () => {
    h.db.salesQuotation.findFirst.mockResolvedValue(null);
    expect(await alertPaidProformaWithoutBooking("pay-1")).toBe(0);
  });

  it("leaves one-tap links to finalizeOneTapBlock", async () => {
    h.db.quoteShareLink.findFirst.mockResolvedValue({ id: "link-1" });
    expect(await alertPaidProformaWithoutBooking("pay-1")).toBe(0);
  });

  it("says Sales can't block yet when the advance is short", async () => {
    h.db.payment.findUnique.mockResolvedValue({ ...PAYMENT, invoice: { ...PAYMENT.invoice, paidAmount: 10000 } });
    await alertPaidProformaWithoutBooking("pay-1");
    expect(h.notifyAwait.mock.calls[0][0].message).toContain("ask Finance");
  });

  it("never throws", async () => {
    h.db.payment.findUnique.mockRejectedValue(new Error("db down"));
    expect(await alertPaidProformaWithoutBooking("pay-1")).toBe(0);
  });
});
