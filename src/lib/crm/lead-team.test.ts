import { describe, expect, it } from "vitest";
import type { QueueView } from "./lead-queue";
import { groupLeads, median, NO_MONTH, replyTime, sumMonth, targetPct, teamNumbers } from "./lead-team";

const created = new Date("2026-12-19T06:00:00Z");
const lead = (views: QueueView[], status = "CONTACTED", replyMin?: number) => ({
  status,
  createdAt: created,
  firstRespondedAt: replyMin === undefined ? null : new Date(created.getTime() + replyMin * 60_000),
  views,
});

describe("team numbers", () => {
  it("counts each number from the same leads", () => {
    const n = teamNumbers([
      lead(["uncontacted", "stale"], "NEW"),
      lead(["overdue", "replied"], "CONTACTED", 10),
      lead(["replied", "visited"], "WON", 30),
      lead(["replied"], "LOST", -2),
    ]);
    expect(n).toEqual({ leads: 4, uncontacted: 1, replied: 3, medianReplyMin: 10, overdue: 1, stale: 1, visits: 1, won: 1, conversion: 25 });
  });
  it("has no median and no conversion without leads", () => {
    expect(teamNumbers([])).toMatchObject({ leads: 0, medianReplyMin: null, conversion: null });
  });
  it("median of an even count is the middle", () => {
    expect(median([1, 100, 3, 5])).toBe(4);
  });
  it("puts a lead under every property it was quoted for", () => {
    const g = groupLeads([{ id: 1, at: ["a", "b"] }, { id: 2, at: ["a"] }], (l) => l.at);
    expect([g.get("a")?.length, g.get("b")?.length]).toEqual([2, 1]);
  });
});

describe("the month against target", () => {
  it("leaves people without a target out of the total once targets exist", () => {
    const a = { ...NO_MONTH, value: 5, targetValue: 10, bookings: 1 };
    const b = { ...NO_MONTH, value: 7, bookings: 2 };
    expect(sumMonth([a, b])).toMatchObject({ value: 5, targetValue: 10, bookings: 1 });
    expect(sumMonth([b])).toMatchObject({ value: 7, targetValue: 0 });
  });
  it("remembers the latest typed amount", () => {
    const early = { ...NO_MONTH, targetValue: 1, enteredAt: new Date("2026-12-01") };
    const late = { ...NO_MONTH, targetValue: 1, enteredAt: new Date("2026-12-19") };
    expect(sumMonth([late, early]).enteredAt).toEqual(late.enteredAt);
    expect(sumMonth([]).enteredAt).toBeNull();
  });
  it("draws a bar only when there is a target", () => {
    expect([targetPct(3, 0), targetPct(3, 4), targetPct(9, 4), targetPct(0, 4)]).toEqual([null, 75, 100, 0]);
  });
});

it("reply times stay short", () => {
  expect([null, 0, 4, 90, 60 * 24, 60 * 72].map(replyTime)).toEqual(["–", "<1 min", "4 min", "1.5 h", "24 h", "3 d"]);
});
