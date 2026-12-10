import { describe, it, expect, vi, beforeEach } from "vitest";

// gl-reconcile sweep: an invoice whose posting lost a race with a concurrent
// quote revision ("retry") is re-tried next sweep and must NOT raise an alert;
// a genuine failure still does.

const h = vi.hoisted(() => ({
  db: {
    finAccount: { count: vi.fn() },
    invoice: { findMany: vi.fn() },
    payment: { findMany: vi.fn() },
    payout: { findMany: vi.fn() },
    finJournalEntry: { findMany: vi.fn() },
  },
  postInvoiceIssued: vi.fn(),
  reportSystemFailure: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/lib/finance/receivables", () => ({
  RETRY_REASON: "retry",
  postInvoiceIssued: h.postInvoiceIssued,
  postPaymentReceived: vi.fn(),
}));
vi.mock("@/lib/finance/payables", () => ({ postPayoutPaid: vi.fn() }));
vi.mock("@/actions/vendor-bill.actions", () => ({ reconcileAdvanceNetting: vi.fn(async () => ({ reattempted: 0 })) }));
vi.mock("@/lib/ops-alert", () => ({ reportSystemFailure: h.reportSystemFailure }));

import { reconcileGlPostings } from "./gl-reconcile";

beforeEach(() => {
  vi.clearAllMocks();
  h.db.finAccount.count.mockResolvedValue(10);
  h.db.invoice.findMany.mockResolvedValue([{ id: "inv-1" }]);
  h.db.payment.findMany.mockResolvedValue([]);
  h.db.payout.findMany.mockResolvedValue([]);
  h.db.finJournalEntry.findMany.mockResolvedValue([]);
});

describe("reconcileGlPostings", () => {
  it("treats a lost race ('retry') as benign — no alert", async () => {
    h.postInvoiceIssued.mockResolvedValue({ posted: false, reason: "retry" });
    const r = await reconcileGlPostings();
    expect(r.failures).toEqual([]);
    expect(h.reportSystemFailure).not.toHaveBeenCalled();
  });

  it("still alerts on a real posting failure", async () => {
    h.postInvoiceIssued.mockResolvedValue({ posted: false, reason: "invoice-amounts-inconsistent" });
    const r = await reconcileGlPostings();
    expect(r.failures).toEqual([{ kind: "invoice", id: "inv-1", reason: "invoice-amounts-inconsistent" }]);
    expect(h.reportSystemFailure).toHaveBeenCalledTimes(1);
  });
});
