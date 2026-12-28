import { beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// What updateLeadStatus, updateLead and convertLeadToDeal write to the lead's
// history: the path the caller named, and the value the lead had inside the
// transaction rather than the one read before it.
// ============================================================

const h = vi.hoisted(() => ({
  db: { lead: { findFirst: vi.fn() }, user: { findUnique: vi.fn() }, $transaction: vi.fn() },
  tx: {
    lead: { findUnique: vi.fn(), update: vi.fn() },
    deal: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    pipelineStage: { findFirst: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
    leadHistory: { createMany: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "head", name: "Head", role: "SALES_HEAD" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/sales-ops/access.server", () => ({ salesAccountabilityOn: async () => false }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/crm/lead-viewer", () => ({ leadViewer: async () => ({}), canViewLeadAsync: async () => true, canChangeLeadAsync: async () => true, NOT_YOUR_LEAD: "not yours" }));
vi.mock("@/lib/crm/lead-assigned-notify", () => ({ scheduleLeadsAssignedNotify: vi.fn() }));

import { convertLeadToDeal, updateLead, updateLeadStatus } from "./lead.actions";

const existing = {
  id: "l1", title: "Rao wedding", status: "NEW", assignedToId: "old", source: "WEBSITE", createdAt: new Date("2026-12-01"),
  eventDate: new Date("2027-02-01"), guestCount: 300, eventType: "WEDDING", estimatedValue: null, bookingValue: null,
  followUpDate: new Date("2026-12-20"), qualifiedAt: null, wonAt: null, leadQuality: null, deal: null,
};
const rows = () => h.tx.leadHistory.createMany.mock.calls.flatMap(([a]) => a.data);

beforeEach(() => {
  vi.resetAllMocks();
  h.db.lead.findFirst.mockResolvedValue(existing);
  h.db.user.findUnique.mockResolvedValue({ id: "asha", role: "SALES_EXEC", isActive: true });
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.tx) => unknown) => fn(h.tx));
  // A colleague moved the lead on after the first read.
  h.tx.lead.findUnique.mockResolvedValue({ status: "CONTACTED", assignedToId: "ravi" });
  h.tx.lead.update.mockResolvedValue({ ...existing });
  h.tx.deal.findUnique.mockResolvedValue({ id: "d1" });
  h.tx.pipelineStage.findMany.mockResolvedValue([]);
  h.tx.user.findMany.mockResolvedValue([]);
});

describe("the path and the previous value in a lead's history", () => {
  it("updateLeadStatus: the path the caller names, the lead page otherwise", async () => {
    expect((await updateLeadStatus("l1", "PROPOSAL_SENT", undefined, "quotation")).success).toBe(true);
    expect((await updateLeadStatus("l1", "PROPOSAL_SENT")).success).toBe(true);
    expect((await updateLeadStatus("l1", "PROPOSAL_SENT", undefined, "stranded_leads" as never)).success).toBe(true);
    expect(rows().map((r) => r.via)).toEqual(["quotation", "lead_page", "lead_page"]);
    expect(rows()[0]).toMatchObject({ leadId: "l1", field: "STATUS", fromValue: "CONTACTED", toValue: "PROPOSAL_SENT", actorId: "head" });
  });

  it("updateLead: an owner changed from the WhatsApp inbox says so", async () => {
    expect((await updateLead("l1", { assignedToId: "asha" }, "whatsapp_inbox")).success).toBe(true);
    expect(rows()).toEqual([expect.objectContaining({ field: "OWNER", fromValue: "ravi", toValue: "asha", via: "whatsapp_inbox" })]);
  });

  it("convertLeadToDeal: records the status the lead has now, not the one read earlier", async () => {
    expect(await convertLeadToDeal("l1")).toMatchObject({ success: true, data: { dealId: "d1" } });
    expect(rows()).toEqual([
      expect.objectContaining({ field: "STATUS", fromValue: "CONTACTED", toValue: "QUALIFIED", via: "convert_to_deal" }),
    ]);
  });
});
