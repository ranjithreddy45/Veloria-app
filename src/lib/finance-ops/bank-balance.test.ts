import { describe, expect, it } from "vitest";
import { lastLineOfDay, type DayLine } from "./bank-balance";

// Opening 1,00,000; +50,000 → 1,50,000; −20,000 → 1,30,000; +5,000 → 1,35,000
const day: DayLine[] = [
  { id: "a", credit: 50_000, debit: 0, runningBalance: 150_000, order: 0 },
  { id: "b", credit: 0, debit: 20_000, runningBalance: 130_000, order: 1 },
  { id: "c", credit: 5_000, debit: 0, runningBalance: 135_000, order: 2 },
];

describe("the last bank line of a day (latest bank balance)", () => {
  it("is found from the balances, whatever order the statement listed them in", () => {
    expect(lastLineOfDay(day)).toEqual({ line: day[2], certain: true });
    const newestFirst = day.map((l, i) => ({ ...l, order: 2 - i }));
    expect(lastLineOfDay(newestFirst)?.line.id).toBe("c");
    const shuffled = [day[1], day[2], day[0]].map((l, i) => ({ ...l, order: i }));
    expect(lastLineOfDay(shuffled)).toMatchObject({ line: { id: "c" }, certain: true });
  });
  it("one line is its own answer; none is null", () => {
    expect(lastLineOfDay([day[0]])).toEqual({ line: day[0], certain: true });
    expect(lastLineOfDay([])).toBeNull();
  });
  it("falls back to the import order, in the direction the balances chain", () => {
    // Two zero-amount lines carry the same balance: the balances alone cannot tell.
    const flat: DayLine[] = [
      { id: "x", credit: 0, debit: 0, runningBalance: 90_000, order: 0 },
      { id: "y", credit: 0, debit: 0, runningBalance: 90_000, order: 1 },
    ];
    expect(lastLineOfDay(flat)).toEqual({ line: flat[1], certain: true });
  });
  it("says when it is not certain", () => {
    const broken: DayLine[] = [
      { id: "p", credit: 10, debit: 0, runningBalance: 500, order: 0 },
      { id: "q", credit: 10, debit: 0, runningBalance: 900, order: 1 },
    ];
    expect(lastLineOfDay(broken)).toEqual({ line: broken[1], certain: false });
  });
});
