import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const m = vi.hoisted(() => ({
  prisma: {
    lead: { findMany: vi.fn() },
    leadAttribution: { findMany: vi.fn() },
    marketingCampaign: { findMany: vi.fn() },
  },
  paid: new Map<string, Date>(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: m.prisma }));
vi.mock("@/lib/fix-list/checks/lead-payments.server", () => ({ leadsWithPayment: async () => m.paid }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "u1", role: "SUPER_ADMIN" } }) }));

import { getCampaignAttribution, getChannelAttribution } from "@/actions/attribution-analytics.actions";
import { attributionRange, loadChannelBuckets, resolveRange } from "./reallocation-buckets";

const SEP = { from: "2026-09-01", to: "2026-09-30" };
const DEC = { from: "2026-12-01", to: "2026-12-31" };

interface Row {
  id: string;
  createdAt: Date;
  wonAt?: Date;
  revenue?: number;
  deleted?: boolean;
}
let rows: Row[];

/** Answers the two shapes of `where` the loader sends: none, or came in / closed. */
function attributions(args: {
  where?: { OR: [{ lead: { createdAt: { gte?: Date; lte?: Date }; deletedAt?: null } }, { leadId: { in: string[] } }] };
}) {
  const [came, closed] = args.where?.OR ?? [];
  return rows
    .filter((r) => {
      if (!came || !closed) return true;
      const { gte, lte } = came.lead.createdAt;
      const kept = came.lead.deletedAt !== null || !r.deleted;
      return (kept && (!gte || r.createdAt >= gte) && (!lte || r.createdAt <= lte)) || closed.leadId.in.includes(r.id);
    })
    .map((r) => ({
      leadId: r.id,
      source: "META",
      utmSource: null,
      bookedRevenue: r.revenue ? new Prisma.Decimal(r.revenue) : null,
      campaignId: "c1",
      campaignRef: { name: "Weddings", channel: "META" },
      lead: {
        status: r.wonAt ? "WON" : "NEW",
        source: "META",
        eventType: "Wedding",
        createdAt: r.createdAt,
        contact: { totalRevenue: r.revenue ? new Prisma.Decimal(r.revenue) : null },
      },
    }));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.paid.clear();
  rows = [
    // Came in in September, closed in December.
    { id: "late", createdAt: new Date("2026-09-10T06:00:00Z"), wonAt: new Date("2026-12-12T06:00:00Z"), revenue: 500000 },
    { id: "open-sep", createdAt: new Date("2026-09-12T06:00:00Z") },
    { id: "open-dec", createdAt: new Date("2026-12-05T06:00:00Z") },
  ];
  m.prisma.lead.findMany.mockImplementation(async () =>
    rows.filter((r) => r.wonAt && !r.deleted).map((r) => ({ id: r.id, closedOn: null, wonAt: r.wonAt, eventDate: null })),
  );
  m.prisma.leadAttribution.findMany.mockImplementation(async (args) => attributions(args));
  m.prisma.marketingCampaign.findMany.mockResolvedValue([
    { id: "c1", name: "Weddings", channel: "META", spendToDate: new Prisma.Decimal(10000) },
  ]);
});

async function channel(params?: { from?: string; to?: string }) {
  const res = await getChannelAttribution(params);
  if (!res.success) throw new Error(res.error);
  return res.data[0];
}

describe("/marketing for a date range", () => {
  it("counts a September lead that closed in December as a December win only", async () => {
    expect(await channel(DEC)).toMatchObject({ leadCount: 1, wonCount: 1, bookedRevenue: 500000, avgLtv: 500000 });
    expect(await channel(SEP)).toMatchObject({ leadCount: 2, wonCount: 0, bookedRevenue: 0, avgLtv: null });
  });

  it("keeps the win rate about the leads that came in, never closings over new leads", async () => {
    expect(await channel(SEP)).toMatchObject({ cameInWonCount: 1, winRate: 0.5 });
    expect(await channel(DEC)).toMatchObject({ cameInWonCount: 0, winRate: 0 });
  });

  it("dates the win by its first payment, even when it was marked Won later", async () => {
    m.paid.set("late", new Date("2026-11-20T06:00:00Z"));
    expect((await channel(DEC)).wonCount).toBe(0);
    expect((await channel({ from: "2026-11-01", to: "2026-11-30" })).wonCount).toBe(1);
  });

  it("leaves deleted leads out of Leads, Won and the win rate alike", async () => {
    rows.push({ id: "gone", createdAt: new Date("2026-12-02T06:00:00Z"), wonAt: new Date("2026-12-03T06:00:00Z"), revenue: 100000, deleted: true });
    expect(await channel(DEC)).toMatchObject({ leadCount: 1, wonCount: 1, cameInWonCount: 0, bookedRevenue: 500000 });
  });

  it("shows the same figures by campaign and in the spend plan", async () => {
    const byCampaign = await getCampaignAttribution(DEC);
    expect(byCampaign.success && byCampaign.data[0]).toMatchObject({ leadCount: 1, wonCount: 1, bookedRevenue: 500000 });
    const [bucket] = await loadChannelBuckets(DEC);
    expect(bucket).toMatchObject({ channel: "META", leadCount: 1, wonCount: 1, cac: 10000, roas: 50 });
    expect((await loadChannelBuckets(SEP))[0]).toMatchObject({ leadCount: 2, wonCount: 0, cac: null });
  });

  it("leaves all time as it was: every lead, won as it stands today", async () => {
    expect(await channel()).toMatchObject({ leadCount: 3, wonCount: 1, winRate: 1 / 3, bookedRevenue: 500000, cac: 10000, roas: 50 });
    expect(m.prisma.lead.findMany).not.toHaveBeenCalled();
  });
});

describe("the dates", () => {
  it("reads From and To as India days, and no dates as all time", () => {
    expect(attributionRange(DEC)).toEqual({ gte: new Date("2026-11-30T18:30:00Z"), lte: new Date("2026-12-31T18:29:59.999Z") });
    expect(attributionRange({ from: "2026-12-01" })).toEqual({ gte: new Date("2026-11-30T18:30:00Z") });
    expect(attributionRange({})).toBeNull();
    expect(attributionRange()).toBeNull();
  });

  it("plans over the last 90 days up to the end of today in India when no dates are given", () => {
    // 1:30 AM on 29 Dec in India.
    expect(resolveRange(undefined, new Date("2026-12-28T20:00:00Z"))).toEqual({
      periodStart: new Date("2026-09-29T18:30:00Z"),
      periodEnd: new Date("2026-12-29T18:29:59.999Z"),
    });
  });
});
