import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindMany: vi.fn(),
  repAvailabilityFindMany: vi.fn(),
  leadGroupBy: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: mocks.userFindMany },
    repAvailability: { findMany: mocks.repAvailabilityFindMany },
    lead: { groupBy: mocks.leadGroupBy },
  },
}));

import { pickLeastBusySalesRep } from "./smart-router";

describe("pickLeastBusySalesRep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("picks the active sales rep with the fewest NEW leads", async () => {
    mocks.userFindMany.mockResolvedValue([
      { id: "rep-a" },
      { id: "rep-b" },
      { id: "rep-c" },
    ]);
    mocks.repAvailabilityFindMany.mockResolvedValue([]);
    mocks.leadGroupBy.mockResolvedValue([
      { assignedToId: "rep-a", _count: { _all: 5 } },
      { assignedToId: "rep-b", _count: { _all: 1 } },
      { assignedToId: "rep-c", _count: { _all: 3 } },
    ]);

    const picked = await pickLeastBusySalesRep();
    expect(picked).toBe("rep-b");
  });

  it("skips reps marked AWAY when another rep is available", async () => {
    mocks.userFindMany.mockResolvedValue([{ id: "rep-a" }, { id: "rep-b" }]);
    mocks.repAvailabilityFindMany.mockResolvedValue([
      { userId: "rep-a", status: "AWAY" },
    ]);
    mocks.leadGroupBy.mockResolvedValue([
      { assignedToId: "rep-a", _count: { _all: 0 } },
      { assignedToId: "rep-b", _count: { _all: 4 } },
    ]);

    const picked = await pickLeastBusySalesRep();
    expect(picked).toBe("rep-b");
  });

  it("returns null when no active sales reps exist", async () => {
    mocks.userFindMany.mockResolvedValue([]);
    const picked = await pickLeastBusySalesRep();
    expect(picked).toBeNull();
  });
});
