import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  venueCrmAssignment: { findMany: vi.fn() },
  venue: { findMany: vi.fn() },
  booking: { findUnique: vi.fn(), findMany: vi.fn() },
  contact: { findMany: vi.fn(), count: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import {
  bookingIdInWhere,
  bookingOrContactInWhere,
  bookingOrContactOutOfScope,
  bookingOutOfScope,
  extraCrmRecipients,
  isVenueScopedUser,
  mergeRecipientIds,
  roleRecipientIdsForVenue,
  scopedBookingIds,
  splitVenueScopedRoles,
} from "./venue-scope";

const CRM = { id: "crm-1", role: "CUSTOMER_RELATIONSHIP_MANAGER" };
const OPS = { id: "ops-1", role: "OPERATIONS" };

beforeEach(() => {
  vi.clearAllMocks();
  db.venueCrmAssignment.findMany.mockResolvedValue([]);
  db.venue.findMany.mockResolvedValue([]);
  db.booking.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
});

describe("pure where fragments", () => {
  it("bookingIdInWhere is a no-op when unscoped and an id filter when scoped", () => {
    expect(bookingIdInWhere(null)).toEqual({});
    expect(bookingIdInWhere([])).toEqual({ bookingId: { in: [] } });
    expect(bookingIdInWhere(["b1"])).toEqual({ bookingId: { in: ["b1"] } });
  });

  it("bookingOrContactInWhere: booking-tied rows by booking only, contact only for booking-less rows", () => {
    expect(bookingOrContactInWhere(null, null)).toEqual({});
    expect(bookingOrContactInWhere(["b1"], ["c1"])).toEqual({
      OR: [
        { bookingId: { in: ["b1"] } },
        { bookingId: null, contactId: { in: ["c1"] } },
        { bookingId: "", contactId: { in: ["c1"] } },
      ],
    });
    expect(bookingOrContactInWhere([], [])).toEqual({
      OR: [
        { bookingId: { in: [] } },
        { bookingId: null, contactId: { in: [] } },
        { bookingId: "", contactId: { in: [] } },
      ],
    });
  });

  it("mergeRecipientIds dedupes, drops blanks and keeps order", () => {
    expect(mergeRecipientIds(["a", "b", null], ["b", "", "c", undefined], ["a"])).toEqual(["a", "b", "c"]);
  });

  it("splitVenueScopedRoles separates the CRM role from company roles", () => {
    expect(splitVenueScopedRoles(["OPERATIONS", "ADMIN"])).toEqual({
      companyRoles: ["OPERATIONS", "ADMIN"],
      wantsVenueCrm: false,
    });
    expect(splitVenueScopedRoles(["OPERATIONS", "CUSTOMER_RELATIONSHIP_MANAGER"])).toEqual({
      companyRoles: ["OPERATIONS"],
      wantsVenueCrm: true,
    });
  });

  it("isVenueScopedUser only for the CRM role", () => {
    expect(isVenueScopedUser(CRM)).toBe(true);
    expect(isVenueScopedUser(OPS)).toBe(false);
    expect(isVenueScopedUser(null)).toBe(false);
  });
});

describe("bookingOutOfScope", () => {
  it("never queries and never refuses for other roles", async () => {
    expect(await bookingOutOfScope(OPS, "b-anything")).toBe(false);
    expect(await bookingOutOfScope(OPS, null)).toBe(false);
    expect(db.booking.findUnique).not.toHaveBeenCalled();
    expect(db.venueCrmAssignment.findMany).not.toHaveBeenCalled();
  });

  it("refuses a CRM on another venue's booking, a missing booking and a null id", async () => {
    db.venueCrmAssignment.findMany.mockResolvedValue([{ venueId: "v1" }]);
    db.booking.findUnique.mockResolvedValueOnce({ venueId: "v2" });
    expect(await bookingOutOfScope(CRM, "b-other")).toBe(true);
    db.booking.findUnique.mockResolvedValueOnce(null);
    expect(await bookingOutOfScope(CRM, "b-missing")).toBe(true);
    expect(await bookingOutOfScope(CRM, null)).toBe(true);
  });

  it("allows a CRM on their own venue's booking", async () => {
    db.venueCrmAssignment.findMany.mockResolvedValue([{ venueId: "v1" }]);
    db.booking.findUnique.mockResolvedValueOnce({ venueId: "v1" });
    expect(await bookingOutOfScope(CRM, "b-mine")).toBe(false);
  });
});

describe("bookingOrContactOutOfScope", () => {
  it("is a no-op for other roles", async () => {
    expect(await bookingOrContactOutOfScope(OPS, null, null)).toBe(false);
  });

  it("hides a row with neither link from a CRM", async () => {
    db.venueCrmAssignment.findMany.mockResolvedValue([{ venueId: "v1" }]);
    expect(await bookingOrContactOutOfScope(CRM, null, null)).toBe(true);
  });

  it("hides another venue's booking-tied row even when the contact is the CRM's", async () => {
    db.venueCrmAssignment.findMany.mockResolvedValue([{ venueId: "v1" }]);
    db.booking.findUnique.mockResolvedValueOnce({ venueId: "v2" });
    db.contact.count.mockResolvedValueOnce(1);
    expect(await bookingOrContactOutOfScope(CRM, "b-other", "c-mine")).toBe(true);
  });

  it("shows a booking-less row whose contact is at the CRM's venues", async () => {
    db.venueCrmAssignment.findMany.mockResolvedValue([{ venueId: "v1" }]);
    db.contact.count.mockResolvedValueOnce(1);
    expect(await bookingOrContactOutOfScope(CRM, null, "c-mine")).toBe(false);
  });
});

describe("scopedBookingIds", () => {
  it("returns null (no filter) when unscoped", async () => {
    expect(await scopedBookingIds({ scoped: false, venueIds: [], userId: "x" })).toBeNull();
    expect(db.booking.findMany).not.toHaveBeenCalled();
  });

  it("returns [] without a query for a CRM with no venues", async () => {
    expect(await scopedBookingIds({ scoped: true, venueIds: [], userId: "x" })).toEqual([]);
    expect(db.booking.findMany).not.toHaveBeenCalled();
  });

  it("lists the bookings at the CRM's venues", async () => {
    db.booking.findMany.mockResolvedValueOnce([{ id: "b1" }, { id: "b2" }]);
    expect(await scopedBookingIds({ scoped: true, venueIds: ["v1"], userId: "x" })).toEqual(["b1", "b2"]);
    expect(db.booking.findMany).toHaveBeenCalledWith({ where: { venueId: { in: ["v1"] } }, select: { id: true } });
  });
});

describe("venue-targeted recipients", () => {
  it("extraCrmRecipients adds only this venue's CRM, minus anyone already notified", async () => {
    db.venueCrmAssignment.findMany.mockResolvedValueOnce([{ userId: "crm-1" }, { userId: "ops-1" }]);
    expect(await extraCrmRecipients("v1", ["ops-1", "admin-1"])).toEqual(["crm-1"]);
    expect(db.venueCrmAssignment.findMany).toHaveBeenCalledWith({
      where: { venueId: "v1", user: { isActive: true } },
      select: { userId: true },
    });
  });

  it("extraCrmRecipients adds no one without a venue", async () => {
    expect(await extraCrmRecipients(null, [])).toEqual([]);
    expect(db.venueCrmAssignment.findMany).not.toHaveBeenCalled();
  });

  it("roleRecipientIdsForVenue resolves company roles exactly as a plain role query", async () => {
    db.user.findMany.mockResolvedValueOnce([{ id: "u1" }, { id: "u2" }]);
    expect(await roleRecipientIdsForVenue(["OPERATIONS", "ADMIN"], "v1")).toEqual(["u1", "u2"]);
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { role: { in: ["OPERATIONS", "ADMIN"] }, isActive: true },
      select: { id: true },
    });
    expect(db.venueCrmAssignment.findMany).not.toHaveBeenCalled();
  });

  it("roleRecipientIdsForVenue maps the CRM role to this venue's CRM only", async () => {
    db.user.findMany.mockResolvedValueOnce([{ id: "u1" }]);
    db.venueCrmAssignment.findMany.mockResolvedValueOnce([{ userId: "crm-1" }]);
    expect(await roleRecipientIdsForVenue(["OPERATIONS", "CUSTOMER_RELATIONSHIP_MANAGER"], "v1")).toEqual([
      "u1",
      "crm-1",
    ]);
    // Never a role-wide CRM query.
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { role: { in: ["OPERATIONS"] }, isActive: true },
      select: { id: true },
    });
  });

  it("roleRecipientIdsForVenue returns nothing for an empty role list", async () => {
    expect(await roleRecipientIdsForVenue([], "v1")).toEqual([]);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});
