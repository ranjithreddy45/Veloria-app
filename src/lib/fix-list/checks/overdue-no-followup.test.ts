import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  invoice: { findMany: vi.fn() },
  payment: { groupBy: vi.fn() },
  activityLog: { groupBy: vi.fn() },
  crmNote: { groupBy: vi.fn() },
  callLog: { groupBy: vi.fn() },
  communication: { groupBy: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const steps = vi.hoisted(() => ({ loadPaymentSteps: vi.fn(), overdueSteps: vi.fn() }));
vi.mock("@/lib/finance/collections.server", () => ({ loadPaymentSteps: steps.loadPaymentSteps }));
vi.mock("@/lib/finance/collections", () => ({ overdueSteps: steps.overdueSteps }));
const links = vi.hoisted(() => ({ invoiceLeads: vi.fn() }));
vi.mock("./lead-payments.server", () => links);
const people = vi.hoisted(() => ({ activeUserIds: vi.fn(), financeUserId: vi.fn(), loadSalesHead: vi.fn() }));
vi.mock("./people.server", () => people);

import { overdueNoFollowup } from "./overdue-no-followup.server";

const at = (s: string) => new Date(s);
const NOW = at("2026-12-22T06:00:00Z");
// Due 10 Dec → overdue from 11 Dec 00:00 IST; quiet 3 days → problem from 14 Dec.
const step = (invoiceId: string) => ({ invoiceId, invoiceNumber: `INV-${invoiceId}`, customer: "Asha", unpaid: 10_000, dueKey: "2026-12-10", daysOverdue: 12 });
const lead = (n: string) => ({ leadId: `L${n}`, assignedToId: "nayana", deletedAt: null, contactId: `C${n}` });

beforeEach(() => {
  vi.clearAllMocks();
  const ids = ["i1", "i2", "i3", "i4", "i5"];
  steps.loadPaymentSteps.mockResolvedValue({ steps: [] });
  steps.overdueSteps.mockReturnValue(ids.map(step));
  db.invoice.findMany.mockResolvedValue(ids.map((id) => ({ id, salesQuotationId: null, bookingId: null })));
  db.payment.groupBy.mockResolvedValue([]);
  db.activityLog.groupBy.mockImplementation(async (args: { where: { entityType: { in: string[] } } }) =>
    args.where.entityType.in.includes("Lead") ? [{ entityId: "L3", _max: { createdAt: at("2026-12-21T05:00:00Z") } }] : [],
  );
  db.crmNote.groupBy.mockResolvedValue([]);
  db.callLog.groupBy.mockResolvedValue([{ contactId: "C1", _max: { createdAt: at("2026-12-20T05:00:00Z") } }]);
  db.communication.groupBy.mockResolvedValue([{ contactId: "C2", _max: { createdAt: at("2026-12-21T09:00:00Z") } }]);
  links.invoiceLeads.mockResolvedValue(new Map([["i1", lead("1")], ["i2", lead("2")], ["i3", lead("3")], ["i4", lead("4")]]));
  people.activeUserIds.mockResolvedValue(new Set(["nayana"]));
  people.financeUserId.mockResolvedValue("finance");
  people.loadSalesHead.mockResolvedValue(null);
});

describe("overdue_no_followup", () => {
  it("a recent call, outbound message or lead activity (read live, by contact / lead) restarts the 3 quiet days", async () => {
    const { candidates } = await overdueNoFollowup.find(NOW);
    // i1: call 20 Dec, i2: WhatsApp 21 Dec, i3: lead activity 21 Dec → still quiet-period. i4 nothing, i5 no lead → Finance.
    expect(candidates.map((c) => [c.recordId, c.ownerUserId])).toEqual([["i4", "nayana"], ["i5", "finance"]]);
    expect(candidates[0].since).toEqual(at("2026-12-13T18:30:00Z"));
    expect(db.communication.groupBy.mock.calls[0][0].where).toEqual({ contactId: { in: ["C1", "C2", "C3", "C4"] }, direction: "OUTBOUND" });
    expect(db.callLog.groupBy.mock.calls[0][0].where).toEqual({ contactId: { in: ["C1", "C2", "C3", "C4"] } });
  });

  it("a follow-up older than 3 days does not hold it back; since = 3 days after it", async () => {
    db.callLog.groupBy.mockResolvedValue([{ contactId: "C1", _max: { createdAt: at("2026-12-15T05:00:00Z") } }]);
    const { candidates } = await overdueNoFollowup.find(NOW);
    expect(candidates.find((c) => c.recordId === "i1")?.since).toEqual(at("2026-12-18T05:00:00Z"));
  });

  it("nobody to own one = skipped (kept open)", async () => {
    people.financeUserId.mockResolvedValue(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await overdueNoFollowup.find(NOW);
    expect(out.skippedRecordIds).toEqual(["i5"]);
    expect(out.candidates.map((c) => c.recordId)).toEqual(["i4"]);
    warn.mockRestore();
  });
});
