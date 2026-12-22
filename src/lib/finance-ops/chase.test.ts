import { describe, expect, it } from "vitest";
import {
  actNowOrder,
  inCustomerWindow,
  isRealDay,
  chaseBillDue,
  chaseBillProof,
  REMINDER_TEMPLATE_BODY,
  reminderSendRefusal,
  reminderTemplateParams,
  reminderText,
  cashLimitRefusal,
  chaseCash,
  chaseClose,
  chaseEvent,
  chaseUnmatchedReceipt,
  cumulativeDueBy,
  customerReminder,
  dateRefusal,
  duplicateBills,
  effectiveMdAt,
  needsFinanceNow,
  type EventDueFacts,
} from "./chase";

// IST helper: "2027-03-10 10:30" → instant.
const ist = (s: string) => new Date(`${s.replace(" ", "T")}:00+05:30`);
const event = (over: Partial<EventDueFacts> = {}): EventDueFacts => ({
  invoiceId: "inv1",
  eventDay: "2027-03-20", // a Saturday
  total: 100000,
  paid: 30000,
  balance: 70000,
  createdAt: ist("2027-01-01 12:00"),
  installments: [
    { amount: 30000, dueDay: "2027-01-01" },
    { amount: 50000, dueDay: "2027-03-05" },
    { amount: 20000, dueDay: "2027-03-18" },
  ],
  credit: null,
  label: "Wedding at Hall A",
  ...over,
});

describe("cumulativeDueBy", () => {
  it("uses the invoice's instalments", () => {
    expect(cumulativeDueBy(event(), "2027-03-05")).toBe(80000);
    expect(cumulativeDueBy(event(), "2027-03-04")).toBe(30000);
  });
  it("falls back to the 30/50/20 terms", () => {
    const e = event({ installments: [] });
    expect(cumulativeDueBy(e, "2027-03-04")).toBe(30000);
    expect(cumulativeDueBy(e, "2027-03-05")).toBe(80000);
    expect(cumulativeDueBy(e, "2027-03-18")).toBe(100000);
  });
});

describe("chaseEvent (spec §5)", () => {
  it("nothing more than 15 days out, nothing when paid", () => {
    expect(chaseEvent(event(), ist("2027-03-04 12:00"))).toEqual([]);
    expect(chaseEvent(event({ paid: 100000, balance: 0 }), ist("2027-03-19 12:00"))).toEqual([]);
  });
  it("15 days before with the part payment unpaid: call the same day, MD after 3 working days", () => {
    const [i] = chaseEvent(event(), ist("2027-03-05 11:00"));
    expect(i.rule).toBe("LOW_PAID_15");
    expect(i.amount).toBe(50000);
    expect(i.dueAt).toEqual(ist("2027-03-05 19:00")); // Friday
    expect(i.mdAt).toEqual(ist("2027-03-08 19:00")); // Fri, Sat and Mon (Sunday off) have passed
  });
  it("15-day instalment paid: nothing until 3 days before", () => {
    expect(chaseEvent(event({ paid: 80000, balance: 20000 }), ist("2027-03-10 12:00"))).toEqual([]);
  });
  it("3 days before, balance unpaid: Finance the same day, the MD 2 days before", () => {
    const [i] = chaseEvent(event({ paid: 80000, balance: 20000 }), ist("2027-03-17 12:00"));
    expect(i.rule).toBe("BALANCE_3");
    expect(i.dueAt).toEqual(ist("2027-03-17 19:00"));
    expect(i.mdAt).toEqual(ist("2027-03-18 10:00"));
  });
  it("a booking made 1 day before is due at once and reaches the MD at once", () => {
    const [i] = chaseEvent(event({ createdAt: ist("2027-03-19 15:00"), paid: 0, balance: 100000 }), ist("2027-03-19 15:05"));
    expect(i.rule).toBe("BALANCE_3");
    expect(i.mdAt).toEqual(ist("2027-03-19 15:00"));
  });
  it("event over: call the next working day, MD after 3 working days", () => {
    const [i] = chaseEvent(event(), ist("2027-03-22 12:00"));
    expect(i.rule).toBe("EVENT_OVER");
    expect(i.from).toEqual(ist("2027-03-22 10:00")); // Sunday 21st is off
    expect(i.mdAt).toEqual(ist("2027-03-24 19:00"));
  });
  it("test 9: corporate credit is not late before its credit date", () => {
    const credit = { creditDay: "2027-04-15" };
    expect(chaseEvent(event({ credit }), ist("2027-03-19 12:00"))).toEqual([]);
    expect(chaseEvent(event({ credit }), ist("2027-04-10 12:00"))).toEqual([]);
    const [i] = chaseEvent(event({ credit }), ist("2027-04-16 12:00"));
    expect(i.rule).toBe("CREDIT_OVERDUE");
  });
});

describe("customerReminder: 15, 7 and 3 days before", () => {
  const url = "https://app.example.test";
  it("picks the latest stage reached, from 10:00", () => {
    expect(customerReminder(event(), ist("2027-03-04 12:00"), url)).toBeNull();
    expect(customerReminder(event(), ist("2027-03-05 09:00"), url)).toBeNull();
    expect(customerReminder(event(), ist("2027-03-05 10:00"), url)?.stage).toBe(15);
    expect(customerReminder(event(), ist("2027-03-10 10:00"), url)?.stage).toBe(15);
    expect(customerReminder(event(), ist("2027-03-13 10:00"), url)?.stage).toBe(7);
    expect(customerReminder(event(), ist("2027-03-17 10:00"), url)?.stage).toBe(3);
    expect(customerReminder(event(), ist("2027-03-21 10:00"), url)).toBeNull();
  });
  it("carries the amount and the payment link, and stops once paid or on credit", () => {
    const r = customerReminder(event(), ist("2027-03-05 10:00"), url)!;
    expect(r.amount).toBe(50000);
    expect(r.link).toBe(`${url}/pay/inv1`);
    expect(r.text).toContain("₹50,000");
    expect(r.text).toContain(r.link);
    expect(customerReminder(event(), ist("2027-03-17 10:00"), url)?.amount).toBe(70000);
    expect(customerReminder(event({ paid: 100000, balance: 0 }), ist("2027-03-17 10:00"), url)).toBeNull();
    expect(customerReminder(event({ credit: { creditDay: "2027-04-01" } }), ist("2027-03-17 10:00"), url)).toBeNull();
  });
});

describe("receipts, cash and the close", () => {
  it("an unmatched receipt is explained the next working day and reaches the MD the working day after, at 18:30", () => {
    const r = { id: "p1", amount: 15000, paidDay: "2027-03-13", label: "UPI" }; // Saturday
    expect(chaseUnmatchedReceipt(r, ist("2027-03-14 12:00"))).toBeNull(); // Sunday
    const i = chaseUnmatchedReceipt(r, ist("2027-03-15 10:00"))!;
    expect(i.dueAt).toEqual(ist("2027-03-15 18:30"));
    expect(i.mdAt).toEqual(ist("2027-03-16 18:30"));
  });
  it("cash: deposit the next banking day, the MD the day after", () => {
    const i = chaseCash({ id: "c1", amount: 40000, paidDay: "2027-03-15", label: "Cash" }, ist("2027-03-16 10:00"))!;
    expect(i.dueAt).toEqual(ist("2027-03-16 19:00"));
    expect(i.mdAt).toEqual(ist("2027-03-17 10:00"));
  });
  it("test 8: a missing close reminds Finance at 18:30 and reaches the MD at 10:30 the next working day", () => {
    expect(chaseClose(new Set(), ist("2027-03-15 18:00"), undefined, "2027-03-15")).toEqual([]);
    const [i] = chaseClose(new Set(), ist("2027-03-15 18:30"), undefined, "2027-03-15");
    expect(i.entityId).toBe("2027-03-15");
    expect(i.mdAt).toEqual(ist("2027-03-16 10:30"));
    expect(chaseClose(new Set(["2027-03-13", "2027-03-15"]), ist("2027-03-15 18:31"))).toEqual([]);
    // Saturday's close is chased on Monday (Sunday off)
    const monday = chaseClose(new Set(), ist("2027-03-15 10:31")).map((x) => x.entityId);
    expect(monday).toEqual(["2027-03-13"]);
    expect(chaseClose(new Set(), ist("2027-03-15 10:31"))[0].mdAt).toEqual(ist("2027-03-15 10:30"));
    // nothing before the day chasing began
    expect(chaseClose(new Set(), ist("2027-03-15 10:31"), undefined, "2027-03-14")).toEqual([]);
  });
});

describe("items", () => {
  const base = { rule: "LOW_PAID_15", dueAt: ist("2027-03-05 19:00"), mdAt: ist("2027-03-10 10:00"), promisedDate: null, waitingForUserId: null, mdDecision: null, eventDay: "2027-03-20" };
  it("a date given pushes the MD to the end of that day; the MD's decision ends it", () => {
    expect(effectiveMdAt({ ...base, promisedDate: new Date("2027-03-12T00:00:00Z") })).toEqual(ist("2027-03-12 19:00"));
    expect(effectiveMdAt({ ...base, mdDecision: "ALLOWED" })).toBeNull();
    // the unpaid-event-in-2-days message is never pushed
    expect(effectiveMdAt({ ...base, rule: "BALANCE_3", promisedDate: new Date("2027-03-25T00:00:00Z") })).toEqual(base.mdAt);
  });
  it("waiting items leave Finance's list", () => {
    expect(needsFinanceNow(base, ist("2027-03-06 12:00"))).toBe(true);
    expect(needsFinanceNow({ ...base, waitingForUserId: "u" }, ist("2027-03-06 12:00"))).toBe(false);
    expect(needsFinanceNow({ ...base, promisedDate: new Date("2027-03-08T00:00:00Z") }, ist("2027-03-06 12:00"))).toBe(false);
    expect(needsFinanceNow({ ...base, promisedDate: new Date("2027-03-05T00:00:00Z") }, ist("2027-03-06 12:00"))).toBe(true);
  });
  it("most urgent first", () => {
    const a = { ...base, id: "a", dueAt: ist("2027-03-09 19:00"), mdAt: ist("2027-03-01 10:00") };
    const b = { ...base, id: "b", dueAt: ist("2027-03-05 19:00"), mdAt: ist("2027-03-30 10:00") };
    const c = { ...base, id: "c", dueAt: ist("2027-03-07 19:00"), mdAt: null };
    expect(actNowOrder([b, c, a], ist("2027-03-08 12:00")).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("a date can be given once and moved once", () => {
    expect(dateRefusal({ dateSetCount: 0 }, "2027-03-10", "2027-03-08")).toBeNull();
    expect(dateRefusal({ dateSetCount: 1 }, "2027-03-12", "2027-03-08")).toBeNull();
    expect(dateRefusal({ dateSetCount: 2 }, "2027-03-14", "2027-03-08")).toMatch(/moved once/);
    expect(dateRefusal({ dateSetCount: 0 }, "2027-03-07", "2027-03-08")).toMatch(/past/);
  });
});

describe("cash limit and duplicate bills (spec §7)", () => {
  it("blocks cash that takes one event above ₹1,99,999", () => {
    expect(cashLimitRefusal(0, 199999)).toBeNull();
    expect(cashLimitRefusal(150000, 49999)).toBeNull();
    expect(cashLimitRefusal(150000, 50000)).toMatch(/at most ₹49,999 more/);
    expect(cashLimitRefusal(199999, 1)).toMatch(/already reached/);
  });
  it("warns on the same vendor and amount within 30 days, or the same bill reference", () => {
    const d = (id: string, vendorId: string, amount: number, day: string, vendorRef?: string) => ({ id, vendorId, amount, createdAt: new Date(`${day}T06:00:00Z`), billNumber: `VB-${id}`, vendorRef });
    const out = duplicateBills([d("1", "v1", 12000, "2027-03-01"), d("2", "v1", 12000, "2027-03-20"), d("3", "v1", 12000, "2027-05-01"), d("4", "v2", 12000, "2027-03-02"), d("5", "v2", 9000, "2027-06-01", "INV-77"), d("6", "v2", 7000, "2027-06-02", "inv-77")]);
    expect(out.map((x) => [x.billId, x.likeBillId])).toEqual([["2", "1"], ["6", "5"]]);
  });
});

describe("customer reminder over WhatsApp (owner-approved template, 22 Dec)", () => {
  it("the template values are positional: amount, due date, event date, link, in that order", () => {
    const p = reminderTemplateParams({ amount: 50000, dueDay: "2027-03-05", eventDay: "2027-03-20", link: "https://app.example.test/pay/inv1" });
    expect(Object.keys(p)).toEqual(["amount", "dueDate", "eventDate", "link"]);
    // sendWhatsApp maps Object.values(params) to {{1}}..{{4}}
    expect(Object.values(p)).toEqual(["₹50,000", "Fri, 5 Mar", "Sat, 20 Mar", "https://app.example.test/pay/inv1"]);
    expect(REMINDER_TEMPLATE_BODY).toBe("Veloria Grand: a payment of {{1}} is due by {{2}} for your event on {{3}}. Pay here: {{4}}\nThank you.");
    expect(reminderText(p)).toBe("Veloria Grand: a payment of ₹50,000 is due by Fri, 5 Mar for your event on Sat, 20 Mar. Pay here: https://app.example.test/pay/inv1\nThank you.");
  });
  it("WhatsApp accepts the body: it neither starts nor ends with a variable, and nothing touches the link", () => {
    expect(REMINDER_TEMPLATE_BODY.startsWith("{{")).toBe(false);
    expect(REMINDER_TEMPLATE_BODY.trimEnd().endsWith("}}")).toBe(false);
    // The link is followed by a line break, so no character can be read as part of the URL.
    expect(REMINDER_TEMPLATE_BODY).toContain("{{4}}\n");
  });
  it("the logged text is exactly what the template sends", () => {
    const r = customerReminder(event(), ist("2027-03-05 10:00"), "https://app.example.test")!;
    expect(r.text).toBe(reminderText(reminderTemplateParams({ amount: r.amount, dueDay: r.dueDay, eventDay: r.eventDay, link: r.link })));
  });
  it("re-checks before sending", () => {
    const now = ist("2027-03-05 10:05");
    const ok = { createdAt: ist("2027-03-05 10:00"), now, invoiceStatus: "SENT", balance: 50000, bookingStatus: "CONFIRMED", contactLive: true, phone: "+91 98000 00001", optedOut: false };
    expect(reminderSendRefusal(ok)).toBeNull();
    expect(reminderSendRefusal({ ...ok, balance: 0 })).toBe("Paid");
    expect(reminderSendRefusal({ ...ok, invoiceStatus: "PAID" })).toBe("Invoice is not open");
    expect(reminderSendRefusal({ ...ok, bookingStatus: "CANCELLED" })).toBe("Booking cancelled");
    expect(reminderSendRefusal({ ...ok, phone: "" })).toBe("No phone number");
    expect(reminderSendRefusal({ ...ok, optedOut: true })).toBe("Customer switched WhatsApp off");
    expect(reminderSendRefusal({ ...ok, contactLive: false })).toBe("No customer");
    expect(reminderSendRefusal({ ...ok, createdAt: ist("2027-03-04 09:00") })).toBe("Too old to send");
  });
});

describe("vendor bill due dates (owner, 22 Dec)", () => {
  const base = { payoutId: "po1", amount: 40000, createdAt: ist("2027-03-01 12:00"), payee: "Vendor", missing: "No work confirmation" };
  it("a bill without proof reaches the MD 2 days before it is due", () => {
    expect(chaseBillProof({ ...base, dueDay: "2027-03-12" }).mdAt).toEqual(ist("2027-03-10 10:00")); // Fri due -> Wed
    // 2 days before is a Sunday: the working day before it
    expect(chaseBillProof({ ...base, dueDay: "2027-03-16" }).mdAt).toEqual(ist("2027-03-13 10:00"));
    // already inside the window: at once
    expect(chaseBillProof({ ...base, createdAt: ist("2027-03-11 15:00"), dueDay: "2027-03-12" }).mdAt).toEqual(ist("2027-03-11 15:00"));
  });
  it("without a due date it keeps the 3-working-day rule", () => {
    expect(chaseBillProof(base).mdAt).toEqual(ist("2027-03-04 12:00"));
  });
  const bill = { billId: "b1", billNumber: "VB-1", owed: 40000, dueDay: "2027-03-12", payee: "Vendor", draft: false, createdAt: ist("2027-03-01 12:00") };
  it("a bill due within 3 days goes on Finance's list; the MD one day before", () => {
    expect(chaseBillDue(bill, ist("2027-03-08 12:00"))).toBeNull();
    const i = chaseBillDue(bill, ist("2027-03-09 10:30"))!;
    expect(i.rule).toBe("BILL_DUE_SOON");
    expect(i.from).toEqual(ist("2027-03-09 10:00"));
    expect(i.dueAt).toEqual(ist("2027-03-09 19:00"));
    expect(i.mdAt).toEqual(ist("2027-03-11 10:00"));
    expect(i.title).toBe("Vendor payment due Fri, 12 Mar");
    expect(chaseBillDue(bill, ist("2027-03-15 10:00"))!.title).toMatch(/late since/);
  });
  it("nothing when it is paid or already in a run (nothing owed outside a run)", () => {
    expect(chaseBillDue({ ...bill, owed: 0 }, ist("2027-03-10 12:00"))).toBeNull();
  });
});

describe("review fixes: reminders only in the day, real dates only", () => {
  const url = "https://app.example.test";
  it("never at night, on any day: only 10:00 to 19:00 IST", () => {
    // a day inside the 7-day stage, not the mark itself
    expect(customerReminder(event(), ist("2027-03-14 02:05"), url)).toBeNull();
    expect(customerReminder(event(), ist("2027-03-14 23:35"), url)).toBeNull();
    expect(customerReminder(event(), ist("2027-03-14 09:59"), url)).toBeNull();
    expect(customerReminder(event(), ist("2027-03-14 10:00"), url)?.stage).toBe(7); // a Sunday: any day
    expect(customerReminder(event(), ist("2027-03-14 18:59"), url)?.stage).toBe(7);
    expect(customerReminder(event(), ist("2027-03-14 19:00"), url)).toBeNull();
    expect(inCustomerWindow(ist("2027-03-14 12:00"))).toBe(true);
    expect(inCustomerWindow(ist("2027-03-14 19:30"))).toBe(false);
  });
  it("says when the event reached the stage (10:00 on the stage day, or when the invoice was raised)", () => {
    expect(customerReminder(event(), ist("2027-03-14 12:00"), url)?.reachedAt).toEqual(ist("2027-03-13 10:00"));
    const late = event({ createdAt: ist("2027-03-14 11:00") });
    expect(customerReminder(late, ist("2027-03-14 12:00"), url)?.reachedAt).toEqual(ist("2027-03-14 11:00"));
  });
  it("refuses days that do not exist", () => {
    expect(isRealDay("2027-02-28")).toBe(true);
    expect(isRealDay("2028-02-29")).toBe(true);
    expect(isRealDay("2027-02-29")).toBe(false);
    expect(isRealDay("2027-02-31")).toBe(false);
    expect(isRealDay("2027-13-01")).toBe(false);
    expect(dateRefusal({ dateSetCount: 0 }, "2027-02-31", "2027-02-01")).toBe("Pick a date.");
  });
});
