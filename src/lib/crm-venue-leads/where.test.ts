import { describe, expect, it } from "vitest";
import { dealScopeWhere, siteVisitScopeWhere } from "./where";
import type { VenueScope } from "@/lib/crm-venue/where";

const open: VenueScope = { scoped: false, venueIds: [], userId: "u0" };
const crm: VenueScope = { scoped: true, venueIds: ["v1"], userId: "u1" };

describe("dealScopeWhere", () => {
  it("is empty for an unscoped user", () => {
    expect(dealScopeWhere(open)).toEqual({});
  });
  it("covers the lead, the booking venue and the assignee for a CRM", () => {
    const w = dealScopeWhere(crm) as { OR: unknown[] };
    expect(w.OR).toHaveLength(3);
    expect(w.OR).toContainEqual({ booking: { is: { venueId: { in: ["v1"] } } } });
    expect(w.OR).toContainEqual({ assignedToId: "u1" });
  });
});

describe("siteVisitScopeWhere", () => {
  it("is empty for an unscoped user", () => {
    expect(siteVisitScopeWhere(open, ["l1"])).toEqual({});
  });
  it("falls back to visible leads only for venue-less visits", () => {
    const w = siteVisitScopeWhere(crm, ["l1"]) as { OR: unknown[] };
    expect(w.OR).toContainEqual({ venueId: { in: ["v1"] } });
    expect(w.OR).toContainEqual({ assignedToId: "u1" });
    expect(w.OR).toContainEqual({ AND: [{ venueId: null }, { leadId: { in: ["l1"] } }] });
  });
  it("fails closed with no visible leads", () => {
    const w = siteVisitScopeWhere(crm, []) as { OR: unknown[] };
    expect(w.OR).toHaveLength(2);
  });
});
