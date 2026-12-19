import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ user: { findFirst: vi.fn(), findMany: vi.fn() }, leadRules: { upsert: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { getDefaultLeadOwnerId, getDefaultLeadOwnerIds, resetDefaultLeadOwnerCache, DEFAULT_LEAD_OWNER_ENV } from "./default-lead-owner";

const two = [{ id: "nayana", email: "N@example.com" }, { id: "sunitha", email: "s@example.com" }];

describe("default lead owners", () => {
  const saved = process.env[DEFAULT_LEAD_OWNER_ENV];
  let turn = 0;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    resetDefaultLeadOwnerCache();
    turn = 0;
    db.leadRules.upsert.mockImplementation(async () => ({ defaultOwnerTurn: ++turn }));
    if (saved === undefined) delete process.env[DEFAULT_LEAD_OWNER_ENV];
    else process.env[DEFAULT_LEAD_OWNER_ENV] = saved;
  });

  it("is the named person when they are active and can own leads, with no turn to take", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = " Rajitha@Example.com ";
    db.user.findMany.mockResolvedValueOnce([{ id: "rajitha", email: "rajitha@example.com" }]);
    expect(await getDefaultLeadOwnerId()).toBe("rajitha");
    const where = db.user.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ email: { equals: "rajitha@example.com", mode: "insensitive" } }]);
    expect(where.isActive).toBe(true);
    expect(where.role.in).not.toContain("VENUE_OWNER");
    expect(db.leadRules.upsert).not.toHaveBeenCalled();
  });

  it("several people take turns, one lead each, in the order they are named", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = "s@example.com, n@example.com";
    db.user.findMany.mockResolvedValue(two);
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await getDefaultLeadOwnerId());
    expect(got).toEqual(["sunitha", "nayana", "sunitha", "nayana"]);
    expect(db.leadRules.upsert.mock.calls[0][0].update).toEqual({ defaultOwnerTurn: { increment: 1 } });
  });

  it("looking at who they are does not use up a turn", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = "s@example.com,n@example.com";
    db.user.findMany.mockResolvedValue(two);
    expect(await getDefaultLeadOwnerIds()).toEqual(["sunitha", "nayana"]);
    expect(db.leadRules.upsert).not.toHaveBeenCalled();
  });

  it("when one of them has left, the other takes every lead", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = "s@example.com,n@example.com";
    db.user.findMany.mockResolvedValue([two[0]]);
    expect(await getDefaultLeadOwnerId()).toBe("nayana");
    expect(await getDefaultLeadOwnerId()).toBe("nayana");
  });

  it("a lead still gets an owner when the turn cannot be saved", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = "s@example.com,n@example.com";
    db.user.findMany.mockResolvedValue(two);
    db.leadRules.upsert.mockRejectedValue(new Error("db"));
    expect(await getDefaultLeadOwnerId()).toBe("sunitha");
  });

  it("falls back to the longest-standing admin, in a fixed order, if the named person can't take leads", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = "gone@example.com";
    db.user.findMany.mockResolvedValueOnce([]);
    db.user.findFirst.mockResolvedValueOnce({ id: "first-admin" });
    expect(await getDefaultLeadOwnerId()).toBe("first-admin");
    expect(db.user.findFirst.mock.calls[0][0].orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);
  });

  it("uses the fixed-order admin when nothing is configured", async () => {
    delete process.env[DEFAULT_LEAD_OWNER_ENV];
    db.user.findFirst.mockResolvedValueOnce({ id: "first-admin" });
    expect(await getDefaultLeadOwnerId()).toBe("first-admin");
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it("caches the people for a few minutes, then looks again", async () => {
    process.env[DEFAULT_LEAD_OWNER_ENV] = "r@example.com";
    db.user.findMany.mockResolvedValue([{ id: "rajitha", email: "r@example.com" }]);
    await getDefaultLeadOwnerId(1_000);
    await getDefaultLeadOwnerId(2_000);
    expect(db.user.findMany).toHaveBeenCalledTimes(1);
    await getDefaultLeadOwnerId(1_000 + 6 * 60 * 1000);
    expect(db.user.findMany).toHaveBeenCalledTimes(2);
  });
});
