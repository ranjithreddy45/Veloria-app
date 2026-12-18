// Which won leads have NO live booking behind them.
//
// The Booking Calendar used to drop every WON lead ("it has converted to a
// booking"). Marking a lead Won does not create a booking: that happens only
// when the slot is blocked. On 18 Dec 2026, 24 of the 30 won events dated from
// 1 Dec had no booking, so they were on neither list and the calendar looked
// empty for dates that were sold. Those are shown again, marked as
// "won, slot not blocked", until a booking exists.
import { istDayKey } from "@/lib/crm/ist-month";

export interface WonLeadRef {
  id: string;
  contactId: string | null;
  eventDate: Date | string | null;
  /** Lead.slot as typed: "Lunch" | "Dinner" | "Full day" | null. */
  slot?: string | null;
}

export interface LiveBookingRef {
  id: string;
  contactId: string;
  /** Booking.date is a @db.Date: UTC midnight of the event day. */
  date: Date | string;
  /** MORNING | AFTERNOON | EVENING | FULL_DAY */
  timeSlot?: string | null;
  /** The lead behind the booking's deal, when it has one. */
  dealLeadId?: string | null;
}

/**
 * Could this booking be the lead's event? Only a lead that says Lunch or
 * Dinner can be told apart from a booking in the other half of the day;
 * anything unknown, and a full-day booking, is taken to be the same event.
 */
export function slotCouldMatch(leadSlot: string | null | undefined, bookingSlot: string | null | undefined): boolean {
  const l = (leadSlot ?? "").trim().toLowerCase();
  if (!bookingSlot || bookingSlot === "FULL_DAY") return true;
  if (l === "lunch") return bookingSlot === "MORNING" || bookingSlot === "AFTERNOON";
  if (l === "dinner") return bookingSlot === "EVENING";
  return true;
}

/**
 * Ids of the won leads that no live (not cancelled, not lapsed) booking covers.
 *
 * A booking covers a lead when it came from one of the lead's quotations or
 * from the lead's deal. Failing that, a booking for the same customer on the
 * same event day covers it, unless the lead is for the other half of the day
 * (lunch booked, dinner sold but never blocked: dinner is still uncovered).
 */
export function wonLeadsWithoutBooking(
  leads: readonly WonLeadRef[],
  liveBookings: readonly LiveBookingRef[],
  quoteLinks: readonly { leadId: string | null; bookingId: string | null }[]
): Set<string> {
  const liveIds = new Set(liveBookings.map((b) => b.id));
  const covered = new Set<string>();
  for (const q of quoteLinks) {
    if (q.leadId && q.bookingId && liveIds.has(q.bookingId)) covered.add(q.leadId);
  }
  const byContactDay = new Map<string, LiveBookingRef[]>();
  for (const b of liveBookings) {
    if (b.dealLeadId) covered.add(b.dealLeadId);
    const key = `${b.contactId}|${new Date(b.date).toISOString().slice(0, 10)}`;
    byContactDay.set(key, [...(byContactDay.get(key) ?? []), b]);
  }
  const out = new Set<string>();
  for (const l of leads) {
    if (covered.has(l.id)) continue;
    const sameDay = l.contactId && l.eventDate ? (byContactDay.get(`${l.contactId}|${istDayKey(l.eventDate)}`) ?? []) : [];
    if (sameDay.some((b) => slotCouldMatch(l.slot, b.timeSlot))) continue;
    out.add(l.id);
  }
  return out;
}
