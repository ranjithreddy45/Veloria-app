// ============================================================
// The Customer Relationship Manager's home page data: their venues' targets
// vs actuals for this India month, the events coming up at their venues, and
// the lead worklist at their venues. Everything is narrowed by the CRM's own
// venue scope; nothing company-wide is read.
// ============================================================

import { prisma } from "@/lib/prisma";
import { istToday } from "@/lib/venue-owner/buckets";
import { leadScopeWhere, type VenueScope } from "./scope";
import {
  getVenueMonthProgress,
  istYearMonth,
  monthElapsedFraction,
  sumProgress,
  type TargetNumbers,
  type VenueMonthProgress,
} from "./targets";

const OPEN_LEAD_STATUSES = [
  "NEW",
  "NOT_CONNECTED",
  "CONTACT_NOT_CONNECTED",
  "CONTACTED",
  "QUALIFIED",
  "PROPOSAL_SENT",
  "NEGOTIATION",
] as const;

export interface CrmHomeData {
  year: number;
  month: number;
  /** 0..1 — how much of the month has gone, for "on pace" hints. */
  elapsed: number;
  venues: VenueMonthProgress[];
  total: { target: TargetNumbers | null; actual: TargetNumbers };
  upcoming: {
    id: string;
    bookingNumber: string;
    eventName: string;
    date: string;
    timeSlot: string;
    status: string;
    guestCount: number;
    venueName: string;
  }[];
  leads: { open: number; overdueFollowUps: number; newThisMonth: number };
}

export async function getCrmHomeData(scope: VenueScope, now: Date = new Date()): Promise<CrmHomeData> {
  const { year, month } = istYearMonth(now);
  const elapsed = monthElapsedFraction(year, month, now);
  const venueIds = scope.venueIds;
  const today = istToday(now);
  const inTwoWeeks = new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000);
  const monthStart = new Date(Date.UTC(year, month - 1, 1) - 5.5 * 60 * 60 * 1000);
  const leadScope = leadScopeWhere(scope);

  const [venues, upcoming, open, overdue, newThisMonth] = await Promise.all([
    getVenueMonthProgress(venueIds, year, month),
    venueIds.length
      ? prisma.booking.findMany({
          where: {
            venueId: { in: venueIds },
            status: { in: ["HOLD", "TENTATIVE", "CONFIRMED", "IN_PROGRESS"] },
            date: { gte: today, lt: inTwoWeeks },
          },
          select: {
            id: true,
            bookingNumber: true,
            eventName: true,
            date: true,
            timeSlot: true,
            status: true,
            guestCount: true,
            venue: { select: { name: true } },
          },
          orderBy: [{ date: "asc" }, { timeSlot: "asc" }],
          take: 20,
        })
      : Promise.resolve([]),
    prisma.lead.count({ where: { AND: [{ deletedAt: null, status: { in: [...OPEN_LEAD_STATUSES] } }, leadScope] } }),
    prisma.lead.count({
      where: { AND: [{ deletedAt: null, status: { in: [...OPEN_LEAD_STATUSES] }, followUpDate: { lt: now } }, leadScope] },
    }),
    prisma.lead.count({ where: { AND: [{ deletedAt: null, createdAt: { gte: monthStart } }, leadScope] } }),
  ]);

  return {
    year,
    month,
    elapsed,
    venues,
    total: sumProgress(venues),
    upcoming: upcoming.map((b) => ({
      id: b.id,
      bookingNumber: b.bookingNumber,
      eventName: b.eventName,
      date: b.date.toISOString().slice(0, 10),
      timeSlot: String(b.timeSlot),
      status: String(b.status),
      guestCount: b.guestCount,
      venueName: b.venue.name,
    })),
    leads: { open, overdueFollowUps: overdue, newThisMonth },
  };
}
