import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A repeat enquiry is the same event when both dates fall on the same India
// day, whether the day was saved at UTC midnight (website and ad forms) or at
// India midnight (typed by staff).

const db = vi.hoisted(() => ({
  lead: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  contact: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  autoWelcomeConfig: { findUnique: vi.fn() },
  task: { create: vi.fn() },
  user: { findFirst: vi.fn(), findMany: vi.fn() },
  leadHistory: { createMany: vi.fn() },
}));

vi.mock("next/server", () => ({ after: (fn: () => void) => fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/lead-assigned-notify", () => ({ scheduleLeadsAssignedNotify: vi.fn() }));
vi.mock("@/lib/crm/lead-welcome-email", () => ({ sendLeadWelcomeEmail: vi.fn(async () => ({ sent: false })) }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/lead-scoring", () => ({ calculateLeadScore: () => 10 }));
vi.mock("@/lib/assignment/evaluate", () => ({ evaluateAssignmentRules: vi.fn(async () => "rep-1") }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: vi.fn(async () => ({ success: true })) }));
vi.mock("@/lib/lead-pipeline", () => ({ runLeadIntake: vi.fn(async () => {}), leadSlaDeadline: () => new Date("2099-01-01T00:00:00Z") }));
vi.mock("@/lib/attribution", () => ({ attachAttributionToLead: vi.fn() }));
vi.mock("@/lib/integrations/lead-sync", () => ({ syncLeadToWhatsAppProvider: vi.fn(async () => {}) }));
vi.mock("@/lib/integrations/callvibe/push", () => ({ scheduleAutoPushToCallVibe: vi.fn() }));
vi.mock("@/lib/privacy/consent", () => ({ recordConsent: vi.fn() }));

import { captureLeadFromExternal } from "./lead-capture";

const INDIA_MIDNIGHT = new Date("2027-02-13T18:30:00Z"); // 14 Feb, typed by staff
const UTC_MIDNIGHT = new Date("2027-02-14T00:00:00Z"); // 14 Feb, from a form

const enquire = (eventDate: string | undefined, saved: Date | null) => {
  db.lead.findFirst.mockResolvedValue({
    id: "open-1", status: "NEW", description: null, eventType: "Wedding", eventDate: saved,
    guestCount: null, preferredVenueId: null, salesTeam: "WEDDING", salesTeamManual: false,
  });
  return captureLeadFromExternal({ name: "Asha Rao", phone: "+919006612345", source: "website", eventType: "Wedding", eventDate });
};

beforeEach(() => {
  vi.clearAllMocks();
  db.contact.findMany.mockResolvedValue([{ id: "c1", firstName: "Asha", phone: "+919006612345", email: null, enquirySource: "DIRECT" }]);
  db.contact.update.mockResolvedValue({});
  db.lead.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "new-1", status: "NEW", ...data }));
  db.lead.update.mockResolvedValue({});
  db.autoWelcomeConfig.findUnique.mockResolvedValue(null);
  db.user.findFirst.mockResolvedValue({ id: "admin" });
  db.user.findMany.mockResolvedValue([]);
});
afterEach(() => void vi.useRealTimers());

describe("captureLeadFromExternal: the same event is the same India day", () => {
  it.each([
    ["a yyyy-mm-dd day onto a date staff typed", "2027-02-14", INDIA_MIDNIGHT],
    ["a full instant at India midnight onto a form date", "2027-02-13T18:30:00.000Z", UTC_MIDNIGHT],
    ["the same day saved the same way", "2027-02-14", UTC_MIDNIGHT],
    ["a blank incoming date", undefined, INDIA_MIDNIGHT],
    ["a date onto a lead that has none", "2027-02-14", null],
  ])("folds %s", async (_label, incoming, saved) => {
    expect(await enquire(incoming, saved)).toMatchObject({ success: true, leadId: "open-1", deduped: true });
    expect(db.lead.create).not.toHaveBeenCalled();
  });

  it.each([
    ["2027-02-13", INDIA_MIDNIGHT],
    ["2027-02-15", INDIA_MIDNIGHT],
    ["2027-02-13", UTC_MIDNIGHT],
  ])("a different day (%s) is its own lead", async (incoming, saved) => {
    expect(await enquire(incoming, saved)).toMatchObject({ success: true, leadId: "new-1" });
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it("a date nobody can read is still treated as another event, and does not throw here", async () => {
    await enquire("next winter", INDIA_MIDNIGHT);
    expect(db.lead.create).toHaveBeenCalledTimes(1);
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it("a date nobody can read still folds into a lead with no event date", async () => {
    expect(await enquire("next winter", null)).toMatchObject({ success: true, leadId: "open-1" });
  });

  it("writes India's day in the note", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-02T18:40:00Z"), toFake: ["Date"] }); // 00:10 on 3 Jan in India
    await enquire("2027-02-14", INDIA_MIDNIGHT);
    expect(db.lead.update.mock.calls[0][0].data.description).toBe("Re-enquired via website on 2027-01-03");
  });
});
