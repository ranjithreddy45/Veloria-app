import { describe, it, expect } from "vitest";
import { pickedDayToUtc, utcDayToLocal } from "./picked-day";

// The picker hands back local midnight; bookings are stored and checked by UTC
// day. These hold in any browser timezone (IST included).
describe("picked-day", () => {
  it("stores the day the user picked, not the UTC day of local midnight", () => {
    const picked = new Date(2026, 11, 10); // 10 Dec, local midnight
    expect(pickedDayToUtc(picked).toISOString()).toBe("2026-12-10T00:00:00.000Z");
  });

  it("shows a stored day as the same calendar day", () => {
    const local = utcDayToLocal("2026-12-10T00:00:00.000Z");
    expect([local.getFullYear(), local.getMonth(), local.getDate()]).toEqual([2026, 11, 10]);
  });

  it("round-trips", () => {
    const stored = new Date("2027-01-01T00:00:00.000Z");
    expect(pickedDayToUtc(utcDayToLocal(stored)).getTime()).toBe(stored.getTime());
  });
});
