import { beforeEach, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({
  salesQuotation: { findMany: vi.fn() }, siteVisitBooking: { findMany: vi.fn() }, task: { findMany: vi.fn() },
  velosConfig: { findUnique: vi.fn() }, velosLedger: { findMany: vi.fn() }, invoice: { findMany: vi.fn() },
}));
const m = vi.hoisted(() => ({ advancesBetween: vi.fn(), awardVelos: vi.fn(), clawbackEntity: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/advances.server", () => ({ advancesBetween: m.advancesBetween }));
vi.mock("@/lib/velos/award", () => ({ awardVelos: m.awardVelos, clawbackEntity: m.clawbackEntity }));
import { advancePoints, settleSalesPoints } from "./sales-points.server";

const now = new Date("2026-12-19T06:00:00Z");
const paid = () => m.awardVelos.mock.calls.map(([, a]) => [a.userId, a.eventType, a.entityId, a.pointsOverride]);

beforeEach(() => {
  vi.clearAllMocks();
  for (const t of [db.salesQuotation, db.siteVisitBooking, db.task, db.velosLedger, db.invoice]) t.findMany.mockResolvedValue([]);
  db.velosConfig.findUnique.mockResolvedValue({ points: 100 });
  m.advancesBetween.mockResolvedValue([]);
  m.awardVelos.mockResolvedValue({ awarded: true, points: 1 });
  m.clawbackEntity.mockResolvedValue({ reversed: 1, points: -100 });
});

it("an advance pays 100 and 10 for every full ₹50,000", () => {
  expect([advancePoints(100, 49_999), advancePoints(100, 50_000), advancePoints(100, 275_000)]).toEqual([100, 110, 150]);
});

it("pays the salesperson on the lead for each step", async () => {
  m.advancesBetween.mockResolvedValue([{ invoiceId: "i", ownerId: "nay", value: 100_000, at: now }, { invoiceId: "nobody", ownerId: null, value: 1, at: now }]);
  db.salesQuotation.findMany.mockResolvedValue([{ leadId: "l1", approvedAt: now, lead: { assignedToId: "nay", deletedAt: null } }, { leadId: "l2", approvedAt: now, lead: { assignedToId: "div", deletedAt: now } }]);
  db.siteVisitBooking.findMany.mockResolvedValue([{ leadId: "l1", completedAt: now, assignedToId: "mee" }]);
  expect(await settleSalesPoints(now)).toEqual({ awarded: 3, takenBack: 0 });
  expect(paid()).toEqual([["nay", "advance_received", "i", 120], ["nay", "quote_sent", "l1", undefined], ["mee", "site_visit_done", "l1", undefined]]);
});

it("never reaches back before the game began", async () => {
  await settleSalesPoints(new Date("2026-12-01T06:00:00Z"));
  expect(m.advancesBetween.mock.calls[0][0].toISOString()).toBe("2026-11-30T18:30:00.000Z");
  await settleSalesPoints(new Date("2027-01-01T06:00:00Z"));
  expect(m.advancesBetween.mock.calls[1][0].toISOString()).toBe("2026-12-29T06:00:00.000Z");
});

it("an advance set to 0 points is switched off", async () => {
  db.velosConfig.findUnique.mockResolvedValue({ points: 0 });
  m.advancesBetween.mockResolvedValue([{ invoiceId: "i", ownerId: "nay", value: 100_000, at: now }]);
  await settleSalesPoints(now);
  expect(paid()).toEqual([]);
});

it("takes the points back when the advance was refunded or cancelled, and only then", async () => {
  db.velosLedger.findMany.mockResolvedValue(["ok", "refunded", "cancelled"].map((entityId) => ({ entityId })));
  const p = { amount: 50, paidAt: now, createdAt: now };
  db.invoice.findMany.mockResolvedValue([{ id: "ok", status: "PAID", totalAmount: 100, payments: [p] }, { id: "refunded", status: "SENT", totalAmount: 100, payments: [] }, { id: "cancelled", status: "CANCELLED", totalAmount: 100, payments: [p] }]);
  expect((await settleSalesPoints(now)).takenBack).toBe(2);
  expect(m.clawbackEntity.mock.calls.map((c) => c[1])).toEqual(["refunded", "cancelled"]);
});
