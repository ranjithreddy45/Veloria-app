import "server-only";
import { wonLeadsIn, type DayRange, type WonLead } from "@/lib/crm/closed-days.server";
import { istDayKey, istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { findLapsedHoldIds } from "@/lib/holds/release-lapsed-holds";
import { prisma } from "@/lib/prisma";

// ============================================================
// What /sales/reports counts as won and lost. Both actions behind the page read
// this one file, so its sections cannot disagree for the same dates and people.
// Won = a lead by the day it closed (closed-day.ts), credited to its owner.
// Lost = a lead by the day its deal was lost (Deal.lostDate).
// ============================================================

export interface ClosedDeal extends WonLead {
  /** Decor and other add-ons on the lead's own live bookings. */
  upsell: number;
}

export async function closedDealsIn(range: DayRange, ownerIds: readonly string[] | null): Promise<ClosedDeal[]> {
  const won = await wonLeadsIn(range, { ownerIds });
  if (won.length === 0) return [];
  const leadIds = won.map((l) => l.id);
  const quotes = await prisma.salesQuotation.findMany({
    where: { leadId: { in: leadIds }, bookingId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { leadId: true, bookingId: true },
  });
  const byQuote = new Map(quotes.map((q) => [q.bookingId, q.leadId]));
  const bookings = await prisma.booking.findMany({
    where: { status: { not: "CANCELLED" }, OR: [{ id: { in: quotes.flatMap((q) => q.bookingId ?? []) } }, { deal: { leadId: { in: leadIds } } }] },
    select: { id: true, status: true, holdExpiresAt: true, decorCharges: true, otherServices: true, deal: { select: { leadId: true } } },
  });
  const lapsed = await findLapsedHoldIds(bookings);
  const upsell = new Map<string, number>();
  for (const b of bookings) {
    const leadId = byQuote.get(b.id) ?? b.deal?.leadId;
    if (!leadId || lapsed.has(b.id)) continue;
    upsell.set(leadId, (upsell.get(leadId) ?? 0) + Number(b.decorCharges ?? 0) + Number(b.otherServices ?? 0));
  }
  return won.map((l) => ({ ...l, upsell: upsell.get(l.id) ?? 0 }));
}

/** The days deals were lost in a period. A Lost lead with no lost day is left out: its last edit is not that day. */
export async function lostDaysIn(range: DayRange, ownerIds: readonly string[] | null): Promise<Date[]> {
  const leads = await prisma.lead.findMany({
    where: { deletedAt: null, status: "LOST", deal: { lostDate: range }, ...(ownerIds ? { assignedToId: { in: [...ownerIds] } } : {}) },
    select: { deal: { select: { lostDate: true } } },
  });
  return leads.flatMap((l) => l.deal?.lostDate ?? []);
}

/** Won ÷ (won + lost) for each of the last six India months, this month last. */
export async function winRateTrend(ownerIds: readonly string[] | null, now: Date = new Date()) {
  const { year, month } = istMonthOf(now);
  const range = { gte: istMonthWindow(year, month - 5).start, lt: istMonthWindow(year, month).end };
  const [won, lost] = await Promise.all([wonLeadsIn(range, { ownerIds }), lostDaysIn(range, ownerIds)]);
  const monthOf = (at: Date) => istDayKey(at).slice(0, 7);
  const months = new Map<string, { won: number; lost: number }>();
  for (let i = 5; i >= 0; i--) months.set(monthOf(istMonthWindow(year, month - i).start), { won: 0, lost: 0 });
  for (const w of won) { const m = months.get(monthOf(w.closedAt)); if (m) m.won++; }
  for (const at of lost) { const m = months.get(monthOf(at)); if (m) m.lost++; }
  return [...months].map(([key, v]) => ({ month: key, ...v, winRate: v.won + v.lost ? Math.round((v.won / (v.won + v.lost)) * 100) : 0 }));
}
