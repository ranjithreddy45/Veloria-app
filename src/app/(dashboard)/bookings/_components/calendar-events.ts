// ============================================================
// Booking calendar: one list of events from the three feeds the page loads.
// ------------------------------------------------------------
// Bookings, leads and blackout dates arrive separately. The month grid, the
// week, the list and the day card all draw the same events, so they are put
// into one shape here, once. Pure: no React, no clock.
//
// Which day a record sits on (unchanged from the grid this replaces):
//   - a booking or blackout date is a calendar date saved as UTC midnight;
//   - a lead's event date is an instant saved at India midnight.
// ============================================================

import { istDayKey } from "@/lib/crm/ist-month";
import { hallSourceNote, shortHallName } from "@/lib/crm/lead-hall";
import {
  SLOT_HOURS,
  SLOT_NAME,
  formatSlotClock,
  plannerSlotToEnum,
  toTimeSlot,
  type TimeSlotEnum,
} from "@/lib/sales/slot";
import type {
  BlackoutDateEntry,
  CalendarBooking,
  CalendarEvent,
  CalendarLead,
  EventKind,
  EventVariant,
} from "./calendar-types";

/** The calendar day of a booking or blackout date (a date saved as UTC midnight). */
export function dateOnlyKey(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10);
}

/** Who a lead is: the person, else their company, else the lead's title. */
export function leadName(lead: Pick<CalendarLead, "contact" | "title">): string {
  const name = [lead.contact?.firstName, lead.contact?.lastName].filter(Boolean).join(" ").trim();
  return name || lead.contact?.company || lead.title || "Enquiry";
}

/** "IN_PROGRESS" → "In progress". */
export function plainWords(value: string): string {
  const words = value.replace(/_/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "11 am – 3 pm" for a slot the team has set hours for; null for the others. */
export function slotHoursText(slot: TimeSlotEnum | null): string | null {
  const hours = slot ? SLOT_HOURS[slot] : null;
  if (!hours) return null;
  const clock = (minutes: number) => formatSlotClock(minutes).replace(/(am|pm)$/, " $1");
  return `${clock(hours.startMin)} – ${clock(hours.endMin)}`;
}

const SLOT_WORDS = /full|5pm|dinner|evening|night|11am|lunch|afternoon|noon|morning/;

/**
 * The slot a lead's own words mean ("Lunch", "Dinner", "5pm to 10pm"), or
 * null when they name none. plannerSlotToEnum alone would call every unknown
 * label "Afternoon"; a calendar must not make a time up.
 */
export function slotFromWords(value: string | null | undefined): TimeSlotEnum | null {
  const direct = toTimeSlot(value);
  if (direct) return direct;
  const words = (value ?? "").trim().toLowerCase();
  return words && SLOT_WORDS.test(words) ? plannerSlotToEnum(words) : null;
}

const KIND_OF: Record<EventVariant, EventKind> = {
  booking: "confirmed",
  wonOutside: "confirmed",
  wonNoSlot: "needsSlot",
  enquiry: "enquiry",
  blackout: "blocked",
  hold: "blocked",
};

/** A booking that holds its slot but is not confirmed yet. */
function isHold(status: string): boolean {
  return status === "HOLD" || status === "TENTATIVE";
}

// Within a day: whole-day things first, then morning to evening, then
// anything with no time. Within a slot: what blocks it before what wants it.
const SLOT_ORDER: Record<TimeSlotEnum, number> = { FULL_DAY: 0, MORNING: 1, AFTERNOON: 2, EVENING: 3 };
const VARIANT_ORDER: Record<EventVariant, number> = {
  blackout: 0,
  booking: 1,
  hold: 2,
  wonNoSlot: 3,
  wonOutside: 4,
  enquiry: 5,
};

function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  return (
    a.dayKey.localeCompare(b.dayKey) ||
    (a.slot ? SLOT_ORDER[a.slot] : 4) - (b.slot ? SLOT_ORDER[b.slot] : 4) ||
    VARIANT_ORDER[a.variant] - VARIANT_ORDER[b.variant] ||
    a.title.localeCompare(b.title) ||
    a.id.localeCompare(b.id)
  );
}

export interface EventFeeds {
  bookings: readonly CalendarBooking[];
  leads: readonly CalendarLead[];
  blackouts: readonly BlackoutDateEntry[];
  /** Where a blackout opens. Null for someone who may not open the blackout page. */
  blackoutHref?: string | null;
}

/** Every booking, lead and blackout as one sorted list of calendar events. */
export function buildEvents({ bookings, leads, blackouts, blackoutHref = null }: EventFeeds): CalendarEvent[] {
  const events: CalendarEvent[] = [];

  for (const b of bookings) {
    const variant: EventVariant = isHold(b.status) ? "hold" : "booking";
    const slot = toTimeSlot(b.timeSlot);
    events.push({
      id: `b-${b.id}`,
      dayKey: dateOnlyKey(b.date),
      kind: KIND_OF[variant],
      variant,
      title: b.eventName,
      slot,
      slotLabel: slot ? SLOT_NAME[slot] : b.timeSlot || null,
      slotHours: slotHoursText(slot),
      hall: shortHallName(b.venue.name),
      hallFull: b.venue.name,
      hallNote: null,
      guests: b.guestCount,
      eventType: b.eventType || null,
      href: `/bookings/${b.id}`,
      pill: b.status === "HOLD" ? "On hold" : plainWords(b.status),
      stage: null,
      reference: b.bookingNumber,
      tip: `${variant === "hold" ? "Booking on hold" : "Booking"}: ${b.eventName} (${b.venue.name})`,
    });
  }

  for (const l of leads) {
    if (!l.eventDate) continue;
    const variant: EventVariant = l.wonOutside ? "wonOutside" : l.wonNoBooking ? "wonNoSlot" : "enquiry";
    const slot = slotFromWords(l.slot);
    const name = leadName(l);
    const hallTip = l.hall ? l.hall.name : "hall not chosen yet";
    events.push({
      id: `l-${l.id}`,
      dayKey: istDayKey(l.eventDate),
      kind: KIND_OF[variant],
      variant,
      title: name,
      slot,
      slotLabel: slot ? SLOT_NAME[slot] : l.slot?.trim() || null,
      slotHours: slotHoursText(slot),
      hall: l.hall ? shortHallName(l.hall.name) : null,
      hallFull: l.hall?.name ?? null,
      hallNote: l.hall ? hallSourceNote(l.hall.source) : null,
      guests: typeof l.guestCount === "number" ? l.guestCount : null,
      eventType: l.eventType || null,
      href: `/leads/${l.id}`,
      pill: variant === "wonOutside" ? "Outside venue" : variant === "wonNoSlot" ? "Needs slot" : "Enquiry",
      stage: variant === "enquiry" ? plainWords(l.status) : null,
      reference: null,
      tip: `${
        variant === "wonOutside" ? "Won, at an outside venue" : variant === "wonNoSlot" ? "Won, slot not blocked" : "Lead"
      }: ${name} (${hallTip})`,
    });
  }

  for (const x of blackouts) {
    const slot = toTimeSlot(x.timeSlot);
    const reason = x.reason?.trim() || "Blocked";
    const when = x.timeSlot === null ? "Whole day" : slot ? SLOT_NAME[slot] : x.timeSlot;
    events.push({
      id: `x-${x.id}`,
      dayKey: dateOnlyKey(x.date),
      kind: KIND_OF.blackout,
      variant: "blackout",
      title: reason,
      // A blackout with no slot covers the whole day, so it sorts first.
      slot: x.timeSlot === null ? "FULL_DAY" : slot,
      slotLabel: when,
      slotHours: slotHoursText(slot),
      hall: shortHallName(x.venue.name),
      hallFull: x.venue.name,
      hallNote: null,
      guests: null,
      eventType: null,
      href: blackoutHref,
      pill: "Blocked",
      stage: null,
      reference: null,
      tip: `Blocked: ${reason} (${x.venue.name}, ${when.toLowerCase()})`,
    });
  }

  return events.sort(compareEvents);
}

/** Events by day key, each day's list in calendar order. */
export function groupByDay(events: readonly CalendarEvent[]): Map<string, CalendarEvent[]> {
  const days = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const list = days.get(event.dayKey);
    if (list) list.push(event);
    else days.set(event.dayKey, [event]);
  }
  return days;
}

export interface EventCounts {
  /** Live bookings past the hold stage. */
  confirmed: number;
  /** Bookings still on hold or tentative. */
  holds: number;
  /** Won deals with no slot blocked. */
  needsSlot: number;
  /** Deals won at a hall that is not ours. */
  outside: number;
  /** Open enquiries. */
  enquiries: number;
  /** Blackout dates. */
  blackouts: number;
}

/** What the legend counts, for the events handed in. */
export function countEvents(events: readonly CalendarEvent[]): EventCounts {
  const n = (variant: EventVariant) => events.filter((e) => e.variant === variant).length;
  return {
    confirmed: n("booking"),
    holds: n("hold"),
    needsSlot: n("wonNoSlot"),
    outside: n("wonOutside"),
    enquiries: n("enquiry"),
    blackouts: n("blackout"),
  };
}

/** "2 confirmed, 1 needs a slot, 1 enquiry" for a screen reader; "" for an empty day. */
export function daySummary(events: readonly CalendarEvent[]): string {
  const c = countEvents(events);
  const parts: [number, string][] = [
    [c.confirmed, "confirmed"],
    [c.holds, "on hold"],
    [c.needsSlot, c.needsSlot === 1 ? "needs a slot" : "need a slot"],
    [c.outside, "at an outside venue"],
    [c.enquiries, c.enquiries === 1 ? "enquiry" : "enquiries"],
    [c.blackouts, "blocked"],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, words]) => `${count} ${words}`)
    .join(", ");
}

// ---- One day's slots ------------------------------------------------------------------
// Names and hours come from src/lib/sales/slot.ts, the one slot definition.
// The rules are the ones the day panel always used.

const DAY_SLOT_KEYS: readonly TimeSlotEnum[] = ["MORNING", "AFTERNOON", "EVENING"];

export interface DaySlot {
  key: TimeSlotEnum;
  label: string;
  /** "11 am – 3 pm"; null for a slot the team has set no hours for. */
  time: string | null;
  /** The booking that holds this slot: its own, or a full-day one. */
  booking: CalendarBooking | null;
  /** The blackout that covers this slot: its own, or a whole-day one. */
  blackout: BlackoutDateEntry | null;
  /** Nothing booked and nothing blocked. */
  available: boolean;
  /** A lapsed hold (unpaid, window passed) that used to block this free slot. */
  lapsedHold: CalendarBooking | null;
}

export interface DaySlots {
  /** A booking for the whole day: it takes every slot. */
  fullDayBooking: CalendarBooking | null;
  /** A blackout for the whole day. */
  fullDayBlackout: BlackoutDateEntry | null;
  slots: DaySlot[];
}

/** What is booked, blocked and still free on one day, from that day's records. */
export function daySlots(day: {
  bookings: readonly CalendarBooking[];
  blackouts: readonly BlackoutDateEntry[];
  lapsedHolds: readonly CalendarBooking[];
}): DaySlots {
  const fullDayBooking = day.bookings.find((b) => b.timeSlot === "FULL_DAY") ?? null;
  const fullDayBlackout = day.blackouts.find((b) => b.timeSlot === null) ?? null;
  const slots = DAY_SLOT_KEYS.map((key): DaySlot => {
    const booking = day.bookings.find((b) => b.timeSlot === key || b.timeSlot === "FULL_DAY") ?? null;
    const blackout = day.blackouts.find((b) => b.timeSlot === key || b.timeSlot === null) ?? null;
    const available = !booking && !blackout && !fullDayBlackout;
    const lapsedHold = available
      ? (day.lapsedHolds.find((b) => b.timeSlot === key || b.timeSlot === "FULL_DAY") ?? null)
      : null;
    return { key, label: SLOT_NAME[key], time: slotHoursText(key), booking, blackout, available, lapsedHold };
  });
  return { fullDayBooking, fullDayBlackout, slots };
}
