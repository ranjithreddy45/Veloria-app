import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ salesTarget: { findMany: vi.fn() }, user: { findMany: vi.fn(), findUnique: vi.fn() }, leadRules: { findUnique: vi.fn() } }));
const advancesBetween = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
// closedLeads is the real one: the target counts each lead once, like "Sold this month".
vi.mock("@/lib/crm/advances.server", async (actual) => ({ ...(await actual<typeof import("@/lib/crm/advances.server")>()), advancesBetween }));
import { loadSalesHead, loadTargetBoard, monthAgainstTarget } from "./sales-targets.server";

const now = new Date("2026-12-19T06:00:00Z");
/** `n` bookings worth `v` together, their advances in on 10 December. */
let seq = 0;
const won = (ownerId: string | null, n: number, v: number, at = new Date("2026-12-10T06:00:00Z")) =>
  Array.from({ length: n }, () => ({ invoiceId: `inv${(seq += 1)}`, leadId: null, ownerId, value: v / n, at, leadFirstPaidAt: null }));
/** One invoice of a lead, paid on `at`; the lead first paid on `first`. */
const inv = (invoiceId: string, leadId: string, ownerId: string, value: number, at: Date, first: Date = at) => ({ invoiceId, leadId, ownerId, value, at, leadFirstPaidAt: first });
const target = (userId: string, month: number, over = {}) => ({ userId, year: 2026, month, bookings: 0, bookingValue: 1_500_000, achieved: null, achievedAt: null, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([{ id: "a" }]);
});

it("counts bookings with the advance in, and lets a typed amount stand for those before it, nought included", async () => {
  const typedOn = new Date("2026-12-19T05:00:00Z");
  db.salesTarget.findMany.mockResolvedValue([target("a", 12), target("b", 12, { achieved: 0, achievedAt: typedOn })]);
  advancesBetween.mockResolvedValue([won("a", 2, 300), won("b", 7, 999), won(null, 1, 50)].flat());
  const m = await monthAgainstTarget(null, now);
  expect(m.get("a")).toMatchObject({ bookings: 2, value: 300, targetValue: 1_500_000, enteredAt: null });
  expect(m.get("b")).toMatchObject({ bookings: 7, value: 0, enteredAt: typedOn });
  expect(m.get("NONE")).toMatchObject({ bookings: 1, value: 50, targetValue: 0 });
});

it("carries a target into the next month, but never last month's typed amount", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 11, { achieved: 777, achievedAt: now })]);
  advancesBetween.mockResolvedValue([won("a", 1, 300)].flat());
  expect((await monthAgainstTarget(null, now)).get("a")).toMatchObject({ value: 300, targetValue: 1_500_000, enteredAt: null });
});

it("drops the old target of someone who has left, but keeps the month they left in", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 11), target("gone", 11), target("leaving", 12)]);
  advancesBetween.mockResolvedValue([]);
  expect([...(await monthAgainstTarget(null, now)).keys()]).toEqual(["a", "leaving"]);
});

it("counts one person's bookings when told to", async () => {
  db.salesTarget.findMany.mockResolvedValue([]);
  advancesBetween.mockResolvedValue([won("a", 1, 300), won("b", 1, 900)].flat());
  expect([...(await monthAgainstTarget("a", now))].map(([id, m]) => [id, m.value])).toEqual([["a", 300]]);
  expect(db.salesTarget.findMany.mock.calls[0][0].where).toMatchObject({ userId: "a" });
});

it("an advance received after the amount was typed is added to it, an earlier one is not", async () => {
  const typedOn = new Date("2026-12-19T03:33:00Z");
  db.salesTarget.findMany.mockResolvedValue([target("a", 12, { achieved: 581_000, achievedAt: typedOn })]);
  advancesBetween.mockResolvedValue([won("a", 1, 132_153), won("a", 1, 200_000, new Date("2026-12-19T05:00:00Z")), won("b", 1, 70_000, new Date("2026-12-19T05:00:00Z"))].flat());
  expect((await monthAgainstTarget(null, now)).get("a")).toMatchObject({ value: 781_000, bookings: 2, enteredAt: typedOn });
});

it("the team's board: who is furthest behind first, rows plus others add up, and whose target it is", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 12), target("b", 12)]);
  advancesBetween.mockResolvedValue([won("a", 3, 900_000), won("b", 1, 100_000), won("helper", 1, 50_000)].flat());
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
  advancesBetween.mockResolvedValue([]);
  expect(await loadTargetBoard({ id: "a", role: "SALES_EXEC" }, now)).toMatchObject({ team: false, head: null, people: [], bookings: null, plan: { toGo: 1_500_000 } });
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
  advancesBetween.mockResolvedValue([won("a", 1, 100_000)].flat());
  db.leadRules.findUnique.mockResolvedValue({ salesHeadId: "n" });
  db.user.findMany.mockResolvedValue(["a", "n"].map((id) => ({ id, name: id.toUpperCase(), email: null })));
  db.user.findUnique.mockResolvedValue({ id: "n", name: "N", email: null, isActive: true });
  const b = (await loadTargetBoard({ id: "a", role: "SALES_HEAD" }, now))!;
  expect(b).toMatchObject({ head: { name: "N", isViewer: false }, plan: { target: 3_000_000 } });
  expect(b.people.map((p) => p.name)).toEqual(["N (own bookings)", "A"]);
});

it("a lead re-quoted onto a second invoice counts once; a lead that first paid last month does not count", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 12)]);
  const d5 = new Date("2026-12-05T06:00:00Z");
  const d12 = new Date("2026-12-12T06:00:00Z");
  advancesBetween.mockResolvedValue([
    inv("i1", "L1", "a", 300_000, d5),
    inv("i2", "L1", "a", 320_000, d12, d5),
    inv("i3", "L2", "a", 500_000, d12, new Date("2026-11-20T06:00:00Z")),
    inv("i4", "L3", "a", 100_000, d12),
  ]);
  expect((await monthAgainstTarget(null, now)).get("a")).toMatchObject({ bookings: 2, value: 400_000 });
});

it("with a typed amount, only leads first paid after it are added, each once", async () => {
  const typedOn = new Date("2026-12-10T06:00:00Z");
  db.salesTarget.findMany.mockResolvedValue([target("a", 12, { achieved: 900_000, achievedAt: typedOn })]);
  const before = new Date("2026-12-05T06:00:00Z");
  const after = new Date("2026-12-15T06:00:00Z");
  advancesBetween.mockResolvedValue([
    // First paid before the typed amount: already in it, even if re-invoiced later.
    inv("i1", "L1", "a", 300_000, after, before),
    inv("i2", "L2", "a", 200_000, after),
    inv("i3", "L2", "a", 250_000, new Date("2026-12-16T06:00:00Z"), after),
  ]);
  expect((await monthAgainstTarget(null, now)).get("a")).toMatchObject({ value: 1_100_000, enteredAt: typedOn });
});

it("the board's bookings to go count each lead once", async () => {
  db.salesTarget.findMany.mockResolvedValue([target("a", 12)]);
  const d5 = new Date("2026-12-05T06:00:00Z");
  const d12 = new Date("2026-12-12T06:00:00Z");
  advancesBetween.mockResolvedValue(["L1", "L2", "L3", "L4", "L5"].flatMap((l) => [inv(`${l}a`, l, "a", 100_000, d5), inv(`${l}b`, l, "a", 100_000, d12, d5)]));
  const b = (await loadTargetBoard({ id: "a", role: "SALES_EXEC" }, now))!;
  expect(b).toMatchObject({ plan: { achieved: 500_000, toGo: 1_000_000 }, bookings: { count: 10, each: 100_000 } });
});
