import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  venueCrmAssignment: { findMany: vi.fn() },
  venue: { findMany: vi.fn() },
  booking: { findUnique: vi.fn(), findMany: vi.fn() },
  contact: { findMany: vi.fn(), count: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { assigneeOutOfRowScope, crmAssigneesForRow, withoutVenueScopedRoles } from "./eligible";

const CRM_ROLE = "CUSTOMER_RELATIONSHIP_MANAGER";
const VENUES: Record<string, string[]> = { "crm-a": ["v1"], "crm-b": ["v2"] };

beforeEach(() => {
  vi.clearAllMocks();
  db.venue.findMany.mockResolvedValue([]);
  db.venueCrmAssignment.findMany.mockImplementation(async ({ where }: { where: { userId: string } }) =>
    (VENUES[where.userId] ?? []).map((venueId) => ({ venueId })),
  );
  db.booking.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === "b-at-v1" ? { venueId: "v1" } : where.id === "b-at-v2" ? { venueId: "v2" } : null,
  );
  db.contact.count.mockResolvedValue(0);
  db.user.findMany.mockResolvedValue([
    { id: "crm-a", name: "A", email: "a@x", role: CRM_ROLE },
    { id: "crm-b", name: "B", email: "b@x", role: CRM_ROLE },
  ]);
});

describe("withoutVenueScopedRoles", () => {
  it("drops only venue-scoped roles", () => {
    expect(withoutVenueScopedRoles(["OPERATIONS", CRM_ROLE, "ADMIN"])).toEqual(["OPERATIONS", "ADMIN"]);
    expect(withoutVenueScopedRoles(["OPERATIONS", "ADMIN"])).toEqual(["OPERATIONS", "ADMIN"]);
  });
});

describe("crmAssigneesForRow", () => {
  it("lists only the CRM whose venue the booking is at", async () => {
    const rows = await crmAssigneesForRow("b-at-v1", null);
    expect(rows.map((r) => r.id)).toEqual(["crm-a"]);
  });

  it("lists no CRM for a row with no booking and no contact (fail closed)", async () => {
    expect(await crmAssigneesForRow(null, null)).toEqual([]);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it("lists no CRM when the booking is at nobody's venue", async () => {
    expect(await crmAssigneesForRow("b-missing", null)).toEqual([]);
  });
});

describe("assigneeOutOfRowScope", () => {
  it("never refuses a company-wide role and makes no query", async () => {
    expect(await assigneeOutOfRowScope({ id: "ops-1", role: "OPERATIONS" }, "b-at-v1", null)).toBe(false);
    expect(await assigneeOutOfRowScope({ id: "ops-1", role: "OPERATIONS" }, null, null)).toBe(false);
    expect(db.booking.findUnique).not.toHaveBeenCalled();
  });

  it("refuses a CRM for another venue's row and allows their own", async () => {
    expect(await assigneeOutOfRowScope({ id: "crm-b", role: CRM_ROLE }, "b-at-v1", null)).toBe(true);
    expect(await assigneeOutOfRowScope({ id: "crm-a", role: CRM_ROLE }, "b-at-v1", null)).toBe(false);
  });

  it("refuses a CRM for an unlinked row", async () => {
    expect(await assigneeOutOfRowScope({ id: "crm-a", role: CRM_ROLE }, null, null)).toBe(true);
  });
});
