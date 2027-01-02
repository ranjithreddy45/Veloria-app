import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The dashboard's target card against a real database: margin and sales targets
// live in one row, so saving one must never lose the other, and a salesperson
// must never be sent a colleague's amounts. Test databases only.
const session = vi.hoisted(() => ({ user: null as null | { id: string; role: string } }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/../auth", () => ({ auth: async () => (session.user ? { user: session.user } : null) }));

import { prisma } from "@/lib/prisma";
import { istMonthOf } from "@/lib/crm/ist-month";

const ready = /_test(\?|$)/.test(process.env.DATABASE_URL ?? "");
const TAG = "target-hero-it";
const id = { boss: "", a: "", b: "" };

describe.skipIf(!ready)("the target card", () => {
  const { year, month } = istMonthOf();
  const last = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const row = (userId: string) => prisma.salesTarget.findUnique({ where: { userId_year_month: { userId, year, month } } });

  beforeAll(async () => {
    for (const [key, role] of [["boss", "SUPER_ADMIN"], ["a", "SALES_EXEC"], ["b", "SALES_EXEC"]] as const) {
      id[key] = (await prisma.user.create({ data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@example.test`, role } })).id;
    }
    await prisma.salesTarget.createMany({ data: [id.a, id.b].map((userId) => ({ userId, ...last, bookings: 4, bookingValue: 1_500_000 })) });
  });
  afterAll(async () => {
    const ids = Object.values(id).filter(Boolean);
    await prisma.salesTarget.deleteMany({ where: { userId: { in: ids } } });
    await prisma.activityLog.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

  it("a salesperson cannot set margin targets, or open a colleague's plan", async () => {
    const { saveMarginTargets } = await import("@/actions/lead-setup.actions");
    const { getPlanQuotes } = await import("@/actions/target-hero.actions");
    session.user = { id: id.a, role: "SALES_EXEC" };
    expect((await saveMarginTargets([{ userId: id.a, margin: 1 }])).success).toBe(false);
    expect((await getPlanQuotes("person", id.b)).success).toBe(false);
    session.user = null;
    expect((await getPlanQuotes("company", null)).success).toBe(false);
  });

  it("the first margin target of a month keeps the sales target carried into it", async () => {
    const { saveMarginTargets } = await import("@/actions/lead-setup.actions");
    session.user = { id: id.boss, role: "SUPER_ADMIN" };
    expect(await saveMarginTargets([{ userId: id.a, margin: 400_000 }, { userId: id.b, margin: 250_000 }])).toMatchObject({ success: true });
    const saved = await row(id.a);
    expect([saved?.bookings, Number(saved?.bookingValue), Number(saved?.marginTarget)]).toEqual([4, 1_500_000, 400_000]);
  });

  it("the first sales target of a month keeps the margin target carried into it", async () => {
    const { saveSalesTargets } = await import("@/actions/lead-setup.actions");
    await prisma.salesTarget.delete({ where: { userId_year_month: { userId: id.b, year, month } } });
    await prisma.salesTarget.update({ where: { userId_year_month: { userId: id.b, ...last } }, data: { marginTarget: 250_000 } });
    expect(await saveSalesTargets([{ userId: id.b, bookings: 5, value: 1_600_000, achieved: null }])).toMatchObject({ success: true });
    const saved = await row(id.b);
    expect([saved?.bookings, Number(saved?.bookingValue), Number(saved?.marginTarget)]).toEqual([5, 1_600_000, 250_000]);
  });

  it("a manager sees everyone; a salesperson their own amounts and only the share of others", async () => {
    const { loadTargetHero } = await import("@/lib/crm/target-hero.server");
    const may = { edit: false, editVenues: false };
    const all = await loadTargetHero({ id: id.boss, role: "SUPER_ADMIN" }, may);
    expect(all.people.map((p) => p.id)).toEqual(expect.arrayContaining([id.a, id.b]));
    expect(all.ranks.kind).toBe("margin");
    const own = await loadTargetHero({ id: id.a, role: "SALES_EXEC" }, may);
    expect(own.people.map((p) => p.id)).toEqual([id.a]);
    expect(own.ranks.rows.find((r) => r.id === id.a)?.sub).toMatchObject({ target: 400_000 });
    expect(own.ranks.rows.find((r) => r.id === id.b)?.sub).toBeNull();
  });

  it("0 clears a margin target", async () => {
    const { saveMarginTargets } = await import("@/actions/lead-setup.actions");
    session.user = { id: id.boss, role: "SUPER_ADMIN" };
    await saveMarginTargets([{ userId: id.a, margin: 0 }]);
    expect(await row(id.a)).toMatchObject({ marginTarget: null, bookings: 4 });
  });
});
