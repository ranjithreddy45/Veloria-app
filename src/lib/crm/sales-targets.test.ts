import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ salesTarget: { findMany: vi.fn() }, lead: { groupBy: vi.fn(), aggregate: vi.fn() }, user: { findMany: vi.fn(), findUnique: vi.fn() }, leadRules: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { loadSalesHead, loadTargetBoard, monthAgainstTarget } from "./sales-targets.server";

const now = new Date("2026-12-19T06:00:00Z");
const won = (assignedToId: string | null, n: number, v: number) => ({ assignedToId, _count: { _all: n }, _sum: { bookingValue: v } });
const target = (userId: string, month: number, over = {}) => ({ userId, year: 2026, month, bookings: 0, bookingValue: 1_500_000, achieved: null, achievedAt: null, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([{ id: "a" }]);
});

it("counts Won leads, and lets a typed amount stand in for them, nought included", async () => {
  const typedOn = new Date("2026-12-19T05:00:00Z");
  db.salesTarget.findMany.mockResolvedValue([target("a", 12), target("b", 12, { achieved: 0, achievedAt: typedOn })]);
  db.lead.groupBy.mockResolvedValue([won("a", 2, 300), won("b", 7, 999), won(null, 1, 50)]);
  const m = await monthAgainstTarget(null, now);
  expect(m.get("a")).toMatchObject({ bookings: 2, value: 300, targetValue: 1_500_000, enteredAt: null });
  expect(m.get("b")).toMatchObject({ bookings: 7, value: 0, enteredAt: typedOn });
  expect(m.get("NONE")).toMatchObject({ bookings: 1, value: 50, targetValue: 0 });
});

it("carries a target into the next month, but never last month's typed amount", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 11, { achieved: 777, achievedAt: now })]);
  db.lead.groupBy.mockResolvedValue([won("a", 1, 300)]);
  expect((await monthAgainstTarget(null, now)).get("a")).toMatchObject({ value: 300, targetValue: 1_500_000, enteredAt: null });
});

it("drops the old target of someone who has left, but keeps the month they left in", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 11), target("gone", 11), target("leaving", 12)]);
  db.lead.groupBy.mockResolvedValue([]);
  expect([...(await monthAgainstTarget(null, now)).keys()]).toEqual(["a", "leaving"]);
});

it("asks for one person's leads when told to", async () => {
  db.salesTarget.findMany.mockResolvedValue([]);
  db.lead.groupBy.mockResolvedValue([]);
  await monthAgainstTarget("a", now);
  expect(db.lead.groupBy.mock.calls[0][0].where).toMatchObject({ assignedToId: "a", status: "WON" });
  expect(db.salesTarget.findMany.mock.calls[0][0].where).toMatchObject({ userId: "a" });
});

it("the team's board: who is furthest behind first, rows plus others add up, and whose target it is", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 12), target("b", 12)]);
  db.lead.groupBy.mockResolvedValue([won("a", 3, 900_000), won("b", 1, 100_000), won("helper", 1, 50_000)]);
  db.lead.aggregate.mockResolvedValue({ _count: { _all: 5 }, _sum: { bookingValue: 1_050_000 } });
  db.leadRules.findUnique.mockResolvedValue({ salesHeadId: "n" });
  db.user.findMany.mockResolvedValue(["a", "b"].map((id) => ({ id, name: id.toUpperCase(), email: null })));
  db.user.findUnique.mockResolvedValue({ id: "n", name: "N", email: null, isActive: true });
  const b = (await loadTargetBoard({ id: "n", role: "ADMIN" }, now))!;
  expect(b).toMatchObject({ month: "December", team: true, head: { name: "N", isViewer: true }, others: 50_000, plan: { target: 3_000_000, achieved: 1_050_000 } });
  expect(b.people.map((p) => p.name)).toEqual(["B", "A"]);
  expect(b.people.reduce((n, p) => n + p.plan.achieved, b.others)).toBe(b.plan.achieved);
});

it("a salesperson's board is theirs alone, and there is none without a target", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 12)]);
  db.lead.groupBy.mockResolvedValue([]);
  db.lead.aggregate.mockResolvedValue({ _count: { _all: 0 }, _sum: { bookingValue: null } });
  expect(await loadTargetBoard({ id: "a", role: "SALES_EXEC" }, now)).toMatchObject({ team: false, head: null, people: [], bookings: null, plan: { toGo: 1_500_000 } });
  expect(db.lead.groupBy.mock.calls[0][0].where).toMatchObject({ assignedToId: "a" });
  db.salesTarget.findMany.mockResolvedValue([]);
  expect(await loadTargetBoard({ id: "a", role: "SALES_EXEC" }, now)).toBeNull();
});

it("nobody is named Head of Sales when none is chosen or they have left", async () => {
  db.leadRules.findUnique.mockResolvedValue(null);
  expect(await loadSalesHead()).toBeNull();
  db.leadRules.findUnique.mockResolvedValue({ salesHeadId: "n" });
  db.user.findUnique.mockResolvedValue({ id: "n", name: "N", email: null, isActive: false });
  expect(await loadSalesHead()).toBeNull();
});

it("a Head of Sales with a target of their own leads with the team's, and their own part says so", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 12), target("n", 12)]);
  db.lead.groupBy.mockResolvedValue([won("a", 1, 100_000)]);
  db.lead.aggregate.mockResolvedValue({ _count: { _all: 1 }, _sum: { bookingValue: 100_000 } });
  db.leadRules.findUnique.mockResolvedValue({ salesHeadId: "n" });
  db.user.findMany.mockResolvedValue(["a", "n"].map((id) => ({ id, name: id.toUpperCase(), email: null })));
  db.user.findUnique.mockResolvedValue({ id: "n", name: "N", email: null, isActive: true });
  const b = (await loadTargetBoard({ id: "a", role: "SALES_HEAD" }, now))!;
  expect(b).toMatchObject({ head: { name: "N", isViewer: false }, plan: { target: 3_000_000 } });
  expect(b.people.map((p) => p.name)).toEqual(["N (own bookings)", "A"]);
});
