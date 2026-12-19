import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ salesTarget: { findMany: vi.fn() }, lead: { groupBy: vi.fn() }, user: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { monthAgainstTarget } from "./sales-targets.server";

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
