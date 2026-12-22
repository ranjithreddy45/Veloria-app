import { describe, expect, it } from "vitest";
import {
  closeOutcome,
  countMatched,
  countOnTime,
  countPaid,
  countProfitReady,
  DEFAULT_TARGETS,
  matchDeadline,
  paidDueKey,
  paidOutcome,
  round1,
  scoreFive,
  type FiveInputs,
} from "./five-numbers";

const closedOneDayLate = closeOutcome({ closingMonth: "2026-12", closedKey: "2027-01-06" }, "2027-01", 5, "2027-01-20");

describe("five numbers: spec test 10, the worked example", () => {
  const inp: FiveInputs = {
    paid3d: { done: 12, total: 14 },
    matched: { done: 57, total: 60 },
    onTime: { done: 28, total: 32 },
    profit7d: { done: 3, total: 6 },
    closed: closedOneDayLate,
  };
  const s = scoreFive(inp);

  it("gives 25.7, 19.0, 18.4, 8.3 and 7.5 points", () => {
    expect(s.rows.map((r) => round1(r.points ?? 0))).toEqual([25.7, 19.0, 18.4, 8.3, 7.5]);
  });
  it("totals 79 of 100", () => {
    expect(s.totalShown).toBe(79);
    expect(s.possible).toBe(100);
  });
  it("can be recalculated by hand from the formula", () => {
    const hand = (12 / 14) * 30 + (57 / 60) * 20 + Math.min(1, 28 / 32 / 0.95) * 20 + Math.min(1, 3 / 6 / 0.9) * 15 + 15 / 2;
    expect(s.total).toBeCloseTo(hand, 6);
  });
});

describe("five numbers: scoring rules", () => {
  const full: FiveInputs = {
    paid3d: { done: 10, total: 10 },
    matched: { done: 10, total: 10 },
    onTime: { done: 10, total: 10 },
    profit7d: { done: 10, total: 10 },
    closed: closeOutcome({ closingMonth: "2026-12", closedKey: "2027-01-05" }, "2027-01", 5, "2027-01-20"),
  };

  it("never gives more than the full points above target", () => {
    const s = scoreFive({ ...full, onTime: { done: 10, total: 10 } }, { ...DEFAULT_TARGETS, onTime: 80 });
    expect(s.rows[2].points).toBe(20);
    expect(s.totalShown).toBe(100);
  });

  it("leaves out a number with no records and spreads its points over the rest", () => {
    const s = scoreFive({ ...full, profit7d: { done: 0, total: 0 } });
    expect(s.rows[3].leftOut).toBe(true);
    expect(s.rows[3].points).toBeNull();
    expect(s.rows[0].maxPoints).toBeCloseTo((30 * 100) / 85, 6);
    expect(s.total).toBeCloseTo(100, 6);
  });

  it("number 5: on time full, up to 2 days late half, later none, still open and in grace left out", () => {
    expect(closeOutcome({ closingMonth: "2026-12", closedKey: "2027-01-04" }, "2027-01", 5, "2027-01-20").state).toBe("on-time");
    expect(closeOutcome({ closingMonth: "2026-12", closedKey: "2027-01-07" }, "2027-01", 5, "2027-01-20").state).toBe("half");
    expect(closeOutcome({ closingMonth: "2026-12", closedKey: "2027-01-08" }, "2027-01", 5, "2027-01-20").state).toBe("late");
    expect(closeOutcome({ closingMonth: "2026-12", closedKey: null }, "2027-01", 5, "2027-01-06").state).toBe("pending");
    expect(closeOutcome({ closingMonth: "2026-12", closedKey: null }, "2027-01", 5, "2027-01-08").state).toBe("late");
  });
});

describe("number 1: events fully paid 3 days before", () => {
  it("is due 3 days before, or at booking when booked less than 3 days before", () => {
    expect(paidDueKey({ key: "a", eventKey: "2027-01-20", madeKey: "2026-12-01", fullyPaidKey: null })).toBe("2027-01-17");
    expect(paidDueKey({ key: "b", eventKey: "2027-01-20", madeKey: "2027-01-19", fullyPaidKey: null })).toBe("2027-01-19");
  });

  it("test 9: a corporate credit booking is not late before its credit date", () => {
    const e = { key: "c", eventKey: "2027-01-10", madeKey: "2026-12-01", fullyPaidKey: null, creditKey: "2027-02-09" };
    expect(paidOutcome(e, "2027-01-20")).toBe("not-due");
    expect(paidOutcome(e, "2027-02-09")).toBe("not-due");
    expect(paidOutcome(e, "2027-02-10")).toBe("late");
    expect(paidOutcome({ ...e, fullyPaidKey: "2027-02-01" }, "2027-02-20")).toBe("on-time");
    // Without the credit the same event is already late.
    expect(paidOutcome({ ...e, creditKey: null }, "2027-01-20")).toBe("late");
  });

  it("an event the MD allowed to run unpaid still counts as not paid on time", () => {
    const e = { key: "d", eventKey: "2027-01-10", madeKey: "2026-12-01", fullyPaidKey: "2027-01-10" };
    expect(paidOutcome(e, "2027-01-20")).toBe("late");
  });

  it("counts only events held this month up to today", () => {
    const r = countPaid(
      [
        { key: "1", eventKey: "2027-01-05", madeKey: "2026-12-01", fullyPaidKey: "2027-01-01" },
        { key: "2", eventKey: "2027-01-06", madeKey: "2026-12-01", fullyPaidKey: null },
        { key: "3", eventKey: "2027-01-25", madeKey: "2026-12-01", fullyPaidKey: null },
        { key: "4", eventKey: "2026-12-30", madeKey: "2026-12-01", fullyPaidKey: null },
      ],
      "2027-01",
      "2027-01-14",
    );
    expect([r.done, r.total]).toEqual([1, 2]);
  });
});

describe("number 2: receipts matched by the end of the next working day", () => {
  it("skips Sunday", () => {
    expect(matchDeadline("2027-01-09")).toBe("2027-01-11"); // Saturday → Monday
    expect(matchDeadline("2027-01-11")).toBe("2027-01-12");
  });
  it("is not counted before the next working day ends", () => {
    const r = countMatched(
      [
        { id: "a", receiptKey: "2027-01-11", matchedKey: "2027-01-12" },
        { id: "b", receiptKey: "2027-01-11", matchedKey: "2027-01-13" },
        { id: "c", receiptKey: "2027-01-11", matchedKey: null },
        { id: "d", receiptKey: "2027-01-13", matchedKey: null },
      ],
      "2027-01",
      "2027-01-14",
    );
    expect([r.done, r.total]).toEqual([1, 3]);
  });
});

describe("number 3: bills, owners and taxes paid on time", () => {
  it("a bill waiting on someone else is not late for Finance", () => {
    const r = countOnTime(
      [
        { id: "a", kind: "TAX", label: "GST", amount: 1, dueKey: "2027-01-10", paidKey: "2027-01-10" },
        { id: "b", kind: "RENT", label: "Rent", amount: 1, dueKey: "2027-01-05", paidKey: "2027-01-07" },
        { id: "c", kind: "VENDOR_BILL", label: "Bill", amount: 1, dueKey: "2027-01-05", paidKey: null, waitingOn: "Event Operations" },
        { id: "d", kind: "VENDOR_BILL", label: "Bill", amount: 1, dueKey: "2027-01-05", paidKey: "2027-01-12", excusedUntilKey: "2027-01-12" },
        { id: "e", kind: "SALARY", label: "Salaries", amount: 1, dueKey: "2027-01-31", paidKey: null },
      ],
      "2027-01",
      "2027-01-14",
    );
    expect([r.done, r.total]).toEqual([2, 3]);
    expect(r.rows.find((x) => x.id === "c")?.outcome).toBe("waiting");
  });
});

describe("number 4: event profit ready in 7 days", () => {
  it("counts events whose 7 days ended this month", () => {
    const r = countProfitReady(
      [
        { key: "1", eventKey: "2027-01-01", closedKey: "2027-01-06" },
        { key: "2", eventKey: "2027-01-02", closedKey: "2027-01-10" },
        { key: "3", eventKey: "2027-01-03", closedKey: null },
        { key: "4", eventKey: "2027-01-10", closedKey: null },
        { key: "5", eventKey: "2026-12-20", closedKey: null },
      ],
      "2027-01",
      "2027-01-14",
    );
    expect([r.done, r.total]).toEqual([1, 3]);
  });
});
