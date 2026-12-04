import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  contact: { findUnique: vi.fn() },
  communication: { create: vi.fn() },
  callLog: { create: vi.fn() },
  task: { create: vi.fn() },
}));
const stampMock = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "rep", role: "SALES_EXEC" } })) }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/lead-pipeline", () => ({ stampLeadResponded: stampMock }));
vi.mock("@/lib/crm/lead-filters", () => ({ canViewLead: () => true }));
vi.mock("@/lib/crm/lead-viewer", () => ({ leadViewer: vi.fn() }));
vi.mock("@/lib/crm/call-insights", () => ({ summariseLeadCalls: vi.fn() }));

import { logCall } from "./call.actions";

type Disposition = "COMPLETED" | "NO_ANSWER" | "BUSY" | "VOICEMAIL" | "WRONG_NUMBER" | "CALLBACK_REQUESTED";

const input = (disposition: Disposition, direction: "INBOUND" | "OUTBOUND" = "OUTBOUND") => ({
  contactId: "c1", direction, disposition, durationSeconds: 0, tags: [],
});

describe("/crm/calls Log Call stops the SLA clock only when the customer was reached", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.contact.findUnique.mockResolvedValue({ id: "c1", firstName: "A", lastName: "B" });
    db.communication.create.mockResolvedValue({ id: "comm1" });
    db.callLog.create.mockResolvedValue({ id: "cl1" });
  });

  it.each(["COMPLETED", "CALLBACK_REQUESTED"] as const)("outbound %s stamps first response", async (d) => {
    const res = await logCall(input(d));
    expect(res.success).toBe(true);
    expect(stampMock).toHaveBeenCalledWith("c1");
  });

  it.each(["NO_ANSWER", "BUSY", "VOICEMAIL", "WRONG_NUMBER"] as const)("outbound %s is saved but the clock keeps running", async (d) => {
    const res = await logCall(input(d));
    expect(res.success).toBe(true);
    expect(db.callLog.create).toHaveBeenCalled();
    expect(stampMock).not.toHaveBeenCalled();
  });

  it("an inbound call never stamps first response", async () => {
    await logCall(input("COMPLETED", "INBOUND"));
    expect(stampMock).not.toHaveBeenCalled();
  });

  it("rejects a call with no disposition", async () => {
    const res = await logCall({ ...input("COMPLETED"), disposition: undefined as unknown as Disposition });
    expect(res.success).toBe(false);
    expect(db.callLog.create).not.toHaveBeenCalled();
  });
});
