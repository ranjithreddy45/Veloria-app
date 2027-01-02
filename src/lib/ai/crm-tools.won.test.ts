import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The assistant's "won" answers go by the closing day: a lead that came in in
// September and closed in December is a December win.

const db = vi.hoisted(() => ({
  lead: { findMany: vi.fn(), groupBy: vi.fn() },
  deal: { findMany: vi.fn(), aggregate: vi.fn() },
  pipelineStage: { findMany: vi.fn() },
  booking: { findMany: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("./openai-client", () => ({ chatCompletionWithSystem: vi.fn() }));
vi.mock("./system-prompt", () => ({ buildEmailSystemPrompt: vi.fn() }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/fix-list/checks/lead-payments.server", () => ({ leadsWithPayment: async () => new Map() }));

import { executeCRMTool } from "./crm-tools";

const lead = {
  id: "lead-1", title: "Wedding", status: "WON", source: "WEBSITE", contact: { firstName: "A", lastName: "B" },
  estimatedValue: 1, bookingValue: 2, score: 0, createdAt: new Date("2026-09-10T06:00:00Z"),
  closedOn: new Date("2026-12-05T06:30:00Z"), wonAt: null, eventDate: null,
};
const run = async (tool: string, args: Record<string, unknown>) => JSON.parse(await executeCRMTool(tool, args, { userId: "u1", userName: "Test Person", role: "SUPER_ADMIN" }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T20:00:00Z")); // 1:30 AM on 1 January 2027 in India
  db.lead.findMany.mockResolvedValue([lead]);
  db.lead.groupBy.mockResolvedValue([{ status: "WON", _count: { _all: 40 } }]);
  db.deal.findMany.mockResolvedValue([]);
  db.deal.aggregate.mockResolvedValue({ _count: { _all: 40 }, _sum: { value: 900 } });
  db.booking.findMany.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe("won questions to the assistant", () => {
  it("WON leads are picked by the closing day, with a full count and the day shown", async () => {
    const res = await run("getLeadsData", { status: "WON", dateRange: "last_month" });
    expect(db.lead.groupBy.mock.calls[0][0].where).toEqual({ deletedAt: null, status: "WON", id: { in: ["lead-1"] } });
    expect(res).toMatchObject({ count: 40, leads: [{ createdAt: "2026-09-10", closedOn: "2026-12-05" }] });
    await run("getLeadsData", { status: "WON", dateRange: "this_month" });
    expect(db.lead.groupBy.mock.calls[1][0].where.id).toEqual({ in: [] });
  });

  it("other leads still go by the day they came in, in India months", async () => {
    await run("getLeadsData", { dateRange: "last_month" });
    expect(db.lead.groupBy.mock.calls[0][0].where).toEqual({
      deletedAt: null,
      createdAt: { gte: new Date("2026-11-30T18:30:00Z"), lte: new Date("2026-12-31T18:29:59.999Z") },
    });
  });

  it("a won stage uses the closing day and totals every deal, not the 25 listed", async () => {
    db.pipelineStage.findMany.mockResolvedValue([{ id: "s-won", isWonStage: true }]);
    const res = await run("getDealsData", { stage: "Won", dateRange: "last_month" });
    expect(db.deal.aggregate.mock.calls[0][0].where).toEqual({
      stageId: { in: ["s-won"] },
      lead: { deletedAt: null, status: "WON", id: { in: ["lead-1"] } },
    });
    expect(res).toMatchObject({ count: 40, pipelineTotal: 900 });
  });

  it("an open stage still goes by the day the deal was opened", async () => {
    db.pipelineStage.findMany.mockResolvedValue([{ id: "s-1", isWonStage: false }]);
    await run("getDealsData", { stage: "Quote", dateRange: "this_month" });
    expect(db.deal.aggregate.mock.calls[0][0].where).toMatchObject({ lead: { deletedAt: null }, createdAt: { gte: new Date("2026-12-31T18:30:00Z") } });
  });

  it("bookings are matched on the plain event day", async () => {
    await run("getBookingsData", { dateRange: "last_month" });
    expect(db.booking.findMany.mock.calls[0][0].where.date).toEqual({ gte: new Date("2026-12-01T00:00:00Z"), lte: new Date("2026-12-31T00:00:00Z") });
  });
});
