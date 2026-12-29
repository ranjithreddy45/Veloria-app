import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  communication: { count: vi.fn(async () => 0) },
  deal: { aggregate: vi.fn(async () => ({ _sum: { value: null } })) },
  lead: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
  salesQuotation: { count: vi.fn(), findMany: vi.fn() },
  booking: { count: vi.fn() },
  velosLedger: { count: vi.fn(async () => 0) },
}));
const advancesBetween = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/advances.server", async (original) => ({ ...(await original<typeof import("@/lib/crm/advances.server")>()), advancesBetween }));

import { resolveAutoMetrics } from "./auto-metrics";

const day = (d: string) => new Date(`${d}T06:00:00Z`);
const adv = (leadId: string, ownerId: string, value: number, at: string, first = at) => ({ invoiceId: `i-${leadId}`, leadId, ownerId, value, at: day(at), leadFirstPaidAt: day(first) });

beforeEach(() => {
  vi.clearAllMocks();
  db.salesQuotation.count.mockResolvedValue(0);
  db.salesQuotation.findMany.mockResolvedValue([]);
  db.booking.count.mockResolvedValue(0);
});

it("counts the leads the person closed in the India month, as in the sales target", async () => {
  advancesBetween.mockResolvedValue([
    adv("a", "nay", 100_000, "2026-12-05"),
    adv("b", "nay", 200_000, "2026-12-20"),
    adv("other", "sun", 900_000, "2026-12-06"),
    adv("nov", "nay", 500_000, "2026-12-07", "2026-11-18"), // closed in November, paid again in December
  ]);
  const m = await resolveAutoMetrics("nay", "INSIDE_SALES", "2026-12");
  expect(advancesBetween).toHaveBeenCalledWith(new Date("2026-11-30T18:30:00Z"), new Date("2026-12-31T18:30:00Z"));
  expect([m.revenue, m.bookings_count, m.avg_ticket]).toEqual([300_000, 2, 150_000]);
});

it("shows the sales figures as not available when they cannot be read", async () => {
  advancesBetween.mockRejectedValue(new Error("down"));
  const m = await resolveAutoMetrics("nay", "CORPORATE_SALES", "2026-12");
  expect([m.revenue, m.bookings_count, m.avg_ticket]).toEqual([null, null, null]);
});

it("does not miss the 30 lakh tier over a rounding error in the paise", async () => {
  const values = [514_263.94, 592_255.75, 574_309.86, 573_389.47, 745_780.98]; // plain adding gives 2999999.9999999995
  advancesBetween.mockResolvedValue(values.map((v, i) => adv(`l${i}`, "nay", v, "2026-12-05")));
  expect((await resolveAutoMetrics("nay", "INSIDE_SALES", "2026-12")).revenue).toBe(3_000_000);
});

it("proposal conversion counts confirmed bookings only, not approved proposals or slots on hold", async () => {
  advancesBetween.mockResolvedValue([]);
  db.salesQuotation.count.mockResolvedValue(4);
  db.salesQuotation.findMany.mockResolvedValue([{ bookingId: "confirmed" }, { bookingId: "hold" }]);
  db.booking.count.mockImplementation(async ({ where }: { where: { id?: { in: string[] }; status: unknown } }) => (where.id ? 1 : 0));
  const m = await resolveAutoMetrics("nay", "CORPORATE_SALES", "2026-12");
  expect(m.proposal_conversion).toBe(25);
  expect(db.salesQuotation.findMany.mock.calls[0][0].where).toEqual({
    createdById: "nay",
    sentAt: { gte: new Date("2026-12-01T00:00:00Z"), lt: new Date("2027-01-01T00:00:00Z") },
    bookingId: { not: null },
  });
  expect(db.booking.count).toHaveBeenCalledWith({ where: { id: { in: ["confirmed", "hold"] }, status: { in: ["CONFIRMED", "IN_PROGRESS", "COMPLETED"] } } });
});
