import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  auth: vi.fn(async () => ({ user: { id: "rishav", role: "SALES_EXEC" } })),
  findFirst: vi.fn(),
  update: vi.fn(async () => ({})),
  updateLeadStatus: vi.fn(),
  canView: vi.fn(() => true),
}));

vi.mock("@/../auth", () => ({ auth: m.auth }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/prisma", () => ({ prisma: { lead: { findFirst: m.findFirst, update: m.update } } }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/marketing/click-id", () => ({ leadHasClickId: vi.fn(async () => true) }));
vi.mock("@/lib/crm/lead-filters", () => ({ canViewLead: m.canView }));
vi.mock("@/lib/crm/lead-viewer", () => ({
  leadViewer: vi.fn(async () => ({ id: "rishav", role: "SALES_EXEC", salesTeam: null })),
  canChangeLeadAsync: vi.fn(async () => m.canView()),
  NOT_YOUR_LEAD: "not yours",
}));
vi.mock("@/actions/lead.actions", () => ({ updateLeadStatus: m.updateLeadStatus }));

import { setLeadQuality } from "./lead-quality.actions";

const lead = (status: string) => ({ id: "megha", status, assignedToId: "rishav", salesTeam: "WEDDING" });

describe("setLeadQuality → status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.canView.mockReturnValue(true);
  });

  it("Qualified quality moves a Contacted lead to Status Qualified", async () => {
    m.findFirst.mockResolvedValue(lead("CONTACTED"));
    m.updateLeadStatus.mockResolvedValue({ success: true, data: {} });
    const res = await setLeadQuality("megha", "QUALIFIED");
    expect(res).toMatchObject({ success: true, statusMoved: true, statusNote: null });
    expect(m.updateLeadStatus).toHaveBeenCalledWith("megha", "QUALIFIED");
  });

  it("saves the quality and explains when the facts are missing", async () => {
    m.findFirst.mockResolvedValue(lead("NEW"));
    m.updateLeadStatus.mockResolvedValue({ success: false, error: "Before marking this lead Qualified, add event date." });
    const res = await setLeadQuality("megha", "QUALIFIED");
    expect(m.update).toHaveBeenCalled();
    expect(res).toMatchObject({ success: true, statusMoved: false, statusNote: "Before marking this lead Qualified, add event date." });
  });

  it("leaves later statuses alone", async () => {
    for (const s of ["QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON", "LOST"]) {
      m.findFirst.mockResolvedValue(lead(s));
      const res = await setLeadQuality("megha", "QUALIFIED");
      expect(res).toMatchObject({ success: true, statusMoved: false });
    }
    expect(m.updateLeadStatus).not.toHaveBeenCalled();
  });

  it("other qualities never touch the status", async () => {
    m.findFirst.mockResolvedValue(lead("CONTACTED"));
    await setLeadQuality("megha", "UNREVIEWED");
    await setLeadQuality("megha", "JUNK_OUT_OF_AREA");
    expect(m.updateLeadStatus).not.toHaveBeenCalled();
  });

  it("a lead that isn't theirs is refused and unchanged", async () => {
    m.findFirst.mockResolvedValue(lead("CONTACTED"));
    m.canView.mockReturnValue(false);
    const res = await setLeadQuality("megha", "QUALIFIED");
    expect(res).toMatchObject({ success: false, error: "not yours" });
    expect(m.update).not.toHaveBeenCalled();
  });
});
