// ============================================================
// Booking calendar: the shapes its parts share.
// ------------------------------------------------------------
// The first three are what the server actions already send
// (getBookingsForCalendar, getLeadsForCalendar, getBlackoutDates). A
// CalendarEvent is one thing drawn on the calendar, whatever it came from.
// ============================================================

import type { LeadHall } from "@/lib/crm/lead-hall";
import type { TimeSlotEnum } from "@/lib/sales/slot";

export interface CalendarBooking {
  id: string;
  bookingNumber: string;
  eventName: string;
  eventType: string;
  status: string;
  date: Date | string;
  timeSlot: string;
  guestCount: number;
  venue: { id: string; name: string };
}

export interface CalendarLead {
  id: string;
  title: string;
  status: string;
  eventType: string | null;
  eventDate: Date | string | null;
  slot: string | null;
  guestCount: number | null;
  contact: { firstName: string | null; lastName: string | null; company: string | null } | null;
  preferredVenue: { id: string; name: string } | null;
  /** A WON lead with no live booking: sold, but its slot was never blocked. */
  wonNoBooking?: boolean;
  /** Which hall the lead is about (its own field, else its quote). */
  hall?: LeadHall | null;
  /** WON at a hall that is not ours: there is no slot of ours to block. */
  wonOutside?: boolean;
}

export interface BlackoutDateEntry {
  id: string;
  date: Date | string;
  timeSlot: string | null;
  reason: string | null;
  venue: { id: string; name: string };
}

export interface VenueOption {
  id: string;
  name: string;
}

/** How the month's data is laid out. */
export type CalendarLayout = "month" | "week" | "list";
export const CALENDAR_LAYOUTS: readonly CalendarLayout[] = ["month", "week", "list"];

/**
 * The four kinds the Filters button shows or hides, and the four colours of
 * the design: green, amber, purple, grey.
 */
export type EventKind = "confirmed" | "needsSlot" | "enquiry" | "blocked";
export const EVENT_KINDS: readonly EventKind[] = ["confirmed", "needsSlot", "enquiry", "blocked"];

/**
 * What an event really is. Each one belongs to a kind:
 *   booking     a live booking that is past the hold stage        → confirmed
 *   wonOutside  a deal won at a hall that is not ours             → confirmed
 *   wonNoSlot   a won deal with no slot blocked yet               → needsSlot
 *   enquiry     an open lead that asked for this date             → enquiry
 *   blackout    a blocked date                                    → blocked
 *   hold        a booking still on hold or tentative              → blocked
 */
export type EventVariant = "booking" | "hold" | "wonNoSlot" | "wonOutside" | "enquiry" | "blackout";

export interface CalendarEvent {
  /** Unique on the calendar: "b-<id>", "l-<id>", "x-<id>". */
  id: string;
  /** The calendar day it sits on, "YYYY-MM-DD". */
  dayKey: string;
  kind: EventKind;
  variant: EventVariant;
  /** The words on the chip: the event's name, the lead's name, the blackout's reason. */
  title: string;
  /** The slot, when it is one the team has named. */
  slot: TimeSlotEnum | null;
  /** "Afternoon", "Whole day", a lead's own words, or null when no time is set. */
  slotLabel: string | null;
  /** "11 am – 3 pm" for a slot with hours. */
  slotHours: string | null;
  /** The hall, shortened for a chip or a row; null when none is recorded. */
  hall: string | null;
  /** The hall's full name, for a tooltip. */
  hallFull: string | null;
  /** "from quote" when the hall is not the lead's own field. */
  hallNote: string | null;
  guests: number | null;
  /** "Wedding", "Corporate"… when the record has one. */
  eventType: string | null;
  /** The record this opens; null when there is nothing to open. */
  href: string | null;
  /** The words in the status pill: "Confirmed", "On hold", "Needs slot", "Enquiry", "Blocked". */
  pill: string;
  /** A lead's own stage in plain words ("Proposal sent"); null for everything else. */
  stage: string | null;
  /** The booking number, for bookings. */
  reference: string | null;
  /** A one-line description for a tooltip. */
  tip: string;
}
