import { describe, expect, it } from "vitest";
import { gatewayMatched, matchReceipts, refsIn, type BankLineFact, type ReceiptFact } from "./matching";

const r = (id: string, amount: number, day: string, refs: string[] = [], method = "UPI"): ReceiptFact => ({ id, amount, day, method, refs });
const l = (id: string, credit: number, day: string, description = "UPI CREDIT", reference: string | null = null): BankLineFact => ({ id, credit, day, description, reference });

describe("matchReceipts (spec §7: reference first, then amount and date; uncertain = suggestion)", () => {
  it("matches on the reference number when the amount agrees", () => {
    const out = matchReceipts([r("p1", 25000, "2027-03-10", ["UTR412345678901"])], [l("b1", 25000, "2027-03-12", "NEFT UTR412345678901 SOMEONE"), l("b2", 25000, "2027-03-10")]);
    expect(out.auto).toEqual([{ paymentId: "p1", bankTxnId: "b1", how: "REFERENCE" }]);
    expect(out.suggestions).toEqual([]);
  });
  it("a reference with a different amount is neither matched nor offered (a match needs the same amount)", () => {
    const out = matchReceipts([r("p1", 25000, "2027-03-10", ["UTR412345678901"])], [l("b1", 24000, "2027-03-10", "x", "UTR412345678901")]);
    expect(out.auto).toEqual([]);
    expect(out.suggestions).toEqual([]);
  });
  it("weekend money: a line up to 3 days before or 4 days after the receipt is suggested, never matched", () => {
    // credited Saturday, receipt written Monday
    const sat = matchReceipts([r("p1", 15000, "2027-03-15")], [l("b1", 15000, "2027-03-13")]);
    expect(sat.auto).toEqual([]);
    expect(sat.suggestions[0]).toMatchObject({ paymentId: "p1", bankTxnId: "b1" });
    // Friday transfer credited Tuesday after a Monday holiday
    expect(matchReceipts([r("p1", 15000, "2027-03-12")], [l("b1", 15000, "2027-03-16")]).suggestions).toHaveLength(1);
    expect(matchReceipts([r("p1", 15000, "2027-03-15")], [l("b1", 15000, "2027-03-11")]).suggestions).toEqual([]);
  });
  it("one line, same amount, same or next day: matched", () => {
    const out = matchReceipts([r("p1", 15000, "2027-03-10")], [l("b1", 15000, "2027-03-11"), l("b2", 9000, "2027-03-10")]);
    expect(out.auto).toEqual([{ paymentId: "p1", bankTxnId: "b1", how: "AMOUNT_DATE" }]);
  });
  it("never matches silently when unsure: two receipts with one line, or days apart", () => {
    const two = matchReceipts([r("p1", 15000, "2027-03-10"), r("p2", 15000, "2027-03-10")], [l("b1", 15000, "2027-03-10")]);
    expect(two.auto).toEqual([]);
    expect(two.suggestions).toHaveLength(1);
    const apart = matchReceipts([r("p1", 15000, "2027-03-10")], [l("b1", 15000, "2027-03-13")]);
    expect(apart.auto).toEqual([]);
    expect(apart.suggestions[0].why).toMatch(/3 days apart/);
    const far = matchReceipts([r("p1", 15000, "2027-03-10")], [l("b1", 15000, "2027-03-20")]);
    expect(far.suggestions).toEqual([]);
  });
  it("cash and money out are never matched", () => {
    expect(matchReceipts([r("p1", 5000, "2027-03-10", [], "CASH")], [l("b1", 5000, "2027-03-10")]).auto).toEqual([]);
    expect(matchReceipts([r("p1", 5000, "2027-03-10")], [{ ...l("b1", 0, "2027-03-10") }]).auto).toEqual([]);
  });
  it("each bank line is used once", () => {
    const out = matchReceipts([r("p1", 5000, "2027-03-10", ["TXN99887766"]), r("p2", 5000, "2027-03-10")], [l("b1", 5000, "2027-03-10", "TXN99887766")]);
    expect(out.auto).toEqual([{ paymentId: "p1", bankTxnId: "b1", how: "REFERENCE" }]);
    expect(out.suggestions).toEqual([]);
  });
});

describe("refsIn and gateway", () => {
  it("finds reference-like tokens", () => {
    expect(refsIn("Paid by UPI, UTR 412345678901, thanks")).toEqual(["412345678901"]);
    expect(refsIn("no numbers here")).toEqual([]);
  });
  it("a Razorpay receipt with a gateway id is matched to the gateway", () => {
    expect(gatewayMatched({ method: "RAZORPAY", transactionId: "pay_Abc123" })).toBe(true);
    expect(gatewayMatched({ method: "UPI", transactionId: "pay_Abc123" })).toBe(false);
    expect(gatewayMatched({ method: "RAZORPAY", transactionId: null })).toBe(false);
  });
});
