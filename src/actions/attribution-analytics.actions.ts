"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { hasPermission } from "@/lib/permissions";
import {
  addToTally,
  attributionRange,
  channelOf,
  loadAttributionRows,
  newTally,
  type AttributionTally,
  type AttributionView,
} from "@/lib/marketing/reallocation-buckets";
import type { AttributionRangeParams } from "@/schemas/attribution.schema";

// ============================================================
// Attribution Analytics — read-only rollups for the /marketing cockpit.
// ------------------------------------------------------------
// Groups LeadAttribution (joined to Lead -> Deal -> Booking and the lead's
// Contact) by channel and by campaign, computing per bucket:
//   leadCount, wonCount, winRate, bookedRevenue, spend, CAC, ROAS, avgLtv.
//
// Money: summed in Decimal, only converted to Number at the boundary, so no
// float drift. Divide-by-zero guarded — CAC/ROAS return null (rendered "—")
// when spend or won is 0.
//
// With dates: leadCount is the leads that came in then; wonCount, bookedRevenue
// and avgLtv are the leads that CLOSED then, whenever they came in. winRate is
// always about the leads that came in (cameInWonCount / leadCount), so it is
// not wonCount / leadCount for a date range.
//
// Gated by analytics:read (the cockpit RBAC) OR marketing:read.
// ============================================================

const D0 = () => new Prisma.Decimal(0);

type RangeParams = AttributionRangeParams;

function canRead(role: string): boolean {
  return (
    hasPermission(role, "analytics:read") || hasPermission(role, "marketing:read")
  );
}

interface Accumulator extends AttributionTally {
  label: string;
}

function newAcc(label: string): Accumulator {
  return { label, ...newTally() };
}

function finalize(
  key: string,
  acc: Accumulator,
  spend: Prisma.Decimal,
  // Spend is a LIFETIME running total (spendToDate) with no per-period breakdown.
  // When the view is date-filtered, revenue/leads are range-scoped but spend is not,
  // so CAC/ROAS (which mix the two) would be wrong — suppress them (render "—")
  // rather than show a misleading ratio. They remain valid in the all-time view.
  rangeScoped = false
): AttributionView {
  const spendNum = spend.toNumber();
  const bookedNum = acc.bookedRevenue.toNumber();
  const cac = !rangeScoped && acc.wonCount > 0 && spendNum > 0 ? spendNum / acc.wonCount : null;
  const roas = !rangeScoped && spendNum > 0 ? bookedNum / spendNum : null;
  const avgLtv =
    acc.ltvCount > 0 ? acc.ltvSum.toNumber() / acc.ltvCount : null;
  return {
    key,
    label: acc.label,
    leadCount: acc.leadCount,
    wonCount: acc.wonCount,
    cameInWonCount: acc.cameInWonCount,
    winRate: acc.leadCount > 0 ? acc.cameInWonCount / acc.leadCount : 0,
    bookedRevenue: bookedNum,
    spend: spendNum,
    cac: cac !== null ? Number(cac.toFixed(2)) : null,
    roas: roas !== null ? Number(roas.toFixed(2)) : null,
    avgLtv: avgLtv !== null ? Number(avgLtv.toFixed(2)) : null,
  };
}

// ------------------------------------------------------------
// Per-channel rollup
// ------------------------------------------------------------

export async function getChannelAttribution(params?: RangeParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!canRead(session.user.role as string)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const range = attributionRange(params);
    const [attributions, campaigns] = await Promise.all([
      loadAttributionRows(range),
      prisma.marketingCampaign.findMany({
        select: { channel: true, spendToDate: true },
      }),
    ]);

    // Spend per channel = sum of its campaigns' spendToDate.
    const spendByChannel = new Map<string, Prisma.Decimal>();
    for (const c of campaigns) {
      const key = c.channel || "Direct / Unknown";
      const prev = spendByChannel.get(key) ?? D0();
      spendByChannel.set(key, prev.add(c.spendToDate));
    }

    const accs = new Map<string, Accumulator>();
    for (const a of attributions) {
      const key = channelOf(a);
      let acc = accs.get(key);
      if (!acc) {
        acc = newAcc(key);
        accs.set(key, acc);
      }
      addToTally(acc, a);
    }

    // Ensure channels that have spend but no leads still surface.
    for (const [channel] of spendByChannel) {
      if (!accs.has(channel)) accs.set(channel, newAcc(channel));
    }

    const buckets: AttributionView[] = [];
    for (const [key, acc] of accs) {
      buckets.push(finalize(key, acc, spendByChannel.get(key) ?? D0(), range !== null));
    }
    buckets.sort((a, b) => b.bookedRevenue - a.bookedRevenue);

    return { success: true as const, data: buckets };
  } catch (error) {
    console.error("[GET_CHANNEL_ATTRIBUTION_ERROR]", error);
    return { success: false as const, error: "Failed to compute channel attribution" };
  }
}

// ------------------------------------------------------------
// Per-campaign rollup
// ------------------------------------------------------------

export async function getCampaignAttribution(params?: RangeParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!canRead(session.user.role as string)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const range = attributionRange(params);
    const [attributions, campaigns] = await Promise.all([
      loadAttributionRows(range),
      prisma.marketingCampaign.findMany({
        select: { id: true, name: true, channel: true, spendToDate: true },
      }),
    ]);

    const spendById = new Map<string, Prisma.Decimal>();
    const labelById = new Map<string, string>();
    for (const c of campaigns) {
      spendById.set(c.id, c.spendToDate);
      labelById.set(c.id, `${c.name} · ${c.channel}`);
    }

    const accs = new Map<string, Accumulator>();
    for (const a of attributions) {
      if (!a.campaignId) continue; // only linked rows roll up per-campaign
      const key = a.campaignId;
      const label =
        labelById.get(key) ??
        (a.campaignRef ? `${a.campaignRef.name} · ${a.campaignRef.channel}` : key);
      let acc = accs.get(key);
      if (!acc) {
        acc = newAcc(label);
        accs.set(key, acc);
      }
      addToTally(acc, a);
    }

    // Surface campaigns with spend but zero attributed leads.
    for (const c of campaigns) {
      if (!accs.has(c.id)) {
        accs.set(c.id, newAcc(`${c.name} · ${c.channel}`));
      }
    }

    const buckets: AttributionView[] = [];
    for (const [key, acc] of accs) {
      buckets.push(finalize(key, acc, spendById.get(key) ?? D0(), range !== null));
    }
    buckets.sort((a, b) => b.bookedRevenue - a.bookedRevenue);

    return { success: true as const, data: buckets };
  } catch (error) {
    console.error("[GET_CAMPAIGN_ATTRIBUTION_ERROR]", error);
    return { success: false as const, error: "Failed to compute campaign attribution" };
  }
}
