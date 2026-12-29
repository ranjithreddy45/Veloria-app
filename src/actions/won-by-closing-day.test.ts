import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Owner, 28 Dec 2026: a win counts in the month it closed. The lead below came
// in in September and closed on 31 December: a December win on every page.

const db = vi.hoisted(() => ({
  lead: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
  payment: { findMany: vi.fn() },
  booking: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  quest: { findFirst: vi.fn(), create: vi.fn() },
  velosLedger: { findMany: vi.fn() },
}));
const session = vi.hoisted(() => ({ user: { id: "boss", role: "ADMIN" } }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/finance-ops/server/actor", () => ({ MONEY_REFUSED: "no", moneyRefused: async () => false }));
vi.mock("@/lib/fix-list/checks/lead-payments.server", () => ({ leadsWithPayment: async () => new Map() }));
vi.mock("@/lib/crm/booking-seller.server", () => ({ bookingSellers: async () => new Map() }));
vi.mock("@/lib/crm-venue/scope", () => ({ venueScopeFor: vi.fn() }));
vi.mock("@/lib/velos/award", () => ({ awardVelos: vi.fn() }));

import { getBookingAnalytics, getMonthOverMonth, getWonLeadCount } from "./analytics.actions";
import { getLeaderboard } from "./performance.actions";
import { runSlumpCatch } from "./velos-quests.actions";

// A closing day typed by hand is stored as 12 noon India time.
const closedOn = new Date("2026-12-31T06:30:00Z");
const septemberLead = {
  id: "lead-1", status: "WON", assignedToId: "rep", source: "WEBSITE", contactId: "c1",
  createdAt: new Date("2026-09-10T06:00:00Z"), closedOn, wonAt: new Date("2026-12-31T04:00:00Z"), eventDate: null,
  bookingValue: 500000, estimatedValue: 300000,
};
type Where = { id?: { in: string[] } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T04:30:00Z")); // 10 AM in India, before noon
  const match = ({ where }: { where: Where }) => (!where.id || where.id.in.includes("lead-1") ? [septemberLead] : []);
  db.lead.findMany.mockImplementation(async (a: { where: Where }) => match(a));
  db.lead.count.mockImplementation(async (a: { where: Where }) => (a.where.id ? match(a).length : 0));
  db.payment.findMany.mockResolvedValue([]);
  db.booking.findMany.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe("a September lead closed on 31 December", () => {
  it("Analytics: Won Leads counts it in December, last day included, and not in September", async () => {
    expect(await getWonLeadCount({ startDate: "2026-12-01", endDate: "2026-12-31" })).toMatchObject({ data: 1 });
    expect(await getWonLeadCount({ startDate: "2026-09-01", endDate: "2026-09-30" })).toMatchObject({ data: 0 });
  });

  it("Analytics: Month over Month shows it as a deal closed in December only", async () => {
    const res = await getMonthOverMonth();
    const rows = res.success ? res.data : [];
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.dealsClosed > 0)).toMatchObject([{ month: "Dec 2026", dealsClosed: 1 }]);
  });

  it("Analytics: the picked days are whole India days", async () => {
    // 12:30 AM on 1 December in India is still 30 November on the server clock.
    db.booking.findMany.mockResolvedValue([
      { status: "HOLD", guestCount: 10, createdAt: new Date("2026-11-30T19:00:00Z"), venue: { name: "Hall" } },
    ]);
    const res = await getBookingAnalytics({ startDate: "2026-12-01", endDate: "2026-12-31" });
    expect(db.booking.findMany.mock.calls[0][0].where.createdAt).toEqual({
      gte: new Date("2026-11-30T18:30:00.000Z"),
      lte: new Date("2026-12-31T18:29:59.999Z"),
    });
    expect(res.success && res.data.bookingsByMonth).toEqual([{ month: "Dec 2026", count: 1 }]);
  });

  it("Analytics: All time shows every month back to the first record", async () => {
    db.booking.findMany.mockResolvedValue([
      { status: "COMPLETED", guestCount: 10, createdAt: new Date("2025-06-10T06:00:00Z"), venue: { name: "Hall" } },
    ]);
    const res = await getBookingAnalytics();
    const months = res.success ? res.data.bookingsByMonth : [];
    expect(months[0]).toEqual({ month: "Jun 2025", count: 1 });
    expect(months.at(-1)).toEqual({ month: "Dec 2026", count: 0 });
    expect(months).toHaveLength(19);
  });

  it("Leaderboard: counted this month, even before noon on the closing day", async () => {
    db.user.findMany.mockResolvedValue([{ id: "rep", name: "Rep", role: "SALES_EXEC" }]);
    const value = async (metric: "revenue" | "bookings" | "leads") => {
      const res = await getLeaderboard({ metric, period: "month" });
      return res.success ? res.data[0].metricValue : null;
    };
    expect([await value("leads"), await value("bookings"), await value("revenue")]).toEqual([1, 1, 500000]);
  });

  it("Velos: no recovery quest for the seller who just closed, one for a seller with no win, none for other teams", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "rep", role: "SALES_EXEC" },
      { id: "quiet-rep", role: "SALES_EXEC" },
      { id: "accounts", role: "FINANCE" },
    ]);
    db.quest.findFirst.mockResolvedValue(null);
    db.velosLedger.findMany.mockResolvedValue([{ points: 10, awardedAt: new Date("2026-12-30T06:00:00Z") }]);
    expect(await runSlumpCatch()).toEqual({ created: 1, checked: 3 });
    expect(db.quest.create.mock.calls[0][0].data.ownerUserId).toBe("quiet-rep");
  });
});
