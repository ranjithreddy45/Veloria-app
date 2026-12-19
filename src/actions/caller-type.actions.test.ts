import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const tx = {
    lead: { updateMany: vi.fn() },
    nonCustomerNumber: { upsert: vi.fn(), deleteMany: vi.fn() },
    task: { updateMany: vi.fn() },
    cadenceEnrollment: { updateMany: vi.fn() },
    leadHistory: { createMany: vi.fn() },
  };
  return {
    tx,
    db: {
      lead: { findFirst: vi.fn(), updateMany: vi.fn() },
      leadFirstResponse: { upsert: vi.fn() },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
    allowed: vi.fn(() => true),
    canView: vi.fn(async () => true),
    send: vi.fn(async () => ({ sent: true, messageId: "m1", error: null })),
    enrol: vi.fn(async () => 0),
    plan: vi.fn(),
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1", name: "Asha", role: "SALES_EXEC" } })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ hasPermission: h.allowed }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/crm/lead-viewer", () => ({ leadViewer: vi.fn(async () => ({})), canViewLeadAsync: h.canView, canChangeLeadAsync: h.canView, NOT_YOUR_LEAD: "not yours" }));
vi.mock("@/lib/crm/caller-welcome", () => ({ planCallerWelcome: h.plan }));
vi.mock("@/lib/lead-capture", () => ({ sendWelcomeWhatsApp: h.send }));
vi.mock("@/lib/lead-pipeline", () => ({ autoEnrollLeadIntoCadences: h.enrol }));
vi.mock("@/lib/crm/lead-welcome-email", () => ({ sendLeadWelcomeEmail: vi.fn() }));

import { markLeadCaller, undoNotCustomer } from "./caller-type.actions";

const lead = (over: Record<string, unknown> = {}) => ({
  id: "l1", contactId: "c1", source: "PHONE_INQUIRY", status: "CONTACTED", lostReason: null, createdAt: new Date(),
  contact: { id: "c1", firstName: "Ravi", lastName: "", phone: "+91 90000 00001", email: null },
  deal: null, quotes: [], salesQuotations: [], ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.allowed.mockReturnValue(true);
  h.canView.mockResolvedValue(true);
  h.db.lead.findFirst.mockResolvedValue(lead());
  h.db.lead.updateMany.mockResolvedValue({ count: 1 });
  h.tx.lead.updateMany.mockResolvedValue({ count: 1 });
  h.plan.mockResolvedValue({ send: true, templateName: "lead_welcome", phone: "+919000000001" });
});

describe("markLeadCaller", () => {
  it("customer: sends the welcome once and keeps the lead open", async () => {
    expect(await markLeadCaller("l1", "CUSTOMER")).toMatchObject({ success: true, welcome: "sent" });
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.tx.lead.updateMany).not.toHaveBeenCalled();
  });
  it("customer: the second of two people tapping at once sends nothing", async () => {
    h.db.lead.updateMany.mockResolvedValue({ count: 0 });
    expect(await markLeadCaller("l1", "CUSTOMER")).toMatchObject({ success: true, welcome: "none" });
    expect(h.send).not.toHaveBeenCalled();
  });
  it("vendor: closes and hides the lead, remembers the number, messages nobody", async () => {
    expect(await markLeadCaller("l1", "VENDOR")).toMatchObject({ success: true, welcome: "none" });
    expect(h.tx.lead.updateMany.mock.calls[0][0].data).toMatchObject({
      callerType: "VENDOR", callerPrevStatus: "CONTACTED", status: "LOST", lostReason: "Not a customer: Vendor", deletedAt: expect.any(Date),
    });
    expect(h.tx.nonCustomerNumber.upsert.mock.calls[0][0].create).toMatchObject({ phoneKey: "9000000001", kind: "VENDOR" });
    expect(h.tx.leadHistory.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ leadId: "l1", field: "STATUS", fromValue: "CONTACTED", toValue: "LOST", actorId: "u1", actorName: "Asha", via: "caller_type" }),
    ]);
    expect(h.send).not.toHaveBeenCalled();
  });
  it("refuses a lead with a quotation, a web lead, and someone without access", async () => {
    h.db.lead.findFirst.mockResolvedValueOnce(lead({ salesQuotations: [{ id: "q" }] }));
    expect((await markLeadCaller("l1", "STAFF")).success).toBe(false);
    h.db.lead.findFirst.mockResolvedValueOnce(lead({ source: "WEBSITE" }));
    expect((await markLeadCaller("l1", "STAFF")).success).toBe(false);
    h.canView.mockResolvedValueOnce(false);
    expect((await markLeadCaller("l1", "STAFF")).success).toBe(false);
    h.allowed.mockReturnValueOnce(false);
    expect((await markLeadCaller("l1", "STAFF")).success).toBe(false);
    expect(h.tx.lead.updateMany).not.toHaveBeenCalled();
  });
});

describe("undoNotCustomer", () => {
  it("puts the status, the number and the reminders back", async () => {
    const at = new Date("2026-12-18T09:00:00Z");
    h.db.lead.findFirst.mockResolvedValue(
      lead({ status: "LOST", lostReason: "Not a customer: Vendor", callerType: "VENDOR", callerTypeAt: at, callerPrevStatus: "CONTACTED" }),
    );
    expect(await undoNotCustomer("l1")).toEqual({ success: true });
    expect(h.tx.lead.updateMany.mock.calls[0][0].data).toMatchObject({ status: "CONTACTED", lostReason: null, deletedAt: null, callerType: null });
    expect(h.tx.nonCustomerNumber.deleteMany).toHaveBeenCalled();
    expect(h.tx.task.updateMany.mock.calls[0][0].where).toMatchObject({ completedAt: at });
    expect(h.tx.leadHistory.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ leadId: "l1", field: "STATUS", fromValue: "LOST", toValue: "CONTACTED", actorId: "u1", via: "caller_type_undo" }),
    ]);
  });
});
