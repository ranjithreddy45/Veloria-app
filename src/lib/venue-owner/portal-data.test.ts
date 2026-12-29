import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  lead: { count: vi.fn(), findMany: vi.fn() },
  booking: { count: vi.fn(), findMany: vi.fn() },
  salesQuotation: { findMany: vi.fn() },
  publicHold: { findMany: vi.fn() },
}));
const closedDays = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/../auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/holds/release-lapsed-holds", () => ({ findLapsedHoldIds: async () => new Set() }));
vi.mock("@/lib/crm/closed-days.server", () => ({ closedDays }));

import { periodRange, type PeriodKey } from "./buckets";
import { getVenueDashboard } from "./portal-data";

const now = new Date("2026-12-28T06:00:00Z");
const day = (d: string) => new Date(`${d}T06:00:00Z`);

interface Row { id: string; created: string; confirmed: string | null; closed?: string }

/** One booking per lead, linked through its deal. `closed` = marked Won, with that closing day. */
function setup(rows: Row[], leadsInPeriod = 0) {
  const leads = rows.map((r) => ({ id: r.id, createdAt: day(r.created) }));
  db.lead.count.mockResolvedValue(leadsInPeriod);
  db.lead.findMany.mockImplementation(async ({ where }: { where: { id?: unknown } }) => (where.id ? leads : leads.filter((l) => l.createdAt >= day("2026-07-01"))));
  db.booking.count.mockResolvedValue(0);
  db.booking.findMany.mockImplementation(async ({ select }: { select: { deal?: unknown } }) =>
    select.deal ? rows.map((r) => ({ id: `b-${r.id}`, date: new Date("2027-02-01T00:00:00Z"), confirmedAt: r.confirmed ? day(r.confirmed) : null, deal: { leadId: r.id } })) : [],
  );
  db.salesQuotation.findMany.mockResolvedValue([]);
  db.publicHold.findMany.mockResolvedValue([]);
  closedDays.mockResolvedValue(new Map(rows.flatMap((r) => (r.closed ? [[r.id, { at: day(r.closed), from: "payment" }] as const] : []))));
}
const load = (period: PeriodKey) => getVenueDashboard(["v1"], periodRange(period, now), now);

beforeEach(() => vi.clearAllMocks());

describe("venue portal: leads converted", () => {
  it("counts a September lead that closed in December in December only", async () => {
    setup([{ id: "sept", created: "2026-09-10", confirmed: "2026-12-20", closed: "2026-12-05" }]);
    const dash = await load("month");
    expect(dash.converted).toBe(1);
    expect(dash.trend.map((t) => [t.key, t.leads, t.converted])).toEqual([
      ["2026-07", 0, 0], ["2026-08", 0, 0], ["2026-09", 1, 0], ["2026-10", 0, 0], ["2026-11", 0, 0], ["2026-12", 0, 1],
    ]);
  });

  it("draws a win from a lead older than the chart, and the last bar equals This month", async () => {
    setup([
      { id: "old", created: "2025-11-02", confirmed: "2026-12-12", closed: "2026-12-12" },
      { id: "nov", created: "2026-11-02", confirmed: "2026-12-01", closed: "2026-11-30" },
    ]);
    const dash = await load("month");
    expect(dash.converted).toBe(1);
    expect(dash.trend.at(-1)?.converted).toBe(dash.converted);
    expect(dash.trend.at(-2)?.converted).toBe(1);
  });

  it("uses the day the booking was confirmed when nobody marked the lead Won, and no day counts in All time only", async () => {
    setup([
      { id: "booked", created: "2026-10-02", confirmed: "2026-12-09" },
      { id: "undated", created: "2026-10-02", confirmed: null },
    ]);
    expect((await load("month")).converted).toBe(1);
    expect((await load("year")).converted).toBe(1);
    expect((await load("all")).converted).toBe(2);
  });

  it("keeps the percentage to the leads received in the period, so it never passes 100%", async () => {
    setup(
      [
        { id: "sept", created: "2026-09-10", confirmed: "2026-12-05", closed: "2026-12-05" },
        { id: "oct", created: "2026-10-10", confirmed: "2026-12-06", closed: "2026-12-06" },
        { id: "dec", created: "2026-12-02", confirmed: "2026-12-07", closed: "2026-12-07" },
      ],
      2,
    );
    const dash = await load("month");
    expect([dash.converted, dash.leads, dash.conversionPct]).toEqual([3, 2, 50]);
  });
});
