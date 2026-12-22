import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  invoice: { findMany: vi.fn() },
  salesQuotation: { findMany: vi.fn() },
  user: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
  leadRules: { findUnique: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { invoicePaidNotCovered } from "./invoice-paid-not-covered.server";

const inv = (id: string, total: number, paid: number[], first = "9876543210") => ({
  id, invoiceNumber: `INV-${id}`, totalAmount: total, salesQuotationId: `q-${id}`,
  contact: { firstName: first, lastName: null, company: null },
  payments: paid.map((amount) => ({ amount })),
});

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findFirst.mockResolvedValue({ id: "finance" });
  db.leadRules.findUnique.mockResolvedValue(null);
});

describe("invoice_paid_not_covered", () => {
  it("lists only short invoices, owned by an active salesperson, else Finance; skips hidden leads", async () => {
    db.invoice.findMany.mockResolvedValue([
      inv("a", 100_000, [30_000]), // short, active owner
      inv("b", 100_000, [99_999.5]), // within ₹1
      inv("c", 50_000, []), // short, owner has left → Finance
      inv("d", 80_000, [10_000]), // short, lead hidden → out
      inv("e", 60_000, [1_000]), // short, no lead → Finance
    ]);
    db.salesQuotation.findMany.mockResolvedValue([
      { id: "q-a", invoiceId: null, leadId: "la", lead: { assignedToId: "nayana", deletedAt: null, lastTouchedAt: null, lastModifiedAt: null } },
      { id: "q-c", invoiceId: null, leadId: "lc", lead: { assignedToId: "divya", deletedAt: null, lastTouchedAt: null, lastModifiedAt: null } },
      { id: "q-d", invoiceId: null, leadId: "ld", lead: { assignedToId: "nayana", deletedAt: new Date(), lastTouchedAt: null, lastModifiedAt: null } },
    ]);
    db.user.findMany.mockResolvedValue([{ id: "nayana" }]);

    const out = await invoicePaidNotCovered.find(new Date("2026-12-23T05:00:00Z"));
    expect(out.map((c) => [c.recordId, c.ownerUserId])).toEqual([["a", "nayana"], ["c", "finance"], ["e", "finance"]]);
    expect(out[0]).toMatchObject({
      checkKey: "invoice_paid_not_covered",
      recordType: "Invoice",
      href: "/invoices/a",
      since: null,
      label: "INV-a · Caller ••••3210 · ₹30,000 of ₹1,00,000 recorded",
    });
  });
});
