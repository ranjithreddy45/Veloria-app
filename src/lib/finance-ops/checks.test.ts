import { describe, expect, it } from "vitest";
import { approvalRefusal, maskAccount, nextRunDay, paymentChecks, previousWorkingDay, receiptDateAllowed, runTitle, shortRupees, type PaymentFacts } from "./checks";

const ready = (over: Partial<PaymentFacts> = {}): PaymentFacts => ({
  id: "p1",
  type: "VENDOR_PAYMENT",
  status: "PENDING",
  amount: 62000,
  vendorId: "v1",
  createdById: "fin",
  isAdvance: false,
  holdReason: null,
  bill: { id: "b1", vendorId: "v1", amount: 62000, status: "APPROVED", createdById: "fin" },
  order: { vendorId: "v1", amount: 65000 },
  work: { confirmedById: "ops" },
  otherPaidOnBill: 0,
  bank: { activeId: "acc1", pendingChange: false },
  ...over,
});

describe("paymentChecks (lock 2: no proof, no payment)", () => {
  it("passes when order, bill, work and bank all agree", () => {
    const r = paymentChecks(ready(), "fin");
    expect(r).toEqual({ ready: true, canEnterRun: true, outsideRunOnly: false, proof: [], reasons: [], summary: "Order, bill, work confirmed" });
  });

  it("holds a payment with no bill, no order or no confirmed work", () => {
    expect(paymentChecks(ready({ bill: null }), "fin").reasons).toContain("No bill");
    expect(paymentChecks(ready({ order: null }), "fin").reasons).toContain("No approved order for this bill");
    expect(paymentChecks(ready({ work: null }), "fin").reasons).toContain("Nobody confirmed the work");
  });

  it("holds an unapproved bill", () => {
    const r = paymentChecks(ready({ bill: { id: "b1", vendorId: "v1", amount: 62000, status: "DRAFT", createdById: "fin" } }), "fin");
    expect(r.ready).toBe(false);
    expect(r.reasons).toContain("The bill is not approved");
  });

  it("needs the vendor to agree across order, bill and payment", () => {
    expect(paymentChecks(ready({ order: { vendorId: "v2", amount: 65000 } }), "fin").reasons).toContain("The order and the bill are for different vendors");
    expect(paymentChecks(ready({ vendorId: "v3" }), "fin").reasons).toContain("The bill is for a different vendor");
  });

  it("needs the amounts to agree", () => {
    expect(paymentChecks(ready({ order: { vendorId: "v1", amount: 50000 } }), "fin").reasons[0]).toBe("The bill (₹62,000) is more than the order (₹50,000)");
    expect(paymentChecks(ready({ otherPaidOnBill: 10000 }), "fin").reasons[0]).toBe("Pays more than the bill: ₹72,000 against ₹62,000");
    // rupee rounding is not a mismatch
    expect(paymentChecks(ready({ amount: 62000.4 }), "fin").ready).toBe(true);
  });

  it("the person who confirmed the work cannot prepare the payment or have entered the bill", () => {
    expect(paymentChecks(ready({ work: { confirmedById: "fin" } }), "fin").reasons).toEqual([
      "The person who confirmed the work also prepared this payment",
      "The person who confirmed the work also entered the bill",
    ]);
  });

  it("an advance is ready without a bill, but only outside a run (F20)", () => {
    const r = paymentChecks(ready({ isAdvance: true, bill: null, order: null, work: null }), "fin");
    expect(r).toMatchObject({ ready: true, canEnterRun: true, outsideRunOnly: true, summary: "Advance: no bill or confirmed work yet" });
    expect(paymentChecks(ready(), "fin").outsideRunOnly).toBe(false);
    expect(paymentChecks(ready({ isAdvance: true }), "fin").proof).toEqual(["An advance can't be linked to a bill"]);
  });

  it("holds when the bank account changed, or there is none", () => {
    expect(paymentChecks(ready({ holdReason: "BANK_CHANGED", bank: { activeId: "acc1", pendingChange: true } }), "fin").reasons).toEqual([
      "Bank account changed: waiting for the call to the vendor and the MD",
    ]);
    expect(paymentChecks(ready({ bank: { activeId: null, pendingChange: false } }), "fin").reasons).toEqual(["No approved bank account for this vendor"]);
    // a bank hold does not stop a fully proved payment entering the run; missing proof does
    expect(paymentChecks(ready({ holdReason: "BANK_CHANGED" }), "fin")).toMatchObject({ ready: false, canEnterRun: true });
    expect(paymentChecks(ready({ work: null }), "fin")).toMatchObject({ ready: false, canEnterRun: false, proof: ["Nobody confirmed the work"] });
  });

  it("an owner payout needs no vendor proof, but still the MD", () => {
    const r = paymentChecks(ready({ type: "OWNER_PAYOUT", vendorId: null, bill: null, order: null, work: null }), "fin");
    expect(r).toMatchObject({ ready: true, summary: "Owner payout" });
  });

  it("only a pending payment can be put up for approval", () => {
    expect(paymentChecks(ready({ status: "APPROVED" }), "fin").reasons).toEqual(["Already approved"]);
  });
});

describe("approvalRefusal (lock 1: nobody pays alone)", () => {
  it("only the MD approves", () => {
    expect(approvalRefusal({ userId: "fin", isMd: false }, { createdById: "x", preparedById: "x" })).toBe("Only the MD approves payments.");
  });
  it("the MD cannot approve what they prepared", () => {
    expect(approvalRefusal({ userId: "md", isMd: true }, { createdById: "md", preparedById: "fin" })).toMatch(/prepared/);
    expect(approvalRefusal({ userId: "md", isMd: true }, { createdById: "fin", preparedById: "md" })).toMatch(/prepared/);
  });
  it("the MD approves what Finance prepared", () => {
    expect(approvalRefusal({ userId: "md", isMd: true }, { createdById: "fin", preparedById: "fin" })).toBeNull();
  });
});

describe("runs on Monday and Thursday", () => {
  const ist = (s: string) => new Date(`${s}+05:30`);
  it("picks today when it is a run day, else the next one", () => {
    expect(nextRunDay(ist("2026-12-24T10:00:00"))).toBe("2026-12-24"); // Thursday
    expect(nextRunDay(ist("2026-12-25T10:00:00"))).toBe("2026-12-28"); // Fri → Mon
    expect(nextRunDay(ist("2026-12-22T23:30:00"))).toBe("2026-12-24"); // Tue night IST → Thu
    expect(nextRunDay(ist("2026-12-28T01:00:00"))).toBe("2026-12-28"); // Mon early IST (still Sunday in UTC)
  });
  it("names the run by its day", () => {
    expect(runTitle("2026-12-24")).toBe("Thursday payments");
    expect(runTitle("2026-12-28")).toBe("Monday payments");
    expect(runTitle("2026-12-28", "OUTSIDE_RUN")).toBe("Payment outside a run");
  });
});

describe("formatting", () => {
  it("short rupees and masked accounts", () => {
    expect(shortRupees(148000)).toBe("₹1.48L");
    expect(shortRupees(795000)).toBe("₹7.95L");
    expect(shortRupees(100000)).toBe("₹1L");
    expect(shortRupees(62000)).toBe("₹62,000");
    expect(maskAccount("1234 5678 9012")).toBe("••••9012");
    expect(maskAccount(null)).toBe("");
  });
});

describe("review fixes", () => {
  it("a payment to a vendor filed as an owner payout or commission cannot enter a run", () => {
    const r = paymentChecks(ready({ type: "OWNER_PAYOUT" }), "fin");
    expect(r.canEnterRun).toBe(false);
    expect(r.proof[0]).toMatch(/must be a vendor payment/);
    // and the bank hold still applies to it
    expect(paymentChecks(ready({ type: "COMMISSION", bank: { activeId: "a", pendingChange: true } }), "fin").reasons).toContain(
      "Bank account changed: waiting for the call to the vendor and the MD",
    );
  });
  it("advances netted against the bill reduce what can be paid on it", () => {
    const bill = { id: "b1", vendorId: "v1", amount: 100000, status: "APPROVED", createdById: "fin", netted: 40000 };
    const r = paymentChecks(ready({ amount: 100000, bill, order: { vendorId: "v1", amount: 100000 } }), "fin");
    expect(r.proof).toEqual(["Pays more than the bill: ₹1,00,000 against ₹60,000 after advances"]);
    expect(paymentChecks(ready({ amount: 60000, bill, order: { vendorId: "v1", amount: 100000 } }), "fin").ready).toBe(true);
  });
});

describe("receipt dates with Finance controls on (owner decision: cash may take the previous working day)", () => {
  const ist = (s: string) => new Date(`${s}+05:30`);
  it("the previous working day skips Sunday", () => {
    expect(previousWorkingDay(ist("2026-12-22T10:00:00"))).toBe("2026-12-21"); // Tue → Mon
    expect(previousWorkingDay(ist("2026-12-28T10:00:00"))).toBe("2026-12-26"); // Mon → Sat
  });
  it("today for everything; the previous working day for cash only", () => {
    const now = ist("2026-12-28T11:00:00");
    expect(receiptDateAllowed("2026-12-28", "BANK_TRANSFER", now)).toBe(true);
    expect(receiptDateAllowed("2026-12-26", "CASH", now)).toBe(true);
    expect(receiptDateAllowed("2026-12-26", "BANK_TRANSFER", now)).toBe(false);
    expect(receiptDateAllowed("2026-12-24", "CASH", now)).toBe(false);
  });
});
