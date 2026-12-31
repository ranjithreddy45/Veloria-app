import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// /sales/reports: a lead that came in in September and closed in December is a
// December booking only, and the page's sections agree. Prisma is mocked.
// ============================================================

const { db, paid } = vi.hoisted(() => {
  const none = () => ({ findMany: vi.fn(), count: vi.fn() });
  return {
    db: {
      lead: none(), booking: none(), salesQuotation: none(), siteVisitBooking: none(), quoteShareLink: none(), payment: none(),
      velosLedger: none(), contact: none(), user: none(), invoice: none(), installment: none(),
    },
    paid: new Map<string, Date>(),
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: db, default: db }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "head", role: "ADMIN" } })) }));
vi.mock("@/lib/fix-list/checks/lead-payments.server", () => ({ leadsWithPayment: vi.fn(async () => paid) }));

import { getSalesAnalytics } from "@/actions/sales-analytics.actions";
import { getSalesLostAnalysis, getSalesRevenueCollections } from "@/actions/sales-reports.actions";

type Totals = { bookingsConfirmed: number; revenueBooked: number; upsellValue: number };
type Analytics = {
  totals: Totals;
  employees: { userId: string; bookingsConfirmed: number; revenue: number }[];
  conversion: { enquiryToBooking: number | null; winRate: number };
  avgDaysEnquiryToBooking: number | null;
  lastMonthRevenue: number | null;
};
type Revenue = { revenueBooked: number; upsellRevenue: number };
type Lost = { trend: { month: string; won: number; lost: number; winRate: number }[] };

const lead = (id: string, over: Record<string, unknown> = {}) => ({
  id, status: "WON", assignedToId: "nayana", createdById: "head", source: "WEBSITE", contactId: `c-${id}`, eventDate: null, closedOn: null, wonAt: null,
  createdAt: new Date("2026-09-10T06:00:00Z"), bookingValue: 500000, estimatedValue: 1, deal: null, ...over,
});
const LEADS = [
  // Came in in September, first paid at 1 Dec 00:30 India time (still 30 Nov in UTC).
  lead("sepToDec"),
  lead("nov", { closedOn: new Date("2026-11-12T06:30:00Z"), wonAt: new Date("2026-12-05T06:00:00Z"), bookingValue: 200000, assignedToId: "sunitha" }),
  lead("lostDec", { status: "LOST", deal: { lostDate: new Date("2026-12-09T06:00:00Z") } }),
];
const inside = (at: Date | null | undefined, r?: { gte?: Date; lte?: Date; lt?: Date }) =>
  !r || (!!at && (!r.gte || at >= r.gte) && (!r.lte || at <= r.lte) && (!r.lt || at < r.lt));

const data = async <T>(p: Promise<unknown>) => {
  const res = (await p) as { success: boolean; data: T };
  expect(res.success).toBe(true);
  return res.data;
};
const SEPT = { rangeKey: "custom" as const, from: "2026-09-01", to: "2026-09-30" };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-29T06:00:00Z"), toFake: ["Date"] });
  paid.clear();
  paid.set("sepToDec", new Date("2026-11-30T19:00:00Z"));
  for (const m of Object.values(db)) { m.findMany.mockResolvedValue([]); m.count.mockResolvedValue(0); }
  db.lead.findMany.mockImplementation(async ({ where: w }) =>
    LEADS.filter((l) =>
      (!w.status || l.status === w.status) &&
      (!w.id || w.id.in.includes(l.id)) &&
      (!w.assignedToId || w.assignedToId.in.includes(l.assignedToId)) &&
      inside(l.createdAt, w.createdAt) &&
      (!w.deal || inside((l.deal as { lostDate: Date } | null)?.lostDate, w.deal.lostDate)) &&
      !w.updatedAt));
  db.salesQuotation.findMany.mockImplementation(async ({ where: w }) => (w.leadId?.in?.includes("sepToDec") ? [{ leadId: "sepToDec", bookingId: "b1" }] : []));
  // Found by the quotation and by the deal: its add-ons count once.
  db.booking.findMany.mockImplementation(async ({ where: w }) =>
    w.OR?.[0].id.in.includes("b1") ? [{ id: "b1", status: "COMPLETED", holdExpiresAt: null, decorCharges: 30000, otherServices: 10000, deal: { leadId: "sepToDec" } }] : []);
});
afterEach(() => vi.useRealTimers());

describe("a lead from September that closed in December", () => {
  it("is a December booking for its owner, and nothing in September", async () => {
    const dec = await data<Analytics>(getSalesAnalytics({ rangeKey: "month" }));
    expect(dec.totals).toMatchObject({ bookingsConfirmed: 1, revenueBooked: 500000, upsellValue: 40000 });
    expect(dec.employees).toEqual([expect.objectContaining({ userId: "nayana", bookingsConfirmed: 1, revenue: 500000 })]);
    expect(dec.avgDaysEnquiryToBooking).toBe(82); // 10 Sep to 1 Dec
    expect(dec.lastMonthRevenue).toBe(200000);
    expect(dec.conversion).toEqual({ enquiryToBooking: null, winRate: 0.5 }); // no new leads in December

    const sep = await data<Analytics>(getSalesAnalytics(SEPT));
    expect(sep.totals).toMatchObject({ bookingsConfirmed: 0, revenueBooked: 0, upsellValue: 0 });
  });

  it("gives Revenue & Collections the same figures, for everyone and for one person", async () => {
    for (const employeeIds of [null, ["nayana"], ["sunitha"]]) {
      for (const range of [{ rangeKey: "month" as const }, SEPT, { rangeKey: "fy" as const }]) {
        const { totals } = await data<Analytics>(getSalesAnalytics({ ...range, employeeIds }));
        const money = await data<Revenue>(getSalesRevenueCollections({ ...range, employeeIds }));
        expect([money.revenueBooked, money.upsellRevenue]).toEqual([totals.revenueBooked, totals.upsellValue]);
      }
    }
  });

  it("sits on the December bar of the win-rate trend, by India months", async () => {
    const { trend } = await data<Lost>(getSalesLostAnalysis({ rangeKey: "month" }));
    expect(trend.map((t) => [t.month, t.won, t.lost, t.winRate])).toEqual([
      ["2026-07", 0, 0, 0], ["2026-08", 0, 0, 0], ["2026-09", 0, 0, 0], ["2026-10", 0, 0, 0], ["2026-11", 1, 0, 100], ["2026-12", 1, 1, 50],
    ]);
  });
});
