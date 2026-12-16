import { describe, expect, it } from "vitest";
import type { VenueScope } from "@/lib/crm-venue/where";
import { contractScopeWhere, OUT_OF_SCOPE_VENUE, PICK_A_VENUE, resolveScopedVenue, scopedVenueFilter, withScope } from "./guards";

const unscoped: VenueScope = { scoped: false, venueIds: [], userId: "u0" };
const one: VenueScope = { scoped: true, venueIds: ["v1"], userId: "u1" };
const two: VenueScope = { scoped: true, venueIds: ["v1", "v2"], userId: "u1" };
const none: VenueScope = { scoped: true, venueIds: [], userId: "u1" };

describe("withScope", () => {
  it("returns the original where object when the scope fragment is empty", () => {
    const where: Record<string, unknown> = { status: "X" };
    expect(withScope(where, {})).toBe(where);
    expect(withScope(where, undefined)).toBe(where);
  });
  it("returns the fragment alone when the where is empty", () => {
    const frag: Record<string, unknown> = { venueId: { in: ["v1"] } };
    expect(withScope({}, frag)).toBe(frag);
  });
  it("ANDs both otherwise", () => {
    expect(withScope({ a: 1 } as object, { b: 2 } as object)).toEqual({ AND: [{ a: 1 }, { b: 2 }] });
  });
});

describe("resolveScopedVenue", () => {
  it("passes anything through for an unscoped user", () => {
    expect(resolveScopedVenue(unscoped, "vX", { required: true })).toEqual({ ok: true, venueId: "vX" });
    expect(resolveScopedVenue(unscoped, null, { required: true })).toEqual({ ok: true, venueId: null });
  });
  it("accepts an owned venue and refuses another", () => {
    expect(resolveScopedVenue(two, "v2")).toEqual({ ok: true, venueId: "v2" });
    expect(resolveScopedVenue(two, "v9")).toEqual({ ok: false, error: OUT_OF_SCOPE_VENUE });
  });
  it("defaults the only venue when none is given", () => {
    expect(resolveScopedVenue(one, undefined, { required: true })).toEqual({ ok: true, venueId: "v1" });
    expect(resolveScopedVenue(one, "")).toEqual({ ok: true, venueId: "v1" });
  });
  it("asks to pick when several are owned and the venue is required", () => {
    expect(resolveScopedVenue(two, null, { required: true })).toEqual({ ok: false, error: PICK_A_VENUE });
    expect(resolveScopedVenue(two, null)).toEqual({ ok: true, venueId: null });
  });
  it("fails closed with no venues", () => {
    expect(resolveScopedVenue(none, null, { required: true })).toEqual({ ok: false, error: OUT_OF_SCOPE_VENUE });
    expect(resolveScopedVenue(none, "v1")).toEqual({ ok: false, error: OUT_OF_SCOPE_VENUE });
  });
});

describe("scopedVenueFilter", () => {
  it("is the caller's filter for an unscoped user", () => {
    expect(scopedVenueFilter(unscoped, "v1")).toBe("v1");
    expect(scopedVenueFilter(unscoped, undefined)).toBeUndefined();
    expect(scopedVenueFilter(unscoped, "")).toBeUndefined();
  });
  it("narrows to the scope", () => {
    expect(scopedVenueFilter(two, "v2")).toBe("v2");
    expect(scopedVenueFilter(two, "v9")).toEqual({ in: [] });
    expect(scopedVenueFilter(two, undefined)).toEqual({ in: ["v1", "v2"] });
  });
});

describe("contractScopeWhere", () => {
  it("is empty for an unscoped user", () => {
    expect(contractScopeWhere(unscoped)).toEqual({});
  });
  it("requires a booking at the scope's venues (booking-less contracts excluded)", () => {
    expect(contractScopeWhere(two)).toEqual({ booking: { is: { venueId: { in: ["v1", "v2"] } } } });
    expect(contractScopeWhere(none)).toEqual({ booking: { is: { venueId: { in: [] } } } });
  });
});
