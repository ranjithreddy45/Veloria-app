import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  invoice: { findMany: vi.fn() },
  salesQuotation: { findMany: vi.fn() },
  booking: { findMany: vi.fn() },
  publicHold: { findMany: vi.fn() },
  lead: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const people = vi.hoisted(() => ({ financeUserId: vi.fn(), loadSalesHead: vi.fn() }));
vi.mock("./people.server", () => people);

import { invoicePaidNotCovered } from "./invoice-paid-not-covered.server";

const inv = (id: string, total: number, paid: number[], bookingId: string | null = null, first = "9876543210") => ({
  id, invoiceNumber: `INV-${id}`, totalAmount: total, salesQuotationId: `q-${id}`, bookingId,
  contact: { firstName: first, lastName: null, company: null },
  payments: paid.map((amount) => ({ amount })),
});
const lead = (id: string, assignedToId: string | null, deletedAt: Date | null = null) => ({ id, assignedToId, deletedAt, contactId: `c-${id}` });

beforeEach(() => {
  vi.clearAllMocks();
  people.financeUserId.mockResolvedValue("finance");
  people.loadSalesHead.mockResolvedValue({ id: "nickson", name: "Nickson" });
  db.invoice.findMany.mockResolvedValue([
    inv("a", 100_000, [30_000]), // short, Nayana's lead
    inv("b", 100_000, [99_999.5]), // within ₹1
    inv("c", 50_000, []), // short, owner has left (still named)
    inv("d", 80_000, [10_000]), // short, lead hidden → out
    inv("e", 60_000, [1_000]), // short, no lead
    inv("f", 70_000, [5_000], "bk-f"), // short, lead found through the booking's deal
  ]);
  db.salesQuotation.findMany.mockResolvedValue([
    { id: "q-a", invoiceId: null, bookingId: null, leadId: "la" },
    { id: "q-c", invoiceId: null, bookingId: null, leadId: "lc" },
    { id: "q-d", invoiceId: null, bookingId: null, leadId: "ld" },
  ]);
  db.booking.findMany.mockResolvedValue([{ id: "bk-f", deal: { leadId: "lf" } }]);
  db.publicHold.findMany.mockResolvedValue([]);
  db.lead.findMany.mockResolvedValue([lead("la", "nayana"), lead("lc", "divya"), lead("ld", "nayana", new Date()), lead("lf", "sunitha")]);
  db.user.findMany.mockResolvedValue([
    { id: "nayana", name: "Nayana K" },
    { id: "divya", name: "Divya G" },
    { id: "sunitha", name: "Sunitha" },
  ]);
});

describe("invoice_paid_not_covered", () => {
  it("lists only short invoices, all owned by Finance, naming the salesperson; skips hidden leads", async () => {
    const { candidates, skippedRecordIds } = await invoicePaidNotCovered.find(new Date("2026-12-23T05:00:00Z"));
    expect(skippedRecordIds).toEqual([]);
    expect(candidates.map((c) => [c.recordId, c.ownerUserId])).toEqual([["a", "finance"], ["c", "finance"], ["e", "finance"], ["f", "finance"]]);
    expect(candidates[0]).toMatchObject({
      checkKey: "invoice_paid_not_covered",
      recordType: "Invoice",
      href: "/invoices/a",
      since: null,
      label: "INV-a · Caller ••••3210 · ₹30,000 of ₹1,00,000 recorded · salesperson: Nayana",
    });
    expect(candidates[1].label).toMatch(/salesperson: Divya$/);
    expect(candidates[2].label).toMatch(/salesperson: none$/);
    expect(candidates[3].label).toMatch(/salesperson: Sunitha$/);
  });

  it("no Finance user = the Head of Sales owns them", async () => {
    people.financeUserId.mockResolvedValue(null);
    const { candidates } = await invoicePaidNotCovered.find(new Date());
    expect(new Set(candidates.map((c) => c.ownerUserId))).toEqual(new Set(["nickson"]));
  });

  it("nobody to own them = every visible short invoice is skipped, not dropped", async () => {
    people.financeUserId.mockResolvedValue(null);
    people.loadSalesHead.mockResolvedValue(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await invoicePaidNotCovered.find(new Date());
    expect(out).toEqual({ candidates: [], skippedRecordIds: ["a", "c", "e", "f"] });
    warn.mockRestore();
  });

  it("nothing short = nothing found, nothing skipped", async () => {
    db.invoice.findMany.mockResolvedValue([inv("b", 100_000, [100_000])]);
    expect(await invoicePaidNotCovered.find(new Date())).toEqual({ candidates: [], skippedRecordIds: [] });
  });
});
