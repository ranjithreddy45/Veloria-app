import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  salesQuotation: { findMany: vi.fn() },
  booking: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
const advancesBetween = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "boss", role: "SUPER_ADMIN" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/crm/advances.server", async (original) => ({ ...(await original<typeof import("@/lib/crm/advances.server")>()), advancesBetween }));

import { computeIncentiveSuggestions } from "./incentive-calc.actions";

const day = (d: string) => new Date(`${d}T06:00:00Z`);
const adv = (leadId: string | null, ownerId: string | null, value: number, at: string) => ({ invoiceId: `i-${leadId}`, leadId, ownerId, value, at: day(at), leadFirstPaidAt: leadId ? day(at) : null });
const rule = { upsellPct: 10, perBookingBonus: 500, revenueThreshold: 0, revenuePct: 1 };

beforeEach(() => vi.clearAllMocks());

it("credits the owner of each lead closed in the month, with upsell from that lead's bookings", async () => {
  advancesBetween.mockResolvedValue([adv("a", "nay", 100_000, "2026-12-05"), adv("b", "nay", 50_000, "2026-12-09"), adv(null, null, 70_000, "2026-12-09")]);
  db.salesQuotation.findMany.mockResolvedValue([{ leadId: "a", bookingId: "bk-a" }, { leadId: "a", bookingId: "bk-a" }]);
  db.booking.findMany.mockResolvedValue([
    { id: "bk-a", decorCharges: 8_000, otherServices: 2_000, deal: { leadId: "a" } },
    { id: "bk-b", decorCharges: null, otherServices: 5_000, deal: { leadId: "b" } },
  ]);
  db.user.findMany.mockResolvedValue([{ id: "nay", name: "Nayana" }]);
  const res = await computeIncentiveSuggestions({ period: "2026-12", ...rule });
  expect(advancesBetween).toHaveBeenCalledWith(new Date("2026-11-30T18:30:00Z"), new Date("2026-12-31T18:30:00Z"));
  expect(res).toMatchObject({ success: true, data: [{ userId: "nay", bookings: 2, revenue: 150_000, upsell: 15_000, bonus: 1_500 + 1_000 + 1_500 }] });
});

it("refuses a month that does not exist", async () => {
  expect(await computeIncentiveSuggestions({ period: "2026-13", ...rule })).toEqual({ success: false, error: "Pick a valid month." });
});
