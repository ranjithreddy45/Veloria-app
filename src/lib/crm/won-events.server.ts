import "server-only";
import { prisma } from "@/lib/prisma";
import { findLapsedHoldIds } from "@/lib/holds/release-lapsed-holds";
import { wonLeadsWithoutBooking } from "@/lib/crm/won-without-booking";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import type { LeadHall } from "@/lib/crm/lead-hall";

// ============================================================
// Sold events that have no booking yet, for any date window.
// ------------------------------------------------------------
// Marking a lead Won does not create a booking (blocking the slot does), and
// in December 2026 almost no won event had one. The Booking Calendar shows
// them as "won, slot not blocked"; the dashboard's events and hall grid count
// them the same way (owner, 22 Dec 2026). One rule, here, for both.
// ============================================================

export interface WonLeadInput {
  id: string;
  contactId: string | null;
  eventDate: Date | string | null;
  slot?: string | null;
  preferredVenue?: { id: string } | null;
}

/**
 * Of these WON leads: which have no live booking behind them, and which were
 * sold at a hall that isn't ours (no slot of ours to block, ever).
 */
export async function uncoveredWonLeads(won: readonly WonLeadInput[]): Promise<{ uncovered: Set<string>; outsideHall: Map<string, string> }> {
  const outsideHall = new Map<string, string>();
  if (won.length === 0) return { uncovered: new Set(), outsideHall };
  const wonIds = won.map((l) => l.id);
  const contactIds = [...new Set(won.map((l) => l.contactId).filter((c): c is string => !!c))];
  // SalesQuotation.bookingId is a plain ref (no relation), hence two reads.
  const quoteLinks = await prisma.salesQuotation.findMany({
    where: { leadId: { in: wonIds }, bookingId: { not: null } },
    select: { leadId: true, bookingId: true },
  });
  const quoteBookingIds = quoteLinks.map((q) => q.bookingId).filter((b): b is string => !!b);
  const liveBookings = await prisma.booking.findMany({
    where: {
      status: { not: "CANCELLED" },
      OR: [{ contactId: { in: contactIds } }, { deal: { leadId: { in: wonIds } } }, { id: { in: quoteBookingIds } }],
    },
    select: {
      id: true, contactId: true, date: true, timeSlot: true, status: true, holdExpiresAt: true,
      deal: { select: { leadId: true } },
    },
  });
  // A hold that has lapsed no longer occupies its slot and is off the grid
  // (getBookingsForCalendar), so it cannot stand in for the lead either.
  const lapsed = await findLapsedHoldIds(liveBookings);
  const uncovered = wonLeadsWithoutBooking(
    won.map((l) => ({ id: l.id, contactId: l.contactId, eventDate: l.eventDate, slot: l.slot ?? null })),
    liveBookings
      .filter((b) => !lapsed.has(b.id))
      .map((b) => ({ id: b.id, contactId: b.contactId, date: b.date, timeSlot: b.timeSlot, dealLeadId: b.deal?.leadId ?? null })),
    quoteLinks,
  );
  // Sold at a hall that is not ours: there is no slot of ours to block,
  // ever, so it is shown as won but never as "slot not blocked". Decided
  // carefully, because a wrong "outside" silences the warning for one of
  // our own halls: the quotations that went to the customer decide
  // (approved, sent or converted); drafts and rejected ones only when the
  // lead names no hall of ours and nothing else was quoted.
  const wonQuotes = await prisma.salesQuotation.findMany({
    where: { leadId: { in: wonIds }, supersededAt: null },
    orderBy: { createdAt: "desc" },
    select: { leadId: true, status: true, venueId: true, customVenueName: true },
  });
  const preferredOf = new Map(won.map((l) => [l.id, l.preferredVenue?.id ?? null]));
  for (const id of wonIds) {
    const mine = wonQuotes.filter((q) => q.leadId === id);
    const firm = mine.filter((q) => q.status === "APPROVED" || q.status === "SENT" || q.status === "CONVERTED");
    const deciding = firm.length > 0 ? firm : preferredOf.get(id) ? [] : mine;
    if (deciding.length === 0 || deciding.some((q) => q.venueId)) continue;
    const name = deciding.map((q) => q.customVenueName?.trim()).find(Boolean);
    if (name) outsideHall.set(id, name);
  }
  return { uncovered, outsideHall };
}

export interface WonEvent {
  leadId: string;
  title: string | null;
  eventType: string | null;
  eventDate: Date;
  /** Lead.slot as typed: "Lunch" | "Dinner" | "Full day" | null. */
  slot: string | null;
  guestCount: number | null;
  customer: string | null;
  /** The hall the lead is about (its own, else its quotation, else its visit). */
  hall: LeadHall | null;
  /** Sold at a hall that isn't ours. */
  outside: boolean;
}

/** Won events in [start, end) (Lead.eventDate, saved at India midnight) with no live booking. */
export async function wonEventsWithoutBooking(start: Date, end: Date): Promise<WonEvent[]> {
  const rows = await prisma.lead.findMany({
    where: { status: "WON", deletedAt: null, eventDate: { gte: start, lt: end } },
    select: {
      id: true, title: true, eventType: true, eventDate: true, slot: true, guestCount: true, contactId: true,
      contact: { select: { firstName: true, lastName: true } },
      preferredVenue: { select: { id: true } },
    },
    orderBy: { eventDate: "asc" },
  });
  if (rows.length === 0) return [];
  const { uncovered, outsideHall } = await uncoveredWonLeads(rows);
  const open = rows.filter((l) => uncovered.has(l.id));
  const halls = await hallsForLeads(open.map((l) => l.id)).catch((e: unknown) => {
    console.error("[WON_EVENTS_HALLS_ERROR]", e);
    return new Map<string, LeadHall>();
  });
  return open.map((l) => {
    const outside = outsideHall.get(l.id);
    return {
      leadId: l.id,
      title: l.title,
      eventType: l.eventType,
      eventDate: l.eventDate!,
      slot: l.slot,
      guestCount: l.guestCount,
      customer: [l.contact?.firstName, l.contact?.lastName].filter(Boolean).join(" ").trim() || null,
      hall: outside ? { id: null, name: outside, source: "quote" } : (halls.get(l.id) ?? null),
      outside: !!outside,
    };
  });
}
