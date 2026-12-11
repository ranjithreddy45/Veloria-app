import { describe, it, expect } from "vitest";
import { vendorPaymentSummary } from "./vendor-payment-status";

describe("vendorPaymentSummary", () => {
  it("₹50,000 with ₹20,000 paid → ₹30,000 outstanding, partial", () => {
    expect(vendorPaymentSummary({ amount: 50000, paidPayouts: 20000 })).toEqual({ amount: 50000, paid: 20000, outstanding: 30000, status: "PARTIAL" });
  });
  it("clearing the remaining ₹30,000 → Full Payment Made", () => {
    expect(vendorPaymentSummary({ amount: 50000, paidPayouts: 50000 }).status).toBe("FULL");
  });
  it("nothing paid → pending; netted advance counts as paid", () => {
    expect(vendorPaymentSummary({ amount: 1000, paidPayouts: 0 }).status).toBe("PENDING");
    expect(vendorPaymentSummary({ amount: 1000, paidPayouts: 400, nettedAdvance: 600 }).status).toBe("FULL");
  });
  it("overpayment never shows negative outstanding", () => {
    expect(vendorPaymentSummary({ amount: 1000, paidPayouts: 1200 }).outstanding).toBe(0);
  });
});
