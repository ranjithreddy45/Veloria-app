import { describe, expect, it } from "vitest";
import {
  CRM_OUT_OF_SCOPE_VENUE,
  CRM_PICK_A_VENUE,
  andScope,
  chooseCrmVenue,
  clampVenueFilter,
  crmVenueChangeError,
  idsIn,
} from "./guards";
import type { VenueScope } from "@/lib/crm-venue/where";

const open: VenueScope = { scoped: false, venueIds: [], userId: "u0" };
const one: VenueScope = { scoped: true, venueIds: ["v1"], userId: "u1" };
const two: VenueScope = { scoped: true, venueIds: ["v1", "v2"], userId: "u1" };
const none: VenueScope = { scoped: true, venueIds: [], userId: "u1" };

describe("chooseCrmVenue", () => {
  it("passes anything through for an unscoped user", () => {
    expect(chooseCrmVenue(open, "vX", { required: true })).toEqual({ ok: true, venueId: "vX" });
    expect(chooseCrmVenue(open, "", { required: true })).toEqual({ ok: true, venueId: null });
    expect(chooseCrmVenue(open, undefined)).toEqual({ ok: true, venueId: null });
  });
  it("accepts only an own venue for a scoped user", () => {
    expect(chooseCrmVenue(two, "v2")).toEqual({ ok: true, venueId: "v2" });
    expect(chooseCrmVenue(two, "vX")).toEqual({ ok: false, error: CRM_OUT_OF_SCOPE_VENUE });
  });
  it("defaults the single venue and refuses an ambiguous one when required", () => {
    expect(chooseCrmVenue(one, null, { required: true })).toEqual({ ok: true, venueId: "v1" });
    expect(chooseCrmVenue(two, null, { required: true })).toEqual({ ok: false, error: CRM_PICK_A_VENUE });
    expect(chooseCrmVenue(none, null, { required: true })).toEqual({ ok: false, error: CRM_PICK_A_VENUE });
    expect(chooseCrmVenue(two, null)).toEqual({ ok: true, venueId: null });
  });
});

describe("crmVenueChangeError", () => {
  it("never refuses an unscoped user", () => {
    expect(crmVenueChangeError(open, "v1", "vX")).toBeNull();
    expect(crmVenueChangeError(open, "v1", null)).toBeNull();
  });
  it("allows an unchanged value, including null vs empty", () => {
    expect(crmVenueChangeError(one, "vX", "vX")).toBeNull();
    expect(crmVenueChangeError(one, null, "")).toBeNull();
    expect(crmVenueChangeError(one, undefined, null)).toBeNull();
  });
  it("allows a move onto an own venue only", () => {
    expect(crmVenueChangeError(two, "vX", "v2")).toBeNull();
    expect(crmVenueChangeError(two, "v1", "vX")).toBe(CRM_OUT_OF_SCOPE_VENUE);
    expect(crmVenueChangeError(two, "v1", null)).toBe(CRM_OUT_OF_SCOPE_VENUE);
  });
});

describe("clampVenueFilter", () => {
  it("is unchanged for an unscoped user", () => {
    expect(clampVenueFilter(open, "vX")).toBe("vX");
    expect(clampVenueFilter(open, "  ")).toBeUndefined();
  });
  it("only narrows for a scoped user", () => {
    expect(clampVenueFilter(two, "v1")).toBe("v1");
    expect(clampVenueFilter(two, "vX")).toBe("__no_venue__");
    expect(clampVenueFilter(two, undefined)).toBeUndefined();
  });
});

describe("idsIn / andScope", () => {
  it("idsIn is undefined only when unscoped", () => {
    expect(idsIn(null)).toBeUndefined();
    expect(idsIn([])).toEqual({ in: [] });
  });
  it("andScope returns the same object for an empty fragment", () => {
    const where: Record<string, unknown> = { a: 1 };
    expect(andScope(where, {})).toBe(where);
    expect(andScope(where, null)).toBe(where);
    expect(andScope<Record<string, unknown>>(where, { b: 2 })).toEqual({ AND: [{ a: 1 }, { b: 2 }] });
  });
});
