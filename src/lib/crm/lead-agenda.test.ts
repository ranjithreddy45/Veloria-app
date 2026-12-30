import { describe, expect, it } from "vitest";
import { addDays, agendaDay, agendaStrip, dayParts, daysBetween } from "./lead-agenda";
import { isDayKey, isQueueLayout, parseLeadQueueParams } from "./lead-queue-params";
import { leadViewCookieValue, openingLeadView, rememberedLeadView } from "./lead-view-memory";

// 19 Dec 2026, 10:30 AM in India.
const NOW = new Date("2026-12-19T05:00:00Z");
const open = (dueAt: string | null) => ({ dueAt, closed: false });

describe("lead agenda", () => {
  it("puts a step on its India day, not the UTC day", () => {
    // 11:30 PM on 18 Dec in UTC is 5 AM on 19 Dec in India.
    expect(agendaDay(open("2026-12-18T23:30:00Z"))).toBe("2026-12-19");
    // 6:30 PM UTC on 19 Dec is already 20 Dec in India.
    expect(agendaDay(open("2026-12-19T18:30:00Z"))).toBe("2026-12-20");
  });

  it("gives no day to a closed lead or one with nothing planned", () => {
    expect(agendaDay(open(null))).toBeNull();
    expect(agendaDay({ dueAt: "2026-12-19T05:00:00Z", closed: true })).toBeNull();
  });

  it("opens on today, three days back and three ahead", () => {
    const s = agendaStrip([], { day: null, from: null }, NOW);
    expect(s.day).toBe("2026-12-19");
    expect(s.today).toBe("2026-12-19");
    expect(s.days.map((d) => d.day)).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
  });

  it("counts every open lead once: on its day, before the strip, after it, or with no step", () => {
    const leads = [
      open("2026-12-19T04:00:00Z"),
      open("2026-12-19T09:00:00Z"),
      open("2026-12-17T06:00:00Z"),
      open("2026-12-01T06:00:00Z"), // before the strip
      open("2027-01-05T06:00:00Z"), // after it
      open(null),
      { dueAt: "2026-12-19T06:00:00Z", closed: true }, // not counted anywhere
    ];
    const s = agendaStrip(leads, { day: null, from: null }, NOW);
    const onDays = s.days.reduce((n, d) => n + d.count, 0);
    expect(s.days.find((d) => d.day === "2026-12-19")?.count).toBe(2);
    expect(s.days.find((d) => d.day === "2026-12-17")?.count).toBe(1);
    expect([s.earlier, s.later, s.noStep]).toEqual([1, 1, 1]);
    expect(onDays + s.earlier + s.later + s.noStep).toBe(leads.filter((l) => !l.closed).length);
  });

  it("keeps the strip still when a day inside it is picked", () => {
    const s = agendaStrip([], { day: "2026-12-21", from: "2026-12-16" }, NOW);
    expect(s.from).toBe("2026-12-16");
    expect(s.day).toBe("2026-12-21");
  });

  it("ignores a pin the day falls outside of", () => {
    expect(agendaStrip([], { day: "2027-01-10", from: "2026-12-16" }, NOW).from).toBe("2027-01-07");
    expect(agendaStrip([], { day: "2026-12-10", from: "2026-12-16" }, NOW).from).toBe("2026-12-07");
  });

  it("does day arithmetic across a month end and a leap day", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-16", "2026-12-22")).toBe(6);
  });

  it("names a day the same whatever the clock", () => {
    expect(dayParts("2026-12-19")).toMatchObject({ weekday: "Sat", date: "19" });
  });
});

describe("leads page address: views and days", () => {
  it("knows the four views and falls back to the list", () => {
    expect(["list", "board", "focus", "agenda"].every(isQueueLayout)).toBe(true);
    expect(parseLeadQueueParams({ layout: "focus" }).layout).toBe("focus");
    expect(parseLeadQueueParams({ layout: "agenda" }).layout).toBe("agenda");
    expect(parseLeadQueueParams({ layout: "kanban" }).layout).toBe("list");
    expect(parseLeadQueueParams({}).layout).toBe("list");
  });

  it("reads a real day and ignores anything else", () => {
    expect(isDayKey("2026-12-19")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("19-12-2026")).toBe(false);
    expect(parseLeadQueueParams({ day: "2026-12-19", from: "2026-12-16" })).toMatchObject({ day: "2026-12-19", from: "2026-12-16" });
    expect(parseLeadQueueParams({ day: "tomorrow", from: "x" })).toMatchObject({ day: null, from: null });
  });
});

describe("the view a person used last", () => {
  it("reads back only that person's own choice", () => {
    const cookie = leadViewCookieValue("user_1", "focus");
    expect(rememberedLeadView(cookie, "user_1")).toBe("focus");
    expect(rememberedLeadView(cookie, "user_2")).toBeNull();
    expect(rememberedLeadView("user_1:kanban", "user_1")).toBeNull();
    expect(rememberedLeadView(undefined, "user_1")).toBeNull();
    expect(rememberedLeadView(cookie, null)).toBeNull();
  });

  it("starts everyone on the list", () => {
    expect(openingLeadView(null, { show: false, moreViews: true })).toBe("list");
  });

  it("opens the list when the switch for Focus and Agenda is off", () => {
    expect(openingLeadView("focus", { show: false, moreViews: false })).toBe("list");
    expect(openingLeadView("agenda", { show: false, moreViews: false })).toBe("list");
    expect(openingLeadView("board", { show: false, moreViews: false })).toBe("board");
  });

  it("never opens a link for one kind of lead on the one-day Agenda", () => {
    expect(openingLeadView("agenda", { show: true, moreViews: true })).toBe("list");
    expect(openingLeadView("focus", { show: true, moreViews: true })).toBe("focus");
    expect(openingLeadView("agenda", { show: false, moreViews: true })).toBe("agenda");
  });
});
