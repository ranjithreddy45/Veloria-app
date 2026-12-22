import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ lead: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const people = vi.hoisted(() => ({ loadSalesHead: vi.fn(), managementIds: vi.fn() }));
vi.mock("./people.server", () => people);

import { LEADS_KEPT_WITH_LEAVER, leadsOwnedByLeaver } from "./leads-owned-by-leaver.server";

const row = (id: string) => ({ id, title: "Wedding", assignedTo: { name: "Sanchaita" }, contact: { firstName: "Asha", lastName: null, company: null } });

beforeEach(() => {
  vi.clearAllMocks();
  people.loadSalesHead.mockResolvedValue({ id: "nickson", name: "Nickson" });
  people.managementIds.mockResolvedValue(["venkat"]);
  db.lead.findMany.mockResolvedValue([row("l1"), row("l2")]);
});

describe("leads_owned_by_leaver", () => {
  it("never reports the leavers whose leads the owner decided must stay (19 Dec)", async () => {
    await leadsOwnedByLeaver.find(new Date());
    const where = db.lead.findMany.mock.calls[0][0].where;
    expect(where.assignedToId).toEqual({ notIn: [...LEADS_KEPT_WITH_LEAVER] });
    expect(where.assignedTo).toEqual({ isActive: false });
    expect(LEADS_KEPT_WITH_LEAVER).toEqual([
      "cmqt5k28f0000l20430szf6xf",
      "cms38p8zy0000ji041yrz06nt",
      "cms2w9pfp0001js046vy1uwmh",
      "cmtl2d9g40000jd0b1h69x6zp",
    ]);
  });

  it("the Head of Sales owns them; no Head of Sales = Management", async () => {
    let out = await leadsOwnedByLeaver.find(new Date());
    expect(out.candidates.map((c) => c.ownerUserId)).toEqual(["nickson", "nickson"]);
    expect(out.candidates[0].label).toBe("Asha · owner Sanchaita has left");
    people.loadSalesHead.mockResolvedValue(null);
    out = await leadsOwnedByLeaver.find(new Date());
    expect(out.candidates.map((c) => c.ownerUserId)).toEqual(["venkat", "venkat"]);
  });

  it("nobody to own them = all skipped (kept open), not an empty 'fixed' result", async () => {
    people.loadSalesHead.mockResolvedValue(null);
    people.managementIds.mockResolvedValue([]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await leadsOwnedByLeaver.find(new Date())).toEqual({ candidates: [], skippedRecordIds: ["l1", "l2"] });
    warn.mockRestore();
  });
});
