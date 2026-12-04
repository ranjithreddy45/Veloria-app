import { describe, it, expect } from "vitest";
import { isBookableQuote, minPaymentLinkPercent, BOOKING_ADVANCE_PCT, PAYMENT_TERMS } from "./quotation-calc";

describe("isBookableQuote", () => {
  it("approved and sent quotes can be paid for and blocked", () => {
    expect(isBookableQuote("APPROVED", null)).toBe(true);
    expect(isBookableQuote("SENT", null)).toBe(true);
  });
  it("a quote stranded as CONVERTED without a booking can still be blocked", () => {
    expect(isBookableQuote("CONVERTED", null)).toBe(true);
  });
  it("a converted quote that has its booking, drafts and pending quotes cannot", () => {
    expect(isBookableQuote("CONVERTED", "bk1")).toBe(false);
    expect(isBookableQuote("DRAFT", null)).toBe(false);
    expect(isBookableQuote("PENDING_APPROVAL", null)).toBe(false);
  });
});

describe("minPaymentLinkPercent", () => {
  it("the first payment must be at least the booking advance from PAYMENT_TERMS", () => {
    expect(BOOKING_ADVANCE_PCT).toBe(PAYMENT_TERMS[0].pct);
    expect(minPaymentLinkPercent(100000, 100000)).toBe(BOOKING_ADVANCE_PCT);
    expect(minPaymentLinkPercent(100000, 99999.5)).toBe(BOOKING_ADVANCE_PCT); // rounding
  });
  it("later payments may be any size", () => {
    expect(minPaymentLinkPercent(100000, 70000)).toBe(1);
  });
});
