import { beforeEach, describe, expect, it, vi } from "vitest";

// CallVibe is told the event's India day, whichever way the day was saved.

const db = vi.hoisted(() => ({ contact: { findFirst: vi.fn(), updateMany: vi.fn() } }));
const api = vi.hoisted(() => ({ upsertLeadByPhone: vi.fn(), addLeadNote: vi.fn(), listAgentNames: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("./write-client", async (original) => ({ ...(await original<typeof import("./write-client")>()), ...api }));

import { pushContact } from "./push";

const config = { creds: {}, pushDefaultAssignee: null, pushCallingList: null } as unknown as Parameters<typeof pushContact>[1];

const pushWith = (eventDate: Date | null) => {
  db.contact.findFirst.mockResolvedValue({
    id: "c1", firstName: "Asha", lastName: "Rao", email: null, phone: "+919006612345", callvibePushedPhone: null, callvibeNotedPhone: null,
    leads: [{ id: "l1", title: "Rao wedding", status: "NEW", eventType: null, eventDate, guestCount: null, followUpDate: null, description: null, assignedTo: null }],
  });
  return pushContact("c1", config);
};

beforeEach(() => {
  vi.resetAllMocks();
  api.upsertLeadByPhone.mockResolvedValue({ ok: true, status: 200, data: { leadId: "cv1" } });
  api.addLeadNote.mockResolvedValue({ ok: true, status: 200, data: {} });
  api.listAgentNames.mockResolvedValue({ ok: true, status: 200, data: null });
});

describe("pushContact: the event day", () => {
  it.each([
    ["India midnight (typed by staff)", new Date("2027-02-13T18:30:00Z")],
    ["UTC midnight (from a form)", new Date("2027-02-14T00:00:00Z")],
  ])("saved at %s", async (_label, eventDate) => {
    expect(await pushWith(eventDate)).toMatchObject({ ok: true });
    expect(api.upsertLeadByPhone.mock.calls[0][2].customFields.event_date).toBe("2027-02-14");
    expect(api.addLeadNote.mock.calls[0][2]).toBe("Veloria enquiry: Rao wedding · Date: 2027-02-14");
  });

  it("no event date stays empty", async () => {
    expect(await pushWith(null)).toMatchObject({ ok: true });
    expect(api.upsertLeadByPhone.mock.calls[0][2].customFields.event_date).toBeNull();
  });
});
