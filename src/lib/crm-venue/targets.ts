// ============================================================
// Venue monthly targets vs actuals (Customer Relationship Manager home and the
// Settings → Venue CRMs & targets screen).
// ------------------------------------------------------------
// Three numbers per venue per India calendar month, each with ONE definition:
//
//   Booked value  Σ value WITHOUT GST of the bookings closed at the venue: each
//                 lead once, in the month of its first-ever payment (closedLeads,
//                 the rule behind "Sold this month" and the sales targets).
//   Events booked The number of those same bookings.
//   Collected     Σ Payment.amount of COMPLETED payments on invoices that
//                 belong to the venue (see invoiceScopeWhere), counted in the
//                 month paid (paidAt, falling back to createdAt). A payment
//                 refunded later drops out of the month it was paid in.
//
// Labels come from lib/metrics/revenue so "booked" and "collected" never get
// called "revenue" on one screen and mean something else on another.
// ============================================================

import { prisma } from "@/lib/prisma";
import { advancesBetween, closedLeads, type Advance } from "@/lib/crm/advances.server";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import { cashCollected } from "@/lib/metrics/revenue";
import { istMonthInstants, IST_OFFSET_MS } from "@/lib/venue-owner/buckets";
import { invoiceScopeWhere, invoiceVenueIds } from "./scope";

export interface TargetNumbers {
  bookedValue: number;
  events: number;
  collected: number;
}

export interface VenueMonthProgress {
  venueId: string;
  venueName: string;
  crm: { id: string; name: string | null } | null;
  /** Null when no target has been set for the month. */
  target: TargetNumbers | null;
  actual: TargetNumbers;
}

/** The India calendar month an instant falls in. */
export function istYearMonth(now: Date): { year: number; month: number } {
  const s = new Date(now.getTime() + IST_OFFSET_MS);
  return { year: s.getUTCFullYear(), month: s.getUTCMonth() + 1 };
}

/** How far through an India calendar month an instant is, 0..1 (1 for past months). */
export function monthElapsedFraction(year: number, month: number, now: Date): number {
  const { start, end } = istMonthInstants(year, month);
  if (now <= start) return 0;
  if (now >= end) return 1;
  return (now.getTime() - start.getTime()) / (end.getTime() - start.getTime());
}

/** Percent of target reached, or null when there is no target (never divide by zero). */
export function pctOf(actual: number, target: number | null | undefined): number | null {
  if (!target || target <= 0) return null;
  return Math.round((actual / target) * 100);
}

/** Booked value + events per venue for one month. `known` = that month's closes, when the caller already has them. */
async function bookedByVenue(year: number, month: number, known?: readonly Advance[]): Promise<Map<string, Pick<TargetNumbers, "bookedValue" | "events">>> {
  const { start, end } = istMonthInstants(year, month);
  const closes = known ?? closedLeads(await advancesBetween(start, end), start, end);
  const out = new Map<string, Pick<TargetNumbers, "bookedValue" | "events">>();
  if (closes.length === 0) return out;
  const [venueOf, halls] = await Promise.all([invoiceVenueIds(closes.map((c) => c.invoiceId)), hallsForLeads(closes.flatMap((c) => c.leadId ?? []))]);
  for (const c of closes) {
    const v = venueOf.get(c.invoiceId) ?? (c.leadId ? halls.get(c.leadId)?.id : null);
    if (!v) continue;
    const row = out.get(v) ?? { bookedValue: 0, events: 0 };
    row.bookedValue += c.value;
    row.events += 1;
    out.set(v, row);
  }
  return out;
}

/**
 * Money collected per venue for one month. Payments are fetched once for all
 * the venues and each payment's invoice is attributed to exactly ONE venue
 * (invoiceVenueIds), so an invoice reachable from two venues is never counted
 * twice in a CRM's total.
 */
async function collectedByVenue(venueIds: string[], year: number, month: number): Promise<Map<string, number>> {
  const { start, end } = istMonthInstants(year, month);
  const inMonth = { gte: start, lt: end };
  const invoiceWhere = await invoiceScopeWhere({ scoped: true, venueIds, userId: "" });
  const payments = await prisma.payment.findMany({
    where: {
      status: "COMPLETED",
      invoice: { is: invoiceWhere },
      OR: [{ paidAt: inMonth }, { paidAt: null, createdAt: inMonth }],
    },
    select: { amount: true, invoiceId: true },
  });
  const venueOf = await invoiceVenueIds(payments.map((p) => p.invoiceId));
  const out = new Map<string, number>();
  for (const p of payments) {
    const v = venueOf.get(p.invoiceId);
    if (!v || !venueIds.includes(v)) continue;
    out.set(v, (out.get(v) ?? 0) + cashCollected([p]));
  }
  return out;
}

/**
 * Targets and actuals for these venues in one India month. Pass the caller's
 * already-scoped venue ids — this function does no permission checks.
 */
export async function getVenueMonthProgress(venueIds: string[], year: number, month: number, known?: readonly Advance[]): Promise<VenueMonthProgress[]> {
  if (venueIds.length === 0) return [];
  const [venues, targets] = await Promise.all([
    prisma.venue.findMany({
      where: { id: { in: venueIds } },
      select: {
        id: true,
        name: true,
        crmAssignment: { select: { user: { select: { id: true, name: true } } } },
      },
      orderBy: { name: "asc" },
    }),
    prisma.venueMonthlyTarget.findMany({ where: { venueId: { in: venueIds }, year, month } }),
  ]);
  const byVenue = new Map(targets.map((t) => [t.venueId, t]));
  const [booked, collected] = await Promise.all([bookedByVenue(year, month, known), collectedByVenue(venues.map((v) => v.id), year, month)]);
  return venues.map((v) => {
    const t = byVenue.get(v.id);
    return {
      venueId: v.id,
      venueName: v.name,
      crm: v.crmAssignment?.user ? { id: v.crmAssignment.user.id, name: v.crmAssignment.user.name } : null,
      target: t
        ? { bookedValue: Number(t.bookedValueTarget), events: t.eventsTarget, collected: Number(t.collectedTarget) }
        : null,
      actual: { bookedValue: 0, events: 0, ...booked.get(v.id), collected: collected.get(v.id) ?? 0 },
    };
  });
}

/** Sum several venues' numbers (a CRM with more than one venue). Null target if none of them has one. */
export function sumProgress(rows: VenueMonthProgress[]): { target: TargetNumbers | null; actual: TargetNumbers } {
  const zero = (): TargetNumbers => ({ bookedValue: 0, events: 0, collected: 0 });
  const actual = zero();
  let target: TargetNumbers | null = null;
  for (const r of rows) {
    actual.bookedValue += r.actual.bookedValue;
    actual.events += r.actual.events;
    actual.collected += r.actual.collected;
    if (r.target) {
      target ??= zero();
      target.bookedValue += r.target.bookedValue;
      target.events += r.target.events;
      target.collected += r.target.collected;
    }
  }
  return { target, actual };
}
