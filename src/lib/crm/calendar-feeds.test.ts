import { describe, expect, it } from "vitest";
import { istDayKey, istMonthOf, istMonthWindow } from "./ist-month";
import { wonLeadsWithoutBooking } from "./won-without-booking";
import { eventItem, followUpItem, isActionable, withoutFollowUpsCoveredByTasks } from "./my-calendar";

const contact = { firstName: "Asha", lastName: "Rao", company: null };

describe("India's month", () => {
  it("starts and ends at India midnight", () => {
    const { start, end } = istMonthWindow(2026, 12);
    expect(start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });
  it("keeps an event on the 1st (saved at India midnight) in its own month", () => {
    const jan1 = new Date("2026-12-31T18:30:00.000Z"); // 1 Jan 2027, 00:00 IST
    const dec = istMonthWindow(2026, 12), jan = istMonthWindow(2027, 1);
    expect(jan1 >= dec.start && jan1 < dec.end).toBe(false);
    expect(jan1 >= jan.start && jan1 < jan.end).toBe(true);
    expect(istDayKey(jan1)).toBe("2027-01-01");
  });
  it("an event saved at UTC midnight stays on its day", () => {
    expect(istDayKey("2027-01-09T00:00:00.000Z")).toBe("2027-01-09");
  });
  it("knows India is already in the new month while UTC is not", () => {
    expect(istMonthOf(new Date("2026-12-31T20:00:00.000Z"))).toEqual({ month: 1, year: 2027 });
    expect(istMonthOf(new Date("2026-12-31T10:00:00.000Z"))).toEqual({ month: 12, year: 2026 });
  });
});

describe("won leads without a booking", () => {
  const lead = (id: string, contactId: string, eventDate: string) => ({ id, contactId, eventDate });
  const leads = [
    lead("viaQuote", "c1", "2026-12-18T18:30:00.000Z"),
    lead("viaDeal", "c2", "2026-12-19T18:30:00.000Z"),
    lead("sameDay", "c3", "2026-12-05T18:30:00.000Z"), // 6 Dec IST
    lead("otherDay", "c4", "2026-12-09T18:30:00.000Z"), // 10 Dec IST, booking is 12 Dec
    lead("none", "c5", "2026-12-20T18:30:00.000Z"),
    lead("cancelledOnly", "c6", "2026-12-21T18:30:00.000Z"),
  ];
  const live = [
    { id: "b1", contactId: "x", date: "2026-12-19T00:00:00.000Z" },
    { id: "b2", contactId: "y", date: "2026-12-20T00:00:00.000Z", dealLeadId: "viaDeal" },
    { id: "b3", contactId: "c3", date: "2026-12-06T00:00:00.000Z" },
    { id: "b4", contactId: "c4", date: "2026-12-12T00:00:00.000Z" },
  ];
  const quotes = [
    { leadId: "viaQuote", bookingId: "b1" },
    { leadId: "cancelledOnly", bookingId: "bCancelled" }, // not among the live bookings
  ];
  it("keeps only the leads no live booking stands in for", () => {
    expect([...wonLeadsWithoutBooking(leads, live, quotes)].sort()).toEqual(["cancelledOnly", "none", "otherDay"]);
  });
  it("lunch booked, dinner sold but never blocked: dinner is still uncovered", () => {
    const day = "2026-12-19T18:30:00.000Z";
    const two = [{ ...lead("lunch", "c9", day), slot: "Lunch" }, { ...lead("dinner", "c9", day), slot: "Dinner" }];
    const b = { id: "bL", contactId: "c9", date: "2026-12-20T00:00:00.000Z", timeSlot: "AFTERNOON" };
    expect([...wonLeadsWithoutBooking(two, [b], [{ leadId: "lunch", bookingId: "bL" }])]).toEqual(["dinner"]);
    expect([...wonLeadsWithoutBooking(two, [b], [])]).toEqual(["dinner"]);
    // A full-day booking is both events.
    expect(wonLeadsWithoutBooking(two, [{ ...b, timeSlot: "FULL_DAY" }], []).size).toBe(0);
  });
  it("a second lead for the same customer and day with no slot recorded is the same event", () => {
    const day = "2026-12-19T18:30:00.000Z";
    const dup = [lead("a", "c9", day), lead("b", "c9", day)];
    const b = { id: "b1", contactId: "c9", date: "2026-12-20T00:00:00.000Z", timeSlot: "EVENING" };
    expect(wonLeadsWithoutBooking(dup, [b], [{ leadId: "a", bookingId: "b1" }]).size).toBe(0);
  });
  it("every won lead is uncovered when there are no bookings", () => {
    expect(wonLeadsWithoutBooking(leads, [], quotes).size).toBe(leads.length);
  });
});

describe("My Calendar rows from leads", () => {
  const base = { id: "L1", title: "Wedding", contact, assignedTo: { name: "Nayana" } };
  it("a timed follow-up keeps its time and turns overdue when it passes", () => {
    const fu = new Date("2026-12-18T03:30:00.000Z"); // 9:00 AM IST
    const before = followUpItem({ ...base, followUpDate: fu }, new Date("2026-12-18T03:00:00.000Z"));
    expect(before).toMatchObject({ id: "lead-fu:L1", taskType: "FOLLOW_UP", untimed: false, isOverdue: false, leadId: "L1", ownerName: "Nayana" });
    expect(before.title).toBe("Follow up with Asha Rao");
    expect(before.dueDate).toBe(fu.toISOString());
    expect(followUpItem({ ...base, followUpDate: fu }, new Date("2026-12-18T04:00:00.000Z")).isOverdue).toBe(true);
  });
  it("a date-only follow-up is due by 6 PM India time, on its own day", () => {
    const fu = new Date("2026-12-22T18:30:00.000Z"); // 23 Dec, no time
    const row = followUpItem({ ...base, followUpDate: fu }, new Date("2026-12-23T08:00:00.000Z"));
    expect(row.untimed).toBe(true);
    expect(row.dueDate).toBe("2026-12-23T12:30:00.000Z");
    expect(row.isOverdue).toBe(false);
    expect(followUpItem({ ...base, followUpDate: fu }, new Date("2026-12-23T13:00:00.000Z")).isOverdue).toBe(true);
  });
  it("an event day is never overdue and is not a to-do", () => {
    const ev = eventItem({ ...base, eventDate: new Date("2026-12-01T18:30:00.000Z"), eventType: "Reception", guestCount: 100 });
    expect(ev).toMatchObject({ id: "lead-ev:L1", taskType: "EVENT", isOverdue: false, untimed: true });
    expect(ev.title).toBe("Asha Rao · Reception · 100 guests");
    expect(isActionable(ev)).toBe(false);
  });
  it("falls back to the company, then the lead title", () => {
    const row = followUpItem({ ...base, contact: { firstName: null, lastName: null, company: "Acme" }, followUpDate: new Date("2026-12-18T03:30:00.000Z") }, new Date());
    expect(row.title).toBe("Follow up with Acme");
  });
  it("a lead follow-up gives way to a follow-up or call task for the same lead and day, done or not", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const fu = (id: string) => followUpItem({ ...base, id, followUpDate: new Date("2026-12-18T03:30:00.000Z") }, now);
    const ev = eventItem({ ...base, id: "A", eventDate: new Date("2026-12-17T18:30:00.000Z"), eventType: null, guestCount: null });
    const task = (leadId: string, taskType: string, status: string, dueDate: string) => ({ id: `t-${leadId}`, title: "t", taskType, status, dueDate, leadId, inquiryId: null, contactId: null, isOverdue: false });
    const kept = withoutFollowUpsCoveredByTasks([fu("A"), fu("B"), fu("C"), fu("D"), fu("E"), ev], [
      task("A", "FOLLOW_UP", "TODO", "2026-12-18T10:00:00.000Z"), // same day: A's lead row goes
      task("B", "CALL", "DONE", "2026-12-18T10:00:00.000Z"), // ticked done: still one piece of work, no second row
      task("C", "FOLLOW_UP", "TODO", "2026-12-19T10:00:00.000Z"), // another day: C stays
      task("D", "SHOW_AROUND", "TODO", "2026-12-18T05:30:00.000Z"), // a visit is not the follow-up call: D stays
    ]);
    expect(kept.map((k) => k.id)).toEqual(["lead-fu:C", "lead-fu:D", "lead-fu:E", "lead-ev:A"]);
  });
  it("a done task does not hide a follow-up set for a later time that day", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const later = followUpItem({ ...base, id: "L", followUpDate: new Date("2026-12-18T11:30:00.000Z") }, now); // 5 PM IST
    const dateOnly = followUpItem({ ...base, id: "L", followUpDate: new Date("2026-12-17T18:30:00.000Z") }, now); // 18 Dec, no time
    const call = (status: string) => ({ id: "t", title: "t", taskType: "CALL", status, dueDate: "2026-12-18T05:30:00.000Z", leadId: "L", inquiryId: null, contactId: null, isOverdue: false });
    expect(withoutFollowUpsCoveredByTasks([later], [call("TODO")])).toHaveLength(0);
    expect(withoutFollowUpsCoveredByTasks([later], [call("DONE")])).toHaveLength(1);
    expect(withoutFollowUpsCoveredByTasks([dateOnly], [call("DONE")])).toHaveLength(0);
  });
});

import { countByHall, hallSourceNote, leadHall, shortHallName } from "./lead-hall";

describe("which hall a lead is about", () => {
  const grand = { id: "v1", name: "Veloria Grand — Hosa Road · Grand Hall" };
  const pearl = { id: "v2", name: "Veloria Grand — Hosa Road · Pearl Hall" };
  it("the lead's own hall wins over its quote", () => {
    expect(leadHall({ preferred: grand, quote: { venue: pearl } })).toEqual({ id: "v1", name: grand.name, source: "lead" });
  });
  it("falls back to the quotation's hall, then an outside hall typed on it", () => {
    expect(leadHall({ preferred: null, quote: { venue: pearl } })).toEqual({ id: "v2", name: pearl.name, source: "quote" });
    expect(leadHall({ quote: { venue: null, customVenueName: " Taj West End " } })).toEqual({ id: null, name: "Taj West End", source: "quote" });
  });
  it("is null when the hall is recorded nowhere", () => {
    expect(leadHall({})).toBeNull();
    expect(leadHall({ preferred: null, quote: { venue: null, customVenueName: "  " } })).toBeNull();
  });
  it("shortens hall names without emptying them", () => {
    expect(shortHallName("Veloria Grand — Hosa Road · Grand Hall")).toBe("Hosa Road · Grand Hall");
    expect(shortHallName("Veloria Grand - KR Puram")).toBe("KR Puram");
    expect(shortHallName("Veloria Grand Blossom  - Bellandur")).toBe("Blossom - Bellandur");
    expect(shortHallName("RD BELLANDUR")).toBe("RD BELLANDUR");
    expect(shortHallName("Veloria Grand")).toBe("Veloria Grand");
  });
  it("says where the hall came from only when it is not the lead's own field", () => {
    expect(hallSourceNote("lead")).toBeNull();
    expect(hallSourceNote("quote")).toBe("from quote");
  });
  it("counts a day's leads per hall, no-hall last", () => {
    const h = (v: { id: string; name: string } | null) => ({ hall: v ? { ...v, source: "lead" as const } : null });
    expect(countByHall([h(pearl), h(null), h(grand), h(grand), h(null), h(null)])).toEqual([
      { name: "Hosa Road · Grand Hall", count: 2 },
      { name: "Hosa Road · Pearl Hall", count: 1 },
      { name: null, count: 3 },
    ]);
  });
});
