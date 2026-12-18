import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  leadHistory: { createMany: vi.fn() },
  lead: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
}));
const notifyMock = vi.hoisted(() => vi.fn());

vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "head", name: "Head", role: "SALES_HEAD" } })) }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/crm/lead-status", () => ({ guardLeadStatusChangeMany: vi.fn() }));
vi.mock("@/lib/crm/lead-assigned-notify", () => ({ scheduleLeadsAssignedNotify: notifyMock }));

import { guardLeadStatusChangeMany } from "@/lib/crm/lead-status";
import { bulkAssignLeads, bulkChangeLeadStatus, bulkUpdateLeads } from "./bulk.actions";

describe("bulk assignment notifies the new owner once, for leads that changed hands", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ id: "rep", role: "SALES_EXEC", isActive: true });
    db.user.findMany.mockResolvedValue([{ id: "rep", name: "Rep", email: "rep@x" }, { id: "old", name: "Old", email: "old@x" }]);
    // Every lead a guarded write names is still with the owner that was read.
    db.lead.updateMany.mockImplementation(async ({ where }) => ({
      count: where.OR ? where.OR.reduce((n: number, o: { id: { in: string[] } }) => n + o.id.in.length, 0) : where.id.in.length,
    }));
  });

  it("bulkAssignLeads: one batched notice, only for leads the rep did not already own", async () => {
    db.lead.findMany.mockResolvedValue([
      { id: "l1", assignedToId: null, deletedAt: null },
      { id: "l2", assignedToId: "rep", deletedAt: null },
      { id: "l3", assignedToId: "old", deletedAt: null },
    ]);
    const res = await bulkAssignLeads({ ids: ["l1", "l2", "l3"], assignedToId: "rep" });
    expect(res.success).toBe(true);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith({ leadIds: ["l1", "l3"], assigneeId: "rep", assignedById: "head" });
    // Only those two are written, each only while its owner is the one that was
    // read. l2 already had this owner: writing it again could undo a colleague.
    expect(db.lead.updateMany.mock.calls).toEqual([
      [
        {
          where: { OR: [{ id: { in: ["l1"] }, assignedToId: null }, { id: { in: ["l3"] }, assignedToId: "old" }] },
          data: { assignedToId: "rep", assignedAt: expect.any(Date) },
        },
      ],
    ]);
    expect(db.leadHistory.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ leadId: "l1", field: "OWNER", fromValue: null, toValue: "rep", toLabel: "Rep", actorId: "head", actorName: "Head", via: "bulk" }),
      expect.objectContaining({ leadId: "l3", field: "OWNER", fromValue: "old", fromLabel: "Old", toValue: "rep" }),
    ]);
    expect(res).toEqual({ success: true, data: { count: 3 } });
  });

  it("a lead a colleague moves in between is read again, so its real previous owner is recorded", async () => {
    db.lead.findMany
      .mockResolvedValueOnce([
        { id: "l1", assignedToId: null, deletedAt: null },
        { id: "l2", assignedToId: null, deletedAt: null },
      ])
      .mockResolvedValueOnce([{ id: "l1" }]) // the ones that did move
      .mockResolvedValueOnce([{ id: "l2", assignedToId: "old", deletedAt: null }]);
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });

    expect(await bulkAssignLeads({ ids: ["l1", "l2"], assignedToId: "rep" })).toEqual({ success: true, data: { count: 2 } });
    expect(db.lead.updateMany.mock.calls[1][0].where).toEqual({ OR: [{ id: { in: ["l2"] }, assignedToId: "old" }] });
    expect(db.leadHistory.createMany).toHaveBeenCalledTimes(1);
    expect(
      db.leadHistory.createMany.mock.calls[0][0].data.map((r: Record<string, unknown>) => [r.leadId, r.fromValue, r.toValue]),
    ).toEqual([["l1", null, "rep"], ["l2", "old", "rep"]]);
    expect(notifyMock).toHaveBeenCalledWith({ leadIds: ["l1", "l2"], assigneeId: "rep", assignedById: "head" });
  });

  it("leads already taken are recorded even when a later step fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    db.lead.findMany
      .mockResolvedValueOnce([
        { id: "l1", assignedToId: null, deletedAt: null },
        { id: "l2", assignedToId: null, deletedAt: null },
      ])
      .mockResolvedValueOnce([{ id: "l1" }])
      .mockRejectedValueOnce(new Error("db"));
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    expect((await bulkAssignLeads({ ids: ["l1", "l2"], assignedToId: "rep" })).success).toBe(false);
    expect(db.leadHistory.createMany.mock.calls[0][0].data).toEqual([expect.objectContaining({ leadId: "l1", toValue: "rep" })]);
    spy.mockRestore();
  });

  it("a lead in Trash is recorded but not announced", async () => {
    db.lead.findMany.mockResolvedValue([{ id: "l1", assignedToId: null, deletedAt: new Date() }]);
    await bulkAssignLeads({ ids: ["l1"], assignedToId: "rep" });
    expect(db.leadHistory.createMany).toHaveBeenCalledTimes(1);
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("a history failure does not turn a finished assignment into an error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    db.lead.findMany.mockResolvedValue([{ id: "l1", assignedToId: null, deletedAt: null }]);
    db.leadHistory.createMany.mockRejectedValueOnce(new Error("down"));
    expect((await bulkAssignLeads({ ids: ["l1"], assignedToId: "rep" })).success).toBe(true);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("bulkChangeLeadStatus records each lead's own previous status, even if it stops half way", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(guardLeadStatusChangeMany).mockResolvedValue({
      allowed: [
        { id: "l1", from: "NEW", stamps: {} },
        { id: "l2", from: "CONTACTED", stamps: {} }, // already there: no row
        { id: "l3", from: "LOST", stamps: {} },
      ],
      blocked: [],
    });
    db.lead.update.mockResolvedValue({});
    await bulkChangeLeadStatus({ ids: ["l1", "l2", "l3"], status: "CONTACTED" });
    const rows = () => db.leadHistory.createMany.mock.calls.at(-1)![0].data.map((r: Record<string, unknown>) => [r.leadId, r.fromValue, r.toValue]);
    expect(rows()).toEqual([["l1", "NEW", "CONTACTED"], ["l3", "LOST", "CONTACTED"]]);

    db.lead.update.mockReset().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("db"));
    expect((await bulkChangeLeadStatus({ ids: ["l1", "l2", "l3"], status: "CONTACTED" })).success).toBe(false);
    expect(rows()).toEqual([["l1", "NEW", "CONTACTED"]]);
    spy.mockRestore();
  });

  it("bulkAssignLeads: nothing to say when the rep already owned them all", async () => {
    db.lead.findMany.mockResolvedValue([{ id: "l1", assignedToId: "rep", deletedAt: null }]);
    await bulkAssignLeads({ ids: ["l1"], assignedToId: "rep" });
    expect(notifyMock).not.toHaveBeenCalled();
    expect(db.leadHistory.createMany).not.toHaveBeenCalled();
  });

  it("bulkUpdateLeads with an owner notifies; without one it does not", async () => {
    db.lead.findMany.mockResolvedValue([
      { id: "l1", assignedToId: "rep", deletedAt: null },
      { id: "l2", assignedToId: "old", deletedAt: null },
    ]);
    await bulkUpdateLeads({ ids: ["l1", "l2"], data: { assignedToId: "rep" } });
    expect(notifyMock).toHaveBeenCalledWith({ leadIds: ["l2"], assigneeId: "rep", assignedById: "head" });
    notifyMock.mockClear();
    await bulkUpdateLeads({ ids: ["l1"], data: { source: "WEBSITE" } } as never);
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("bulkUpdateLeads with an owner and a source writes the owner only once, guarded", async () => {
    db.lead.findMany.mockResolvedValue([
      { id: "l1", assignedToId: "rep", deletedAt: null },
      { id: "l2", assignedToId: "old", deletedAt: null },
    ]);
    const res = await bulkUpdateLeads({ ids: ["l1", "l2"], data: { assignedToId: "rep", source: "WEBSITE" } });
    expect(res).toEqual({ success: true, data: { count: 2 } });
    expect(db.lead.updateMany.mock.calls.map(([c]) => c)).toEqual([
      { where: { OR: [{ id: { in: ["l2"] }, assignedToId: "old" }] }, data: { assignedToId: "rep", assignedAt: expect.any(Date) } },
      { where: { id: { in: ["l1", "l2"] } }, data: { source: "WEBSITE" } },
    ]);
  });

  it("bulkUpdateLeads refuses an empty owner before writing anything", async () => {
    const res = await bulkUpdateLeads({ ids: ["l1"], data: { assignedToId: "", source: "WEBSITE", status: "CONTACTED" } });
    expect(res).toEqual({ success: false, error: "Failed to update leads" });
    expect(db.lead.updateMany).not.toHaveBeenCalled();
    expect(db.lead.update).not.toHaveBeenCalled();
    expect(db.leadHistory.createMany).not.toHaveBeenCalled();
  });
});
