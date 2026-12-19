import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  order: [] as string[],
  role: "SALES_EXEC",
  lead: null as Record<string, unknown> | null,
  canView: true,
  updateLead: vi.fn(),
  addCrmNote: vi.fn(),
  updateLeadStatus: vi.fn(),
}));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "rep", role: m.role } })) }));
vi.mock("@/lib/prisma", () => ({ prisma: { lead: { findFirst: vi.fn(async () => m.lead) } } }));
vi.mock("@/lib/crm/lead-viewer", () => ({ leadViewer: vi.fn(async (u: unknown) => u), canChangeLeadAsync: vi.fn(async () => m.canView), NOT_YOUR_LEAD: "not yours" }));
vi.mock("@/lib/crm/lead-queue.server", () => ({ leadCampaignOptions: vi.fn(), leadQueueIds: vi.fn(), loadLeadQueue: vi.fn() }));
vi.mock("@/actions/export.actions", () => ({ exportLeads: vi.fn() }));
vi.mock("@/actions/lead.actions", () => ({ updateLead: m.updateLead, updateLeadStatus: m.updateLeadStatus }));
vi.mock("@/actions/crm-note.actions", () => ({ addCrmNote: m.addCrmNote }));

import { saveAfterCall } from "./lead-queue.actions";

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
const save = (over: Record<string, unknown> = {}) =>
  saveAfterCall({ leadId: "l1", outcome: "CONNECTED", nextAt: tomorrow(), ...over } as Parameters<typeof saveAfterCall>[0]);
const nothingSaved = () => {
  for (const f of [m.updateLead, m.addCrmNote, m.updateLeadStatus]) expect(f).not.toHaveBeenCalled();
};

describe("saving the after-call form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.order = [];
    m.role = "SALES_EXEC";
    m.canView = true;
    m.lead = { id: "l1", status: "NEW", assignedToId: "rep" };
    m.updateLead.mockImplementation(async () => (m.order.push("follow-up"), { success: true }));
    m.addCrmNote.mockImplementation(async () => (m.order.push("call"), { success: true, data: { id: "n" } }));
    m.updateLeadStatus.mockImplementation(async () => (m.order.push("status"), { success: true }));
  });

  it("saves the follow-up, then the call, then the status", async () => {
    expect(await save()).toEqual({ success: true, data: { warning: null } });
    expect(m.order).toEqual(["follow-up", "call", "status"]);
    expect(m.addCrmNote).toHaveBeenCalledWith({ leadId: "l1", kind: "CALL", body: "Connected", callOutcome: "CONNECTED" });
    expect(m.updateLeadStatus).toHaveBeenCalledWith("l1", "CONTACTED");
  });
  it("keeps the note that was typed and leaves a later status alone", async () => {
    m.lead = { id: "l1", status: "QUALIFIED" };
    await save({ note: "  Wants a visit " });
    expect(m.addCrmNote.mock.calls[0][0].body).toBe("Wants a visit");
    expect(m.updateLeadStatus).not.toHaveBeenCalled();
  });
  it("a failed follow-up saves nothing else, so trying again can't log the call twice", async () => {
    m.updateLead.mockResolvedValue({ success: false, error: "no" });
    expect(await save()).toEqual({ success: false, error: "no" });
    expect(m.addCrmNote).not.toHaveBeenCalled();
  });
  it("a refused status still keeps the call, and says so", async () => {
    m.updateLeadStatus.mockResolvedValue({ success: false, error: "why" });
    expect(await save()).toEqual({ success: true, data: { warning: "The status was not changed: why" } });
  });
  it.each([
    ["no outcome", { outcome: "" }],
    ["a made-up outcome", { outcome: "MAYBE" }],
    ["a past time", { nextAt: "2020-01-01T00:00:00Z" }],
    ["no time", { nextAt: "" }],
  ])("refuses %s", async (_, over) => {
    expect((await save(over)).success).toBe(false);
    nothingSaved();
  });
  it("refuses someone else's lead, a missing one, a closed one, and a role that can't update", async () => {
    m.canView = false;
    expect(await save()).toEqual({ success: false, error: "not yours" });
    m.canView = true;
    m.lead = null;
    expect(await save()).toEqual({ success: false, error: "Lead not found" });
    m.lead = { id: "l1", status: "WON" };
    expect((await save()).success).toBe(false);
    m.role = "EVENT_COORDINATOR";
    m.lead = { id: "l1", status: "NEW" };
    expect((await save()).success).toBe(false);
    nothingSaved();
  });
});
