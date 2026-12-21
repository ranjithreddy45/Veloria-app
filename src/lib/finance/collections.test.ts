import { describe, expect, it } from "vitest";
import { groupCollections, onTimeOf, overdueSteps, paymentSteps, stepName, summarizeCollections, type CollectInvoiceInput } from "./collections";

// Noon India time on a day, as an instant.
const ist = (d: string) => new Date(`${d}T12:00:00+05:30`);
const inv = (over: Partial<CollectInvoiceInput> = {}): CollectInvoiceInput => ({
  id: "i1",
  number: "INV-1",
  status: "PARTIALLY_PAID",
  total: 100_000,
  paid: 30_000,
  createdAt: ist("2026-11-01"),
  dueDate: ist("2026-12-18"),
  eventDate: ist("2026-12-20"),
  ownerId: "nay",
  venueId: "v1",
  customer: "A Customer",
  installments: [
    { id: "a", label: "Booking advance (30%) — On the day of booking — blocks the slot", amount: 30_000, dueDate: ist("2026-11-01"), order: 0 },
    { id: "b", label: "Part payment (50%) — 15 days before the event", amount: 50_000, dueDate: ist("2026-12-05"), order: 1 },
    { id: "c", label: "Final balance (20%) — 48 hours before the event", amount: 20_000, dueDate: ist("2026-12-18"), order: 2 },
  ],
  payments: [{ amount: 30_000, at: ist("2026-11-01") }],
  ...over,
});

describe("collections", () => {
  it("names each step briefly", () => {
    expect(stepName("Booking advance (30%) — On the day of booking — blocks the slot")).toBe("Booking advance");
    expect(stepName("Final balance (20%) — 2 hours before event")).toBe("Final balance");
  });

  it("spreads what was paid oldest-due first and dates each step in India days", () => {
    const s = paymentSteps(inv(), "2026-12-21");
    expect(s.map((x) => [x.step, x.unpaid, x.dueKey, x.daysOverdue, x.paidKey])).toEqual([
      ["Booking advance", 0, "2026-11-01", 50, "2026-11-01"],
      ["Part payment", 50_000, "2026-12-05", 16, null],
      ["Final balance", 20_000, "2026-12-18", 3, null],
    ]);
    expect(s.every((x) => x.eventOver)).toBe(true);
  });

  it("a step due before the invoice existed is due the day it was raised", () => {
    const s = paymentSteps(inv({ createdAt: ist("2026-12-10") }), "2026-12-21");
    expect(s[1]!.dueKey).toBe("2026-12-10");
  });

  it("a paid, cancelled or refunded invoice owes nothing", () => {
    expect(paymentSteps(inv({ status: "PAID", paid: 100_000 }), "2026-12-21").every((x) => x.unpaid === 0)).toBe(true);
    expect(paymentSteps(inv({ status: "CANCELLED" }), "2026-12-21")).toEqual([]);
    expect(paymentSteps(inv({ status: "REFUNDED" }), "2026-12-21")).toEqual([]);
  });

  it("a step marked paid without a payment covering it owes nothing and is left out of paid on time", () => {
    const s = paymentSteps(inv({ status: "PAID", paid: 100_000, payments: [{ amount: 30_000, at: ist("2026-11-01") }] }), "2026-12-21");
    expect(s.map((x) => [x.unpaid, x.paidKey])).toEqual([[0, "2026-11-01"], [0, null], [0, null]]);
    expect(onTimeOf(s, "2026-12-21")).toEqual({ onTime: 1, late: 0, unpaid: 0, total: 1, pct: 100 });
  });

  it("an invoice with no plan is one step due on its due date", () => {
    const s = paymentSteps(inv({ installments: [], paid: 0, payments: [], dueDate: ist("2026-12-25") }), "2026-12-21");
    expect(s.map((x) => [x.step, x.unpaid, x.daysOverdue])).toEqual([["Full amount", 100_000, -4]]);
  });

  it("is not overdue on its due day, only from the next day", () => {
    const s = paymentSteps(inv({ installments: [], paid: 0, payments: [], dueDate: ist("2026-12-21") }), "2026-12-21");
    expect(s[0]!.daysOverdue).toBe(0);
    expect(summarizeCollections(s, "2026-12-21").overdue).toBe(0);
  });

  it("counts on time, late and still unpaid among steps due in the last 90 days", () => {
    const paidLate = inv({ id: "i2", status: "PAID", paid: 100_000, payments: [{ amount: 30_000, at: ist("2026-11-01") }, { amount: 70_000, at: ist("2026-12-19") }] });
    const s = [...paymentSteps(inv(), "2026-12-21"), ...paymentSteps(paidLate, "2026-12-21")];
    // advance on time twice; part payment unpaid + paid late; final unpaid + paid late
    expect(onTimeOf(s, "2026-12-21")).toEqual({ onTime: 2, late: 2, unpaid: 2, total: 6, pct: 33 });
  });

  it("sums what is owed, overdue, ageing and the weeks ahead", () => {
    const future = inv({ id: "i3", number: "INV-3", paid: 0, payments: [], installments: [{ id: "z", label: "Part payment (50%)", amount: 10_000, dueDate: ist("2026-12-24"), order: 0 }], dueDate: ist("2026-12-24"), eventDate: ist("2027-01-10") });
    const s = [...paymentSteps(inv(), "2026-12-21"), ...paymentSteps(future, "2026-12-21")];
    const t = summarizeCollections(s, "2026-12-21");
    expect(t.outstanding).toBe(80_000);
    expect(t.outstandingInvoices).toBe(2);
    expect(t.overdue).toBe(70_000);
    expect(t.overdueSteps).toBe(2);
    expect(t.overdueAfterEvent).toBe(70_000);
    expect(t.dueNext7).toBe(10_000);
    expect(t.weeks[0]).toBe(10_000);
    expect(t.ageing.map((a) => [a.key, a.amount, a.count])).toEqual([["1-7", 20_000, 1], ["8-30", 50_000, 1], ["31-60", 0, 0], ["60+", 0, 0]]);
    expect(overdueSteps(s).map((x) => x.step)).toEqual(["Part payment", "Final balance"]);
    expect(groupCollections(s, "2026-12-21", (x) => x.ownerId)).toEqual([
      expect.objectContaining({ key: "nay", outstanding: 80_000, overdue: 70_000, overdueSteps: 2, dueNext30: 10_000 }),
    ]);
  });
});
