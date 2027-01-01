import { describe, it, expect } from "vitest";
import { daysInMonth, defaultDayKey, monthGrid, monthKeyOf, monthOfKey, shiftMonthKey, weekOf, weekdayOfKey } from "./calendar-days";

// Day keys only: these hold in any browser or server timezone.
describe("calendar-days", () => {
  it("names a month and reads it back", () => {
    expect(monthKeyOf(2026, 3)).toBe("2026-03");
    expect(monthOfKey("2026-12-31")).toEqual({ year: 2026, month: 12 });
    expect(monthOfKey("2027-01")).toEqual({ year: 2027, month: 1 });
  });

  it("knows the weekday of a day", () => {
    expect(weekdayOfKey("2026-12-01")).toBe(2); // Tuesday
    expect(weekdayOfKey("2026-12-31")).toBe(4); // Thursday
    expect(weekdayOfKey("2027-01-03")).toBe(0); // Sunday
  });

  it("counts the days of a month, leap years too", () => {
    expect(daysInMonth(2026, 12)).toBe(31);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
  });

  it("gives the week a day is in, Sunday first, across a month and a year end", () => {
    expect(weekOf("2026-12-31")).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
    expect(weekOf("2026-12-27")[0]).toBe("2026-12-27");
  });

  it("lays December 2026 out as the design draws it: 29 Nov to 2 Jan, five weeks", () => {
    const grid = monthGrid(2026, 12);
    expect(grid).toHaveLength(5);
    expect(grid.every((week) => week.length === 7)).toBe(true);
    expect(grid[0]![0]).toEqual({ key: "2026-11-29", inMonth: false });
    expect(grid[0]![2]).toEqual({ key: "2026-12-01", inMonth: true });
    expect(grid[4]![4]).toEqual({ key: "2026-12-31", inMonth: true });
    expect(grid[4]![6]).toEqual({ key: "2027-01-02", inMonth: false });
    expect(grid.flat().filter((d) => d.inMonth)).toHaveLength(31);
  });

  it("needs four weeks for a 28-day month that starts on a Sunday, six for a long one that starts late", () => {
    expect(monthGrid(2026, 2)).toHaveLength(4); // 1 Feb 2026 is a Sunday
    expect(monthGrid(2026, 8)).toHaveLength(6); // 1 Aug 2026 is a Saturday
    expect(monthGrid(2026, 8)[5]![1]).toEqual({ key: "2026-08-31", inMonth: true });
  });

  it("moves a day by whole months and stays inside a shorter month", () => {
    expect(shiftMonthKey("2026-12-31", 1)).toBe("2027-01-31");
    expect(shiftMonthKey("2027-01-31", 1)).toBe("2027-02-28");
    expect(shiftMonthKey("2027-01-15", -1)).toBe("2026-12-15");
    expect(shiftMonthKey("2028-03-31", -1)).toBe("2028-02-29");
  });

  it("opens the day card on today in this month, on the 1st in any other", () => {
    expect(defaultDayKey("2026-12", "2026-12-31")).toBe("2026-12-31");
    expect(defaultDayKey("2027-01", "2026-12-31")).toBe("2027-01-01");
  });
});
