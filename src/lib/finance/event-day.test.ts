import { describe, expect, it } from "vitest";
import { eventDayKey, formatEventDay } from "./event-day";

describe("event day", () => {
  it("a @db.Date and an IST-midnight timestamp both give the right day", () => {
    expect(eventDayKey(new Date("2027-01-07T00:00:00Z"))).toBe("2027-01-07"); // @db.Date
    expect(eventDayKey(new Date("2027-01-06T18:30:00Z"))).toBe("2027-01-07"); // IST midnight
    expect(eventDayKey(null)).toBeNull();
    expect(eventDayKey("not a date")).toBeNull();
  });
  it("formats like the issue and due dates", () => {
    expect(formatEventDay("2027-01-07")).toBe("07 Jan 2027");
    expect(formatEventDay("2026-12-31")).toBe("31 Dec 2026");
    expect(formatEventDay(null)).toBeNull();
    expect(formatEventDay("07/01/2027")).toBeNull();
  });
});
