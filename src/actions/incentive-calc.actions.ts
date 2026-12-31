"use server";

// ============================================================
// Auto-incentive calculator — turn a period's sales performance (revenue,
// upsell, bookings) into suggested incentive amounts using a MANAGER-CONFIGURED
// rule, then create them as pending PerformanceIncentive rows for review/award.
// The formula lives in the UI (manager sets the numbers) so nothing is hardcoded.
// ============================================================

import { auth } from "@/../auth";
import { advancesBetween, closedLeads } from "@/lib/crm/advances.server";
import { istMonthWindow } from "@/lib/crm/ist-month";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-logger";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireManager() {
  const session = await auth();
  const u = session?.user as { id: string; role?: string } | undefined;
  if (!u?.id) return null;
  return hasPermission(u.role ?? "", "performance:manage") ? u : null;
}

const num = (x: unknown) => Number(x ?? 0) || 0;
const IST = 5.5 * 3600 * 1000;

// "YYYY-MM" → [start, end) of that India month.
function monthBounds(period: string): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  return m ? istMonthWindow(Number(m[1]), Number(m[2])) : null;
}

/** leadId → decor and other services on its live bookings, each booking once. */
async function upsellByLead(leadIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (leadIds.length === 0) return out;
  const quotes = await prisma.salesQuotation.findMany({
    where: { leadId: { in: leadIds }, bookingId: { not: null } },
    select: { leadId: true, bookingId: true },
  });
  const leadOf = new Map(quotes.map((q) => [q.bookingId, q.leadId]));
  const bookings = await prisma.booking.findMany({
    where: {
      status: { in: ["CONFIRMED", "IN_PROGRESS", "COMPLETED"] },
      OR: [{ id: { in: quotes.flatMap((q) => q.bookingId ?? []) } }, { deal: { is: { leadId: { in: leadIds } } } }],
    },
    select: { id: true, decorCharges: true, otherServices: true, deal: { select: { leadId: true } } },
  });
  for (const b of bookings) {
    const leadId = leadOf.get(b.id) ?? b.deal?.leadId;
    if (leadId) out.set(leadId, (out.get(leadId) ?? 0) + num(b.decorCharges) + num(b.otherServices));
  }
  return out;
}

export interface IncentiveRule {
  period: string; // YYYY-MM
  upsellPct: number; // % of upsell value paid as incentive
  perBookingBonus: number; // ₹ per booking closed
  revenueThreshold: number; // ₹ — revenue above this earns...
  revenuePct: number; // ...this % of the excess
}

export interface IncentiveSuggestion {
  userId: string;
  name: string;
  bookings: number;
  revenue: number;
  upsell: number;
  bonus: number;
  breakdown: string;
}

// ------------------------------------------------------------
// Compute suggestions (no writes)
// ------------------------------------------------------------
export async function computeIncentiveSuggestions(rule: IncentiveRule): Promise<Result<IncentiveSuggestion[]>> {
  const user = await requireManager();
  if (!user) return { success: false, error: "Only managers can calculate incentives." };
  const bounds = monthBounds(rule.period);
  if (!bounds) return { success: false, error: "Pick a valid month." };

  // The same closings and values as the sales target, for the owner of the lead.
  const closed = closedLeads(await advancesBetween(bounds.start, bounds.end), bounds.start, bounds.end);
  const upsell = await upsellByLead(closed.flatMap((c) => (c.leadId && c.ownerId ? [c.leadId] : [])));

  const agg = new Map<string, { bookings: number; revenue: number; upsell: number }>();
  for (const c of closed) {
    if (!c.ownerId) continue;
    const r = agg.get(c.ownerId) ?? { bookings: 0, revenue: 0, upsell: 0 };
    r.bookings++;
    r.revenue += c.value;
    r.upsell += (c.leadId && upsell.get(c.leadId)) || 0;
    agg.set(c.ownerId, r);
  }

  const ids = [...agg.keys()];
  const users = ids.length
    ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const nameMap = new Map(users.map((u) => [u.id, u.name ?? "Unnamed"]));

  const upsellPct = Math.max(0, rule.upsellPct) / 100;
  const revenuePct = Math.max(0, rule.revenuePct) / 100;
  const perBooking = Math.max(0, rule.perBookingBonus);
  const threshold = Math.max(0, rule.revenueThreshold);

  const suggestions: IncentiveSuggestion[] = [...agg.entries()].map(([userId, r]) => {
    const upsellPart = Math.round(r.upsell * upsellPct);
    const bookingPart = Math.round(r.bookings * perBooking);
    const revenuePart = Math.round(Math.max(0, r.revenue - threshold) * revenuePct);
    const bonus = upsellPart + bookingPart + revenuePart;
    return {
      userId, name: nameMap.get(userId) ?? "Unknown",
      bookings: r.bookings, revenue: Math.round(r.revenue), upsell: Math.round(r.upsell), bonus,
      breakdown: `₹${upsellPart.toLocaleString("en-IN")} upsell + ₹${bookingPart.toLocaleString("en-IN")} bookings + ₹${revenuePart.toLocaleString("en-IN")} revenue`,
    };
  }).filter((s) => s.bonus > 0).sort((a, b) => b.bonus - a.bonus);

  return { success: true, data: suggestions };
}

// ------------------------------------------------------------
// Create pending incentives from selected suggestions
// ------------------------------------------------------------
export async function createComputedIncentives(input: { period: string; items: { userId: string; bonusAmount: number }[] }): Promise<Result<{ created: number }>> {
  const user = await requireManager();
  if (!user) return { success: false, error: "Only managers can create incentives." };
  const items = (input.items || []).filter((i) => i.userId && i.bonusAmount > 0);
  if (!items.length) return { success: false, error: "Nothing selected." };

  await prisma.performanceIncentive.createMany({
    data: items.map((i) => ({
      title: `Sales incentive — ${input.period}`,
      period: input.period,
      bonusAmount: i.bonusAmount,
      userId: i.userId,
      isAwarded: false,
    })),
  });

  await logActivity({ userId: user.id, action: "incentives_computed", entityType: "PerformanceIncentive", entityId: input.period }).catch(() => {});
  revalidatePath("/performance/incentives");
  return { success: true, data: { created: items.length } };
}

export interface MyWalletSummary {
  period: string;
  awardedIncentive: number;
  pendingIncentive: number;
}

/**
 * The logged-in user's incentives this month, awarded and pending. Their target
 * is the one set on the Leads page (loadTargetBoard).
 */
export async function getMyIncentiveWallet(): Promise<Result<MyWalletSummary>> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { success: false, error: "Unauthorized" };

  const now = new Date();
  const istNow = new Date(now.getTime() + IST);
  const period = `${istNow.getUTCFullYear()}-${String(istNow.getUTCMonth() + 1).padStart(2, "0")}`;
  const incentives = await prisma.performanceIncentive.findMany({
    where: { userId, period },
    select: { bonusAmount: true, isAwarded: true },
  });

  let awardedIncentive = 0;
  let pendingIncentive = 0;
  for (const inc of incentives) {
    if (inc.isAwarded) awardedIncentive += num(inc.bonusAmount);
    else pendingIncentive += num(inc.bonusAmount);
  }

  return {
    success: true,
    data: {
      period,
      awardedIncentive: Math.round(awardedIncentive),
      pendingIncentive: Math.round(pendingIncentive),
    },
  };
}
