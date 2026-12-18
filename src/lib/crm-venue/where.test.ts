import { describe, expect, it } from "vitest";
import {
  bookingRelationScope,
  bookingScopeWhere,
  contactScopeWhere,
  leadScopeWhere,
  quotationScopeWhere,
  venueLeadsWhere,
  venueInScope,
  type VenueScope,
} from "./where";
import { buildLeadListWhere, canViewLead } from "@/lib/crm/lead-filters";
import { isVenueScopedRole } from "@/lib/roles";
import { monthElapsedFraction, pctOf, sumProgress } from "./targets";

const unscoped: VenueScope = { scoped: false, venueIds: [], userId: "u1" };
const crm: VenueScope = { scoped: true, venueIds: ["v1", "v2"], userId: "crm1" };
const crmNoVenues: VenueScope = { scoped: true, venueIds: [], userId: "crm2" };

describe("venue scope where-builders", () => {
  it("are no-ops for every unscoped role", () => {
    expect(leadScopeWhere(unscoped)).toEqual({});
    expect(contactScopeWhere(unscoped)).toEqual({});
    expect(bookingScopeWhere(unscoped)).toEqual({});
    expect(quotationScopeWhere(unscoped)).toEqual({});
    expect(bookingRelationScope(unscoped)).toBeUndefined();
    expect(venueInScope(unscoped, null)).toBe(true);
  });

  it("limit bookings to the CRM's venues", () => {
    expect(bookingScopeWhere(crm)).toEqual({ venueId: { in: ["v1", "v2"] } });
    expect(bookingRelationScope(crm)).toEqual({ venueId: { in: ["v1", "v2"] } });
    expect(venueInScope(crm, "v1")).toBe(true);
    expect(venueInScope(crm, "v9")).toBe(false);
    expect(venueInScope(crm, null)).toBe(false);
  });

  it("open every lead to a CRM (full lead access), venue or not", () => {
    expect(leadScopeWhere(crm)).toEqual({});
    expect(leadScopeWhere(crmNoVenues)).toEqual({});
  });

  it("still show a CRM's contacts only through a lead or their venues", () => {
    const w = contactScopeWhere(crm) as { OR: unknown[] };
    expect(w.OR).toContainEqual({ enquiryVenueId: { in: ["v1", "v2"] } });
    expect(w.OR).toContainEqual({ leads: { some: { AND: [{ deletedAt: null }, {}] } } });
  });

  it("'My venue leads' view: own leads plus leads at their venues", () => {
    expect(venueLeadsWhere(unscoped)).toEqual({});
    const w = venueLeadsWhere(crm) as { OR: unknown[] };
    expect(w.OR).toContainEqual({ assignedToId: "crm1" });
    expect(w.OR).toContainEqual({ preferredVenueId: { in: ["v1", "v2"] } });
    expect(w.OR).toContainEqual({ salesQuotations: { some: { venueId: { in: ["v1", "v2"] } } } });
  });

  it("'My venue leads' fails closed for a CRM with no venues: only their own leads", () => {
    const w = venueLeadsWhere(crmNoVenues) as { OR: unknown[] };
    expect(w.OR).toEqual([{ assignedToId: "crm2" }, { id: "__no_lead__" }]);
    expect(bookingScopeWhere(crmNoVenues)).toEqual({ venueId: { in: [] } });
  });
});

describe("lead list and lead access for a CRM", () => {
  const viewer = { id: "crm1", role: "CUSTOMER_RELATIONSHIP_MANAGER", venueIds: ["v1"] };

  it("defaults to their venues' leads", () => {
    for (const scope of [undefined, "team", "venue"] as const) {
      const r = buildLeadListWhere({ scope }, viewer);
      expect(r.scope).toBe("venue");
      expect(r.canViewAll).toBe(true);
      expect(r.where.assignedToId).toBeUndefined();
      expect(JSON.stringify(r.where.AND)).toContain("v1");
    }
  });

  it("can switch to every lead, and to the unassigned inbox", () => {
    const all = buildLeadListWhere({ scope: "all" }, viewer);
    expect(all.scope).toBe("all");
    expect(all.where.assignedToId).toBeUndefined();
    expect(JSON.stringify(all.where.AND ?? null)).not.toContain("v1");
    const un = buildLeadListWhere({ scope: "unassigned" }, viewer);
    expect(un.scope).toBe("unassigned");
    expect(un.where.assignedToId).toBeNull();
  });

  it("'mine' shows only their own leads", () => {
    const r = buildLeadListWhere({ scope: "mine" }, viewer);
    expect(r.scope).toBe("mine");
    expect(r.where.assignedToId).toBe("crm1");
  });

  it("can narrow All leads to one sales team, like a Sales Head", () => {
    const r = buildLeadListWhere({ scope: "all", team: "WEDDING" }, viewer);
    expect(r.where.salesTeam).toBe("WEDDING");
  });

  it("keeps the other filters", () => {
    const r = buildLeadListWhere({ status: "NEW", search: "rao" }, viewer);
    expect(r.where.status).toBe("NEW");
    expect(JSON.stringify(r.where.AND)).toContain("rao");
  });

  it("canViewLead: every lead", () => {
    expect(canViewLead(viewer, { assignedToId: "crm1" })).toBe(true);
    expect(canViewLead(viewer, { assignedToId: "x", preferredVenueId: "v2" })).toBe(true);
    expect(canViewLead(viewer, { assignedToId: "x", salesTeam: "WEDDING" })).toBe(true);
    expect(canViewLead(viewer, { assignedToId: null })).toBe(true);
  });

  it("leaves other roles' lead rules unchanged", () => {
    const rep = { id: "r1", role: "SALES_EXEC", salesTeam: "WEDDING" };
    expect(buildLeadListWhere({}, rep).scope).toBe("team");
    expect(canViewLead(rep, { assignedToId: "x", salesTeam: "WEDDING" })).toBe(true);
    expect(buildLeadListWhere({ scope: "all" }, { id: "a", role: "ADMIN" }).scope).toBe("all");
  });
});

describe("role helpers and target maths", () => {
  it("only the CRM role is venue-scoped", () => {
    expect(isVenueScopedRole("CUSTOMER_RELATIONSHIP_MANAGER")).toBe(true);
    for (const r of ["ADMIN", "SALES_EXEC", "OPERATIONS", "PROPERTY_MANAGER", "", null, undefined]) {
      expect(isVenueScopedRole(r)).toBe(false);
    }
  });

  it("pctOf never divides by zero", () => {
    expect(pctOf(50, 200)).toBe(25);
    expect(pctOf(50, 0)).toBeNull();
    expect(pctOf(50, null)).toBeNull();
  });

  it("monthElapsedFraction is anchored on the India month", () => {
    // 1 Dec 2026 00:00 IST = 30 Nov 18:30Z → start of December.
    expect(monthElapsedFraction(2026, 12, new Date("2026-11-30T18:30:00Z"))).toBe(0);
    expect(monthElapsedFraction(2026, 11, new Date("2026-12-05T00:00:00Z"))).toBe(1);
    const mid = monthElapsedFraction(2026, 12, new Date("2026-12-16T18:30:00Z"));
    expect(mid).toBeGreaterThan(0.48);
    expect(mid).toBeLessThan(0.52);
  });

  it("sumProgress adds venues and keeps 'no target' distinct from zero", () => {
    const row = (b: number, t: number | null) => ({
      venueId: String(b),
      venueName: "x",
      crm: null,
      target: t == null ? null : { bookedValue: t, events: 1, collected: t },
      actual: { bookedValue: b, events: 1, collected: b },
    });
    expect(sumProgress([row(10, null), row(20, null)]).target).toBeNull();
    const s = sumProgress([row(10, 100), row(20, null)]);
    expect(s.actual.bookedValue).toBe(30);
    expect(s.target?.bookedValue).toBe(100);
  });
});
