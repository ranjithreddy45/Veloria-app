import { describe, expect, it } from "vitest";
import { billDueDay, VENDOR_BILL_DUE_DAYS } from "./bill-due";

describe("vendor bill due day (F18, F19)", () => {
  it("uses the bill's own due date when it has one", () => {
    expect(billDueDay({ dueDate: new Date("2027-03-15T00:00:00Z"), approvedAt: new Date("2027-03-01T05:00:00Z") })).toBe("2027-03-15");
  });
  it("otherwise 7 days after approval, by the IST day", () => {
    expect(VENDOR_BILL_DUE_DAYS).toBe(7);
    // 23:30 IST on 1 Mar is still 1 Mar in India
    expect(billDueDay({ dueDate: null, approvedAt: new Date("2027-03-01T18:00:00Z") })).toBe("2027-03-08");
    // 00:30 IST on 2 Mar
    expect(billDueDay({ dueDate: null, approvedAt: new Date("2027-03-01T19:00:00Z") })).toBe("2027-03-09");
  });
  it("a draft bill with no due date has none yet", () => {
    expect(billDueDay({ dueDate: null, approvedAt: null })).toBeNull();
  });
});
