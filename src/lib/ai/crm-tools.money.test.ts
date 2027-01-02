import { beforeEach, describe, expect, it, vi } from "vitest";

// The assistant's pipeline and collections figures must be the Pipeline page's
// and the Collections page's own, and nobody may learn more about collections
// here than that page shows them.

const db = vi.hoisted(() => ({ pipelineStage: { findMany: vi.fn() } }));
const loadCollections = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("./openai-client", () => ({ chatCompletionWithSystem: vi.fn() }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/finance/collections.server", () => ({ loadCollections }));

import { assistantTools, executeCRMTool } from "./crm-tools";

const ctx = { userId: "u1", userName: "Test Person", role: "SALES_EXEC", claims: { permsAdd: ["finance:read"] } };
const run = async (tool: string, c?: typeof ctx) => JSON.parse(await executeCRMTool(tool, {}, c));

beforeEach(() => vi.clearAllMocks());

describe("getPipelineSummary", () => {
  const stage = (name: string, kind: "open" | "won" | "lost", values: number[]) => ({
    name,
    isWonStage: kind === "won",
    isLostStage: kind === "lost",
    deals: values.map((value) => ({ value, probability: 50 })),
  });

  it("leaves out deals of deleted leads", async () => {
    db.pipelineStage.findMany.mockResolvedValue([]);
    await run("getPipelineSummary", ctx);
    expect(db.pipelineStage.findMany.mock.calls[0][0].include.deals.where).toEqual({ lead: { deletedAt: null } });
  });

  it("gives the total, and open, won and lost apart", async () => {
    db.pipelineStage.findMany.mockResolvedValue([
      stage("New Inquiry", "open", [100, 200]),
      stage("Quote Sent", "open", []),
      stage("Event Executed", "won", [1000]),
      stage("Closed Lost", "lost", [40]),
      stage("Cancelled", "lost", [60]),
    ]);
    const out = await run("getPipelineSummary", ctx);
    expect(out.total).toEqual({ dealCount: 5, totalValue: 1400 });
    expect(out.open).toEqual({ dealCount: 2, totalValue: 300 });
    expect(out.won).toEqual({ dealCount: 1, totalValue: 1000 });
    expect(out.lost).toEqual({ dealCount: 2, totalValue: 100 });
    expect(out.stages[0]).toEqual({ stageName: "New Inquiry", dealCount: 2, totalValue: 300, avgProbability: 50 });
    expect(out.stages[1].avgProbability).toBe(0);
  });
});

describe("getCollectionsSummary", () => {
  const owed = (n: number) => ({
    invoiceId: `i${n}`, invoiceNumber: `INV-${n}`, customer: `Customer ${n}`, ownerId: "u1", venueId: "v1",
    unpaid: 1000 - n, overdue: 0, nextDueKey: "2027-01-10", eventKey: "2027-02-01", eventOver: false,
    ownerName: "Test Person", venueName: "Hall",
  });
  const page = {
    todayKey: "2027-01-02", scope: "own", collectedMonth: 500, collectedToday: 50,
    summary: { outstanding: 9000, outstandingInvoices: 12, overdue: 3000, overdueSteps: 4, overdueAfterEvent: 700, dueNext7: 100, dueNext30: 900 },
    people: [{ key: "u1", name: "Test Person", outstanding: 9000, overdue: 3000 }],
    owed: Array.from({ length: 12 }, (_, n) => owed(n)),
  };

  it("is offered while the assistant is read-only", () => {
    const names = assistantTools(ctx).map((t) => (t.type === "function" ? t.function.name : ""));
    expect(names).toContain("getCollectionsSummary");
  });

  it("asks the Collections page's loader as the signed-in person, with their own permission changes", async () => {
    loadCollections.mockResolvedValue(page);
    await run("getCollectionsSummary", ctx);
    expect(loadCollections).toHaveBeenCalledWith({ id: "u1", role: "SALES_EXEC", permsAdd: ["finance:read"] });
  });

  it("passes the page's figures on, listing only the ten largest", async () => {
    loadCollections.mockResolvedValue(page);
    const out = await run("getCollectionsSummary", ctx);
    expect(out).toMatchObject({ scope: "own", stillToCollect: 9000, bookingsWithMoneyOwed: 12, overdue: 3000, overduePayments: 4, collectedThisMonth: 500 });
    expect(out.mostOwed).toHaveLength(10);
    expect(out.mostOwed[0]).toMatchObject({ customer: "Customer 0", stillToCollect: 1000, salesperson: "Test Person" });
  });

  it("tells someone without access nothing but that", async () => {
    loadCollections.mockResolvedValue(null);
    expect(Object.keys(await run("getCollectionsSummary", ctx))).toEqual(["error"]);
  });

  it("gives nothing when it does not know who is asking", async () => {
    expect((await run("getCollectionsSummary")).error).toMatch(/access/);
    expect(loadCollections).not.toHaveBeenCalled();
  });
});
