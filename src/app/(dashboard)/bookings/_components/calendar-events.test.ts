import { describe, it, expect } from "vitest";
import {
  buildEvents,
  countEvents,
  dateOnlyKey,
  daySlots,
  daySummary,
  groupByDay,
  leadName,
  plainWords,
  slotFromWords,
  slotHoursText,
} from "./calendar-events";
import type { BlackoutDateEntry, CalendarBooking, CalendarLead } from "./calendar-types";

const hall = { id: "v1", name: "Veloria Grand — Hosa Road · Grand Hall" };

function booking(over: Partial<CalendarBooking> = {}): CalendarBooking {
  return {
    id: "bk1",
    bookingNumber: "VG-B-0001",
    eventName: "Grand gala",
    eventType: "Corporate",
    status: "CONFIRMED",
    date: "2026-12-31T00:00:00.000Z",
    timeSlot: "EVENING",
    guestCount: 370,
    venue: hall,
    ...over,
  };
}

function lead(over: Partial<CalendarLead> = {}): CalendarLead {
  return {
    id: "ld1",
    title: "Dec party",
    status: "PROPOSAL_SENT",
    eventType: "Birthday",
    // India midnight of 31 Dec, as leads are saved: 18:30 UTC the day before.
    eventDate: "2026-12-30T18:30:00.000Z",
    slot: "Lunch",
    guestCount: 415,
    contact: { firstName: "Asha", lastName: "Mehta", company: null },
    preferredVenue: null,
    hall: { id: "v1", name: hall.name, source: "quote" },
    ...over,
  };
}

function blackout(over: Partial<BlackoutDateEntry> = {}): BlackoutDateEntry {
  return { id: "bo1", date: "2026-12-07T00:00:00.000Z", timeSlot: null, reason: "Maintenance", venue: hall, ...over };
}

describe("calendar events", () => {
  it("puts a booking on its stored day and a lead on its India day", () => {
    const events = buildEvents({ bookings: [booking()], leads: [lead()], blackouts: [] });
    expect(events.map((e) => [e.id, e.dayKey])).toEqual([
      ["l-ld1", "2026-12-31"],
      ["b-bk1", "2026-12-31"],
    ]);
    expect(dateOnlyKey("2026-12-31T00:00:00.000Z")).toBe("2026-12-31");
  });

  it("sorts a day by time: whole day, morning, afternoon, evening, then no time", () => {
    const events = buildEvents({
      bookings: [booking({ id: "eve" }), booking({ id: "morn", timeSlot: "MORNING", eventName: "Breakfast meet" })],
      leads: [lead({ id: "none", slot: null, eventDate: "2026-12-30T18:30:00.000Z" }), lead({ id: "lunch" })],
      blackouts: [blackout({ date: "2026-12-31T00:00:00.000Z" })],
    });
    expect(events.map((e) => e.id)).toEqual(["x-bo1", "b-morn", "l-lunch", "b-eve", "l-none"]);
  });

  it("draws a confirmed booking green and a booking on hold with the blocked dates", () => {
    const [confirmed] = buildEvents({ bookings: [booking()], leads: [], blackouts: [] });
    expect(confirmed).toMatchObject({
      kind: "confirmed",
      variant: "booking",
      title: "Grand gala",
      slotLabel: "Evening",
      slotHours: "5 pm – 10 pm",
      hall: "Hosa Road · Grand Hall",
      guests: 370,
      href: "/bookings/bk1",
      pill: "Confirmed",
      reference: "VG-B-0001",
    });
    const holds = buildEvents({
      bookings: [booking({ id: "h", status: "HOLD" }), booking({ id: "t", status: "TENTATIVE" })],
      leads: [],
      blackouts: [],
    });
    expect(holds.map((e) => [e.kind, e.variant, e.pill])).toEqual([
      ["blocked", "hold", "On hold"],
      ["blocked", "hold", "Tentative"],
    ]);
    expect(plainWords("IN_PROGRESS")).toBe("In progress");
  });

  it("tells a won deal that needs a slot, one at an outside venue and an open enquiry apart", () => {
    const events = buildEvents({
      bookings: [],
      leads: [
        lead({ id: "won", status: "WON", wonNoBooking: true }),
        lead({ id: "out", status: "WON", wonOutside: true, hall: { id: null, name: "Taj West End", source: "quote" } }),
        lead({ id: "open", hall: null }),
      ],
      blackouts: [],
    });
    const by = Object.fromEntries(events.map((e) => [e.id, e]));
    expect(by["l-won"]).toMatchObject({ kind: "needsSlot", variant: "wonNoSlot", pill: "Needs slot", stage: null });
    expect(by["l-out"]).toMatchObject({ kind: "confirmed", variant: "wonOutside", pill: "Outside venue", hall: "Taj West End" });
    expect(by["l-open"]).toMatchObject({
      kind: "enquiry",
      variant: "enquiry",
      pill: "Enquiry",
      stage: "Proposal sent",
      hall: null,
      hallNote: null,
      href: "/leads/open",
    });
    expect(by["l-won"]!.hallNote).toBe("from quote");
    expect(by["l-open"]!.tip).toBe("Lead: Asha Mehta (hall not chosen yet)");
  });

  it("leaves out a lead with no event date", () => {
    expect(buildEvents({ bookings: [], leads: [lead({ eventDate: null })], blackouts: [] })).toEqual([]);
  });

  it("names a blackout by its reason and opens the blackout page only for someone who may", () => {
    const [whole] = buildEvents({ bookings: [], leads: [], blackouts: [blackout()] });
    expect(whole).toMatchObject({
      kind: "blocked",
      variant: "blackout",
      title: "Maintenance",
      slotLabel: "Whole day",
      slotHours: null,
      pill: "Blocked",
      href: null,
    });
    const [slot] = buildEvents({
      bookings: [],
      leads: [],
      blackouts: [blackout({ timeSlot: "AFTERNOON", reason: " " })],
      blackoutHref: "/bookings/blackouts",
    });
    expect(slot).toMatchObject({ title: "Blocked", slotLabel: "Afternoon", slotHours: "11 am – 3 pm", href: "/bookings/blackouts" });
  });

  it("counts what the legend shows and says a day in words", () => {
    const events = buildEvents({
      bookings: [booking(), booking({ id: "h", status: "HOLD" })],
      leads: [lead({ id: "won", status: "WON", wonNoBooking: true }), lead({ id: "a" }), lead({ id: "b" })],
      blackouts: [blackout({ date: "2026-12-31T00:00:00.000Z" })],
    });
    expect(countEvents(events)).toEqual({ confirmed: 1, holds: 1, needsSlot: 1, outside: 0, enquiries: 2, blackouts: 1 });
    expect(daySummary(events)).toBe("1 confirmed, 1 on hold, 1 needs a slot, 2 enquiries, 1 blocked");
    expect(daySummary([])).toBe("");
    expect(groupByDay(events).get("2026-12-31")).toHaveLength(6);
  });

  it("names a lead by the person, then the company, then its title", () => {
    expect(leadName(lead())).toBe("Asha Mehta");
    expect(leadName(lead({ contact: { firstName: null, lastName: null, company: "Orion Ltd" } }))).toBe("Orion Ltd");
    expect(leadName(lead({ contact: null }))).toBe("Dec party");
    expect(leadName(lead({ contact: null, title: "" }))).toBe("Enquiry");
  });
});

describe("slot words", () => {
  it("reads the slot a lead's own words mean and makes none up", () => {
    expect(slotFromWords("Lunch")).toBe("AFTERNOON");
    expect(slotFromWords("Dinner")).toBe("EVENING");
    expect(slotFromWords("EVENING")).toBe("EVENING");
    expect(slotFromWords("Full Day")).toBe("FULL_DAY");
    expect(slotFromWords("Before noon")).toBe("MORNING");
    expect(slotFromWords("to be decided")).toBeNull();
    expect(slotFromWords("")).toBeNull();
    expect(slotFromWords(null)).toBeNull();
  });

  it("shows hours only for a slot the team has set them for", () => {
    expect(slotHoursText("AFTERNOON")).toBe("11 am – 3 pm");
    expect(slotHoursText("EVENING")).toBe("5 pm – 10 pm");
    expect(slotHoursText("MORNING")).toBeNull();
    expect(slotHoursText("FULL_DAY")).toBeNull();
    expect(slotHoursText(null)).toBeNull();
  });
});

describe("one day's slots", () => {
  it("offers a slot only when nothing is booked or blocked on it", () => {
    const day = daySlots({ bookings: [booking()], blackouts: [blackout({ timeSlot: "MORNING" })], lapsedHolds: [] });
    expect(day.fullDayBooking).toBeNull();
    expect(day.slots.map((s) => [s.key, s.available])).toEqual([
      ["MORNING", false],
      ["AFTERNOON", true],
      ["EVENING", false],
    ]);
    expect(day.slots[0]!.blackout?.id).toBe("bo1");
    expect(day.slots[2]!.booking?.id).toBe("bk1");
    expect(day.slots[1]!.time).toBe("11 am – 3 pm");
  });

  it("lets a full-day booking take every slot and a whole-day blackout block every slot", () => {
    const booked = daySlots({ bookings: [booking({ timeSlot: "FULL_DAY" })], blackouts: [], lapsedHolds: [] });
    expect(booked.fullDayBooking?.id).toBe("bk1");
    expect(booked.slots.every((s) => s.booking?.id === "bk1" && !s.available)).toBe(true);
    const blocked = daySlots({ bookings: [], blackouts: [blackout()], lapsedHolds: [] });
    expect(blocked.fullDayBlackout?.id).toBe("bo1");
    expect(blocked.slots.every((s) => !s.available)).toBe(true);
  });

  it("names a lapsed hold on the free slot it used to block, and nowhere else", () => {
    const lapsed = booking({ id: "old", status: "HOLD" });
    const day = daySlots({ bookings: [booking({ id: "new" })], blackouts: [], lapsedHolds: [lapsed] });
    expect(day.slots.map((s) => s.lapsedHold?.id ?? null)).toEqual([null, null, null]);
    const free = daySlots({ bookings: [], blackouts: [], lapsedHolds: [lapsed] });
    expect(free.slots.map((s) => s.lapsedHold?.id ?? null)).toEqual([null, null, "old"]);
  });
});
