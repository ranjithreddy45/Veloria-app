import { describe, expect, it } from "vitest";
import { wonBookingError, MAX_BOOKING_VALUE } from "./won-booking";
import { validateLeadStatusChange, WON_BOOKING_GAP } from "@/lib/marketing/lead-status-rules";

describe("wonBookingError", () => {
  it("accepts a real booking", () => {
    expect(wonBookingError({ bookingValue: 320000 })).toBeNull();
    expect(wonBookingError({ bookingValue: 320000, guestCount: 300 })).toBeNull();
  });
  it("refuses zero, negative, NaN and over-large values", () => {
    expect(wonBookingError({ bookingValue: 0 })).toMatch(/greater than 0/);
    expect(wonBookingError({ bookingValue: -5 })).toMatch(/greater than 0/);
    expect(wonBookingError({ bookingValue: Number.NaN })).toMatch(/greater than 0/);
    expect(wonBookingError({ bookingValue: MAX_BOOKING_VALUE })).toMatch(/too large/);
  });
  it("refuses a guest count that is not a whole number of at least 1", () => {
    expect(wonBookingError({ bookingValue: 1, guestCount: 0 })).toMatch(/Guest count/);
    expect(wonBookingError({ bookingValue: 1, guestCount: 2.5 })).toMatch(/Guest count/);
  });
});

describe("the Won rule the dialog satisfies", () => {
  it("names the booking value gap the board and bulk action look for", () => {
    const r = validateLeadStatusChange("WON", { bookingValue: null });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(WON_BOOKING_GAP);
  });
  it("passes once the booking value sent with the Won is used", () => {
    expect(validateLeadStatusChange("WON", { bookingValue: 320000 }).ok).toBe(true);
  });
});
