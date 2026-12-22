import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// Fix list page data: who counts as Management (unscoped, live grants held by
// a live employee), when the menu entry is hidden (FIX_LIST_MODE), and the
// reminder-based ages the page highlights. Prisma is mocked.
// ============================================================

const { db } = vi.hoisted(() => ({
  db: {
    hrOpsRoleGrant: { count: vi.fn() },
    employee: { count: vi.fn(), findMany: vi.fn() },
    fixListItem: { findMany: vi.fn(), groupBy: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db, default: db }));

import { compareFixRows, fixListHiddenInMenu, fixListModeNow, loadFixListPage, loadIsManagement, type FixRow } from "./page-data.server";

const OLD_MODE = process.env.FIX_LIST_MODE;

beforeEach(() => {
  vi.clearAllMocks();
  db.hrOpsRoleGrant.count.mockResolvedValue(0);
  db.employee.count.mockResolvedValue(1);
  db.employee.findMany.mockResolvedValue([]);
  db.fixListItem.findMany.mockResolvedValue([]);
  db.fixListItem.groupBy.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
});
afterEach(() => {
  if (OLD_MODE === undefined) delete process.env.FIX_LIST_MODE;
  else process.env.FIX_LIST_MODE = OLD_MODE;
});

describe("loadIsManagement", () => {
  it("counts only unscoped, unrevoked CEO / MANAGEMENT grants of an active login", async () => {
    db.hrOpsRoleGrant.count.mockResolvedValue(1);
    expect(await loadIsManagement("u1")).toBe(true);
    expect(db.hrOpsRoleGrant.count).toHaveBeenCalledWith({
      where: {
        userId: "u1",
        revokedAt: null,
        role: { in: ["CEO", "MANAGEMENT"] },
        legalEntityId: null,
        departmentId: null,
        location: null,
        user: { isActive: true },
      },
    });
    expect(db.employee.count).toHaveBeenCalledWith({ where: { userId: "u1", deletedAt: null, status: { not: "EXITED" } } });
  });

  it("no unscoped grant (scoped or revoked ones are not counted) = not management", async () => {
    db.hrOpsRoleGrant.count.mockResolvedValue(0);
    expect(await loadIsManagement("u1")).toBe(false);
  });

  it("a grant without a live Employee record (exited / deleted / none) = not management", async () => {
    db.hrOpsRoleGrant.count.mockResolvedValue(2);
    db.employee.count.mockResolvedValue(0);
    expect(await loadIsManagement("u1")).toBe(false);
  });
});

describe("fixListModeNow", () => {
  it("reads FIX_LIST_MODE at call time, default off", () => {
    delete process.env.FIX_LIST_MODE;
    expect(fixListModeNow()).toBe("off");
    process.env.FIX_LIST_MODE = " ON ";
    expect(fixListModeNow()).toBe("on");
    process.env.FIX_LIST_MODE = "preview";
    expect(fixListModeNow()).toBe("preview");
    process.env.FIX_LIST_MODE = "yes";
    expect(fixListModeNow()).toBe("off");
  });
});

describe("fixListHiddenInMenu", () => {
  it("never hidden once the mode is on, and no query is made", async () => {
    expect(await fixListHiddenInMenu({ id: "u1", role: "STAFF" }, "on")).toBe(false);
    expect(db.hrOpsRoleGrant.count).not.toHaveBeenCalled();
  });

  it("follows FIX_LIST_MODE from the environment by default", async () => {
    process.env.FIX_LIST_MODE = "on";
    expect(await fixListHiddenInMenu({ id: "u1", role: "STAFF" })).toBe(false);
    process.env.FIX_LIST_MODE = "preview";
    expect(await fixListHiddenInMenu({ id: "u1", role: "STAFF" })).toBe(true);
  });

  it("off / preview: hidden for ordinary staff, shown to admins and management", async () => {
    for (const mode of ["off", "preview"] as const) {
      expect(await fixListHiddenInMenu({ id: "u1", role: "SALES_EXEC" }, mode)).toBe(true);
      expect(await fixListHiddenInMenu({ id: "u1", role: "SUPER_ADMIN" }, mode)).toBe(false);
      expect(await fixListHiddenInMenu({ id: "u1", role: "ADMIN" }, mode)).toBe(false);
    }
    db.hrOpsRoleGrant.count.mockResolvedValue(1);
    expect(await fixListHiddenInMenu({ id: "u1", role: "STAFF" }, "off")).toBe(false);
  });

  it("hidden when the check fails or there is no user id", async () => {
    db.hrOpsRoleGrant.count.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await fixListHiddenInMenu({ id: "u1", role: "STAFF" }, "off")).toBe(true);
    expect(await fixListHiddenInMenu({ id: null, role: "STAFF" }, "off")).toBe(true);
    err.mockRestore();
  });
});

describe("compareFixRows", () => {
  const row = (id: string, remindedDays: number | null, since: string): FixRow => ({
    id,
    checkKey: "lead_paid_not_won",
    ownerUserId: "me",
    label: id,
    href: "/leads/1",
    since: new Date(since),
    ageDays: 0,
    remindedDays,
  });

  it("longest-reminded first, not-reminded last, then the oldest problem", () => {
    const rows = [row("new-old", null, "2026-11-01"), row("r1", 1, "2026-12-20"), row("r5", 5, "2026-12-15"), row("r1-older", 1, "2026-12-10")];
    expect(rows.sort(compareFixRows).map((r) => r.id)).toEqual(["r5", "r1-older", "r1", "new-old"]);
  });
});

describe("loadFixListPage ages", () => {
  // 10:00 IST on 22 Dec 2026.
  const now = new Date("2026-12-22T04:30:00Z");
  const item = (id: string, ownerUserId: string, since: string, firstNotifiedAt: string | null) => ({
    id,
    checkKey: "lead_paid_not_won",
    ownerUserId,
    label: id,
    href: "/leads/x",
    since: new Date(since),
    firstNotifiedAt: firstNotifiedAt ? new Date(firstNotifiedAt) : null,
  });

  it("problem age from since; escalation (team count, sort) from firstNotifiedAt", async () => {
    const viewer = { userId: "boss", role: "SALES_HEAD", isManagement: false, reportUserIds: new Set(["a", "b"]) };
    db.fixListItem.findMany
      // mine
      .mockResolvedValueOnce([item("m1", "boss", "2026-12-01T04:30:00Z", null)])
      // team
      .mockResolvedValueOnce([
        // A backlog item: a problem for 21 days, but first reminded today: not escalated.
        item("a-backlog", "a", "2026-12-01T04:30:00Z", "2026-12-22T04:30:00Z"),
        // Reminded 4 days: the manager is told.
        item("b-late", "b", "2026-12-17T04:30:00Z", "2026-12-18T04:30:00Z"),
      ])
      // dismissed
      .mockResolvedValueOnce([]);

    const data = await loadFixListPage({ id: "boss", role: "SALES_HEAD" }, now, { viewer, mode: "on" });
    expect(data.mode).toBe("on");
    expect(data.mine[0].items[0]).toMatchObject({ id: "m1", ageDays: 21, remindedDays: null });
    expect(data.team?.map((p) => [p.userId, p.maxRemindedDays, p.escalated, p.oldestDays])).toEqual([
      ["b", 4, 1, 5],
      ["a", 0, 0, 21],
    ]);
  });

  it("Everyone: longest reminder from the earliest firstNotifiedAt per person", async () => {
    const viewer = { userId: "ceo", role: "STAFF", isManagement: true, reportUserIds: new Set<string>() };
    db.fixListItem.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    db.fixListItem.groupBy.mockResolvedValue([
      { ownerUserId: "x", checkKey: "lead_paid_not_won", _count: { _all: 2 }, _min: { since: new Date("2026-12-01T04:30:00Z"), firstNotifiedAt: new Date("2026-12-14T04:30:00Z") } },
      { ownerUserId: "x", checkKey: "lead_won_no_payment", _count: { _all: 1 }, _min: { since: new Date("2026-12-20T04:30:00Z"), firstNotifiedAt: null } },
      { ownerUserId: "y", checkKey: "lead_paid_not_won", _count: { _all: 1 }, _min: { since: new Date("2026-11-01T04:30:00Z"), firstNotifiedAt: null } },
    ]);
    const data = await loadFixListPage({ id: "ceo", role: "STAFF" }, now, { viewer, mode: "preview" });
    expect(data.everyone?.map((p) => [p.userId, p.open, p.maxRemindedDays, p.oldestDays])).toEqual([
      ["x", 3, 8, 21],
      ["y", 1, null, 51],
    ]);
  });
});
