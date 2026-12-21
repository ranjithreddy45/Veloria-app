import { describe, expect, it } from "vitest";
import {
  HR_DEFAULT_CALENDAR as HR,
  addWorkingDays,
  addWorkingMinutes,
  isWithinWorkingHours,
  isWorkingDay,
  istDayKey,
  lastWorkingMomentAtOrBefore,
  nextWorkingMoment,
  workingDaysBetween,
  workingMinutesBetween,
  workingWindow,
  type WorkCalendar,
} from "./calendar";

// IST wall-clock → instant. 21 Dec 2026 is a Monday.
const ist = (s: string) => new Date(`${s}+05:30`);
const SALES: WorkCalendar = { workStart: "10:30", workEnd: "19:30", weeklyOffs: [2] }; // Veloria sales: Tuesday off

describe("working days", () => {
  it("HR works Monday to Saturday, Sunday off", () => {
    expect(isWorkingDay(HR, "2026-12-19")).toBe(true); // Saturday
    expect(isWorkingDay(HR, "2026-12-20")).toBe(false); // Sunday
    expect(isWorkingDay(HR, "2026-12-21")).toBe(true); // Monday
  });
  it("a team calendar can have a different weekly off (sales: Tuesday)", () => {
    expect(isWorkingDay(SALES, "2026-12-22")).toBe(false);
    expect(isWorkingDay(SALES, "2026-12-20")).toBe(true);
  });
  it("holidays and approved leave are not working days", () => {
    expect(isWorkingDay({ ...HR, holidays: ["2026-12-25"] }, "2026-12-25")).toBe(false);
    expect(isWorkingDay({ ...HR, leaveDays: ["2026-12-23"] }, "2026-12-23")).toBe(false);
  });
  it("gives the working window in IST", () => {
    const w = workingWindow(HR, "2026-12-21")!;
    expect(w.start.toISOString()).toBe("2026-12-21T04:30:00.000Z");
    expect(w.end.toISOString()).toBe("2026-12-21T13:30:00.000Z");
    expect(workingWindow(HR, "2026-12-20")).toBeNull();
  });
  it("reads the IST date, not the UTC date", () => {
    expect(istDayKey(new Date("2026-12-21T20:00:00.000Z"))).toBe("2026-12-22");
  });
  it("rejects nonsense calendars", () => {
    expect(() => isWorkingDay({ workStart: "19:00", workEnd: "10:00", weeklyOffs: [] }, "2026-12-21")).toThrow();
    expect(() => isWorkingDay({ workStart: "10:00", workEnd: "19:00", weeklyOffs: [0, 1, 2, 3, 4, 5, 6] }, "2026-12-21")).toThrow();
  });
});

describe("working minutes", () => {
  it("inside a day", () => {
    expect(addWorkingMinutes(HR, ist("2026-12-21T11:00:00"), 120)).toEqual(ist("2026-12-21T13:00:00"));
  });
  it("2 working hours from 18:00 Saturday lands at 11:00 Monday (Sunday off)", () => {
    expect(addWorkingMinutes(HR, ist("2026-12-19T18:00:00"), 120)).toEqual(ist("2026-12-21T11:00:00"));
  });
  it("starting before hours counts from the start of the window", () => {
    expect(addWorkingMinutes(HR, ist("2026-12-21T07:00:00"), 30)).toEqual(ist("2026-12-21T10:30:00"));
  });
  it("skips holidays and leave", () => {
    const cal = { ...HR, holidays: ["2026-12-22"], leaveDays: ["2026-12-23"] };
    expect(addWorkingMinutes(cal, ist("2026-12-21T18:00:00"), 120)).toEqual(ist("2026-12-24T11:00:00"));
  });
  it("adding 0 outside hours moves to the next window", () => {
    expect(nextWorkingMoment(HR, ist("2026-12-20T15:00:00"))).toEqual(ist("2026-12-21T10:00:00"));
    expect(nextWorkingMoment(HR, ist("2026-12-21T12:00:00"))).toEqual(ist("2026-12-21T12:00:00"));
  });
  it("counts working minutes between two instants", () => {
    expect(workingMinutesBetween(HR, ist("2026-12-19T18:00:00"), ist("2026-12-21T11:00:00"))).toBe(120);
    expect(workingMinutesBetween(HR, ist("2026-12-21T11:00:00"), ist("2026-12-21T10:00:00"))).toBe(0);
  });
  it("working days: 1 working day after Saturday 12:00 is Monday 12:00", () => {
    expect(addWorkingDays(HR, ist("2026-12-19T12:00:00"), 1)).toEqual(ist("2026-12-21T12:00:00"));
    expect(workingDaysBetween(HR, ist("2026-12-19T12:00:00"), ist("2026-12-22T12:00:00"))).toBe(2);
  });
  it("is within working hours", () => {
    expect(isWithinWorkingHours(HR, ist("2026-12-21T18:59:00"))).toBe(true);
    expect(isWithinWorkingHours(HR, ist("2026-12-21T19:00:00"))).toBe(false);
  });
});

describe("last working moment before a deadline (spec 4.1)", () => {
  it("a 24-hours-before reminder falling on Sunday moves to Saturday's window", () => {
    // Deadline Monday 10:30 → 24 h before is Sunday 10:30 → last working moment is Saturday 18:59.
    expect(lastWorkingMomentAtOrBefore(HR, ist("2026-12-20T10:30:00"))).toEqual(ist("2026-12-19T18:59:00"));
  });
  it("a time inside working hours is kept", () => {
    expect(lastWorkingMomentAtOrBefore(HR, ist("2026-12-21T15:00:00"))).toEqual(ist("2026-12-21T15:00:00"));
  });
  it("before the window opens, it is the previous working day's end", () => {
    expect(lastWorkingMomentAtOrBefore(HR, ist("2026-12-21T08:00:00"))).toEqual(ist("2026-12-19T18:59:00"));
  });
});
