import { describe, expect, it } from "vitest";
import { documentScopeWhereFromIds } from "./where";
import type { VenueScope } from "@/lib/crm-venue/where";

const open: VenueScope = { scoped: false, venueIds: [], userId: "u0" };
const crm: VenueScope = { scoped: true, venueIds: ["v1"], userId: "u1" };

describe("documentScopeWhereFromIds", () => {
  it("is empty (no filter) for an unscoped user", () => {
    expect(documentScopeWhereFromIds(open, ["b1"], ["c1"])).toEqual({});
  });

  it("mirrors documentInVenueScope: own upload, else booking, else venue, else contact", () => {
    expect(documentScopeWhereFromIds(crm, ["b1"], ["c1"])).toEqual({
      OR: [
        { uploadedById: "u1" },
        { bookingId: { in: ["b1"] } },
        { AND: [{ bookingId: null }, { venueId: { in: ["v1"] } }] },
        { AND: [{ bookingId: null }, { venueId: null }, { contactId: { in: ["c1"] } }] },
      ],
    });
  });

  it("still filters (matches only own uploads) for a CRM with nothing allocated", () => {
    const none: VenueScope = { scoped: true, venueIds: [], userId: "u1" };
    const where = documentScopeWhereFromIds(none, [], []);
    expect(where.OR).toHaveLength(4);
    expect(where.OR?.[0]).toEqual({ uploadedById: "u1" });
  });
});
