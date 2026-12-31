import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  invoice: { findMany: vi.fn() },
  salesQuotation: { findMany: vi.fn() },
  booking: { findMany: vi.fn() },
  publicHold: { findMany: vi.fn() },
  lead: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { invoiceLeadIds, invoiceLeads, leadsWithPayment } from "./lead-payments.server";

const at = (s: string) => new Date(s);

beforeEach(() => {
  vi.clearAllMocks();
  db.salesQuotation.findMany.mockResolvedValue([]);
  db.booking.findMany.mockResolvedValue([]);
  db.publicHold.findMany.mockResolvedValue([]);
  db.lead.findMany.mockResolvedValue([]);
});

describe("invoice → lead links", () => {
  it("follows the quotation, then the booking's quotations and deal, then the website hold — most direct first", async () => {
    db.salesQuotation.findMany.mockResolvedValue([
      { id: "q-new", invoiceId: "i1", bookingId: null, leadId: "L-quote-new" }, // newest first (orderBy desc)
      { id: "q-old", invoiceId: null, bookingId: null, leadId: "L-quote-old" },
      { id: "q-bk", invoiceId: null, bookingId: "bk1", leadId: "L-booking-quote" },
    ]);
    db.booking.findMany.mockResolvedValue([{ id: "bk1", deal: { leadId: "L-deal" } }, { id: "bk2", deal: null }]);
    db.publicHold.findMany.mockResolvedValue([{ invoiceId: "i1", leadId: "L-hold" }, { invoiceId: "i3", leadId: "L-hold3" }]);

    const links = await invoiceLeadIds([
      { id: "i1", salesQuotationId: "q-old", bookingId: "bk1" },
      { id: "i2", salesQuotationId: null, bookingId: "bk2" }, // booking with no lead anywhere
      { id: "i3", salesQuotationId: null, bookingId: null },
    ]);
    expect(links.get("i1")).toEqual(["L-quote-new", "L-quote-old", "L-booking-quote", "L-deal", "L-hold"]);
    expect(links.has("i2")).toBe(false);
    expect(links.get("i3")).toEqual(["L-hold3"]);

    const where = db.salesQuotation.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ invoiceId: { in: ["i1", "i2", "i3"] } }, { id: { in: ["q-old"] } }, { bookingId: { in: ["bk1", "bk2"] } }]);
    expect(db.booking.findMany.mock.calls[0][0].where).toEqual({ id: { in: ["bk1", "bk2"] } });
  });

  it("no invoices = no queries", async () => {
    expect((await invoiceLeadIds([])).size).toBe(0);
    expect(db.salesQuotation.findMany).not.toHaveBeenCalled();
  });

  it("invoiceLeads gives the most direct lead with its owner and contact", async () => {
    db.booking.findMany.mockResolvedValue([{ id: "bk1", deal: { leadId: "L-deal" } }]);
    db.lead.findMany.mockResolvedValue([{ id: "L-deal", assignedToId: "nayana", deletedAt: null, contactId: "c1" }]);
    const out = await invoiceLeads([{ id: "i1", salesQuotationId: null, bookingId: "bk1" }]);
    expect(out.get("i1")).toEqual({ leadId: "L-deal", assignedToId: "nayana", deletedAt: null, contactId: "c1" });
  });
});

describe("leadsWithPayment", () => {
  it("credits a lead paid on a booking invoice or a hold invoice, with its first payment date", async () => {
    db.invoice.findMany.mockResolvedValue([
      { id: "iq", salesQuotationId: "q1", bookingId: null, payments: [{ amount: 1000, paidAt: at("2026-12-10T05:00:00Z"), createdAt: at("2026-12-11T05:00:00Z") }] },
      { id: "ib", salesQuotationId: null, bookingId: "bk1", payments: [{ amount: 5000, paidAt: null, createdAt: at("2026-12-05T05:00:00Z") }] },
      { id: "ih", salesQuotationId: null, bookingId: null, payments: [{ amount: 2000, paidAt: at("2026-12-01T05:00:00Z"), createdAt: at("2026-12-01T05:00:00Z") }] },
      { id: "i0", salesQuotationId: null, bookingId: null, payments: [{ amount: 0, paidAt: at("2026-11-01T05:00:00Z"), createdAt: at("2026-11-01T05:00:00Z") }] },
    ]);
    db.salesQuotation.findMany.mockResolvedValue([{ id: "q1", invoiceId: null, bookingId: null, leadId: "won-lead" }]);
    db.booking.findMany.mockResolvedValue([{ id: "bk1", deal: { leadId: "won-lead" } }]);
    db.publicHold.findMany.mockResolvedValue([{ invoiceId: "ih", leadId: "hold-lead" }, { invoiceId: "i0", leadId: "zero-lead" }]);

    const paid = await leadsWithPayment();
    expect(paid.get("won-lead")).toEqual(at("2026-12-05T05:00:00Z")); // the booking invoice paid first
    expect(paid.get("hold-lead")).toEqual(at("2026-12-01T05:00:00Z"));
    expect(paid.has("zero-lead")).toBe(false);
  });
});
