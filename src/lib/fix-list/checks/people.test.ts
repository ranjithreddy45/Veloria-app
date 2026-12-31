import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  hrOpsRoleGrant: { findMany: vi.fn() },
  employee: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/sales-targets.server", () => ({ loadSalesHead: vi.fn() }));
vi.mock("@/lib/hr-ops/server/people", () => ({ roleHolders: vi.fn() }));

import { attendanceApprovers, managementIds } from "./people.server";

const day = (n: number) => new Date(Date.UTC(2026, 11, n));

beforeEach(() => {
  vi.clearAllMocks();
  db.employee.findMany.mockResolvedValue([]);
  db.hrOpsRoleGrant.findMany.mockResolvedValue([]);
});

describe("managementIds", () => {
  it("finds Management logins that have no employee record, the CEO last", async () => {
    db.hrOpsRoleGrant.findMany.mockResolvedValue([
      { userId: "owner", role: "CEO", createdAt: day(1) },
      { userId: "rajitha", role: "MANAGEMENT", createdAt: day(23) },
      { userId: "venkat", role: "MANAGEMENT", createdAt: day(22) },
    ]);
    expect(await managementIds()).toEqual(["venkat", "rajitha", "owner"]);
  });

  it("does not pick someone who has left", async () => {
    db.hrOpsRoleGrant.findMany.mockResolvedValue([
      { userId: "gone", role: "MANAGEMENT", createdAt: day(1) },
      { userId: "venkat", role: "MANAGEMENT", createdAt: day(22) },
    ]);
    db.employee.findMany.mockResolvedValue([{ userId: "gone" }]);
    expect(await managementIds()).toEqual(["venkat"]);
  });
});

describe("attendanceApprovers", () => {
  it("HR reviews Finance's days; an admin's or an HR role holder's own go to Management", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "amrutha", role: "FINANCE" },
      { id: "meghana", role: "ADMIN" },
      { id: "meera", role: "SALES_EXEC" },
      { id: "finance-hr", role: "FINANCE" },
    ]);
    db.hrOpsRoleGrant.findMany.mockResolvedValue([{ userId: "finance-hr" }]);
    expect([...(await attendanceApprovers(["amrutha", "meghana", "meera", "finance-hr"]))].sort()).toEqual(["finance-hr", "meghana"]);
  });
});
