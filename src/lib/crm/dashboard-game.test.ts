import { describe, expect, it } from "vitest";
import { achievedHref, closingStreak, gameMoney, latestWins, levelOf, newsSince, openLeadsHref, podiumOf, streakText, teamQuests, teamRecords, weeklyRowOf } from "./dashboard-game";

const money = (n: number) => `₹${Math.round(n)}`;

describe("levelOf", () => {
  it("counts the levels reached and names the next", () => {
    expect(levelOf(0, 100)).toEqual({ reached: 0, next: { pct: 25, amount: 25, toGo: 25 } });
    expect(levelOf(34, 100)).toEqual({ reached: 1, next: { pct: 50, amount: 50, toGo: 16 } });
    expect(levelOf(75, 100)).toEqual({ reached: 3, next: { pct: 100, amount: 100, toGo: 25 } });
  });
  it("does not hand over a level that is a little short", () => {
    expect(levelOf(24.99, 100).reached).toBe(0);
    expect(levelOf(49.6, 100).reached).toBe(1);
  });
  it("has nothing next once the target is done, or without a target", () => {
    expect(levelOf(110, 100)).toEqual({ reached: 4, next: null });
    expect(levelOf(5, 0)).toEqual({ reached: 0, next: null });
  });
});

describe("closingStreak", () => {
  it("counts weeks in a row, newest first", () => {
    expect(closingStreak([3, 3, 4, 0, 2])).toEqual({ weeks: 3, capped: false });
    expect(closingStreak([0, 0, 1])).toEqual({ weeks: 0, capped: false });
    expect(closingStreak([])).toEqual({ weeks: 0, capped: false });
  });
  it("is not broken by a week that is not over yet", () => {
    expect(closingStreak([0, 2, 1, 0, 5])).toEqual({ weeks: 2, capped: false });
  });
  it("says when every week on record had a closure", () => {
    expect(closingStreak([1, 2, 3])).toEqual({ weeks: 3, capped: true });
    expect(closingStreak([0, 2, 3])).toEqual({ weeks: 2, capped: true });
  });
  it("is worth a badge from two weeks", () => {
    expect(streakText({ weeks: 1, capped: false })).toBeNull();
    expect(streakText({ weeks: 4, capped: false })).toBe("4 weeks in a row");
    expect(streakText({ weeks: 14, capped: true })).toBe("14+ weeks in a row");
  });
});

describe("weeklyRowOf", () => {
  const weekly = { rows: [{ id: "a", name: "Asha  Rao", left: false, total: 2, counts: [1, 1] }] };
  it("finds a row by id, else by name", () => {
    expect(weeklyRowOf(weekly, { id: "a", name: "x" })?.id).toBe("a");
    expect(weeklyRowOf(weekly, { id: "old-login", name: "asha rao" })?.id).toBe("a");
    expect(weeklyRowOf(weekly, { id: "z", name: "Zed" })).toBeNull();
    expect(weeklyRowOf(null, { id: "a", name: "x" })).toBeNull();
  });
});

describe("teamQuests", () => {
  const racers = [
    { achieved: 16, target: 15 },
    { achieved: 8, target: 15 },
    { achieved: 0, target: 20 },
  ];
  it("sets the next level, everyone on the board and beating last week", () => {
    const q = teamQuests({ team: { achieved: 27, target: 80 }, racers, weekTotals: [3, 4, 2], money });
    expect(q.map((x) => x.key)).toEqual(["milestone", "board", "week"]);
    expect(q[0]).toMatchObject({ title: "Reach 50% of the team target", detail: "₹13 to go", done: 27, goal: 40, complete: false });
    expect(q[1]).toMatchObject({ done: 2, goal: 3, complete: false, detail: "2 of 3 have closed a booking this month" });
    expect(q[2]).toMatchObject({ done: 3, goal: 5, complete: false, detail: "3 closed this week, 4 last week: 2 more" });
  });
  it("marks them done", () => {
    const q = teamQuests({ team: { achieved: 90, target: 80 }, racers: racers.map((r) => ({ ...r, achieved: 1 })), weekTotals: [5, 4], money });
    expect(q.map((x) => x.complete)).toEqual([true, true, true]);
    expect(q[2]).toMatchObject({ done: 5, goal: 5 });
  });
  it("asks for one closure when last week had none", () => {
    expect(teamQuests({ team: { achieved: 0, target: 0 }, racers: [], weekTotals: [0, 0], money })).toEqual([
      { key: "week", title: "Beat last week", detail: "0 closed this week, 0 last week: 1 more", done: 0, goal: 1, complete: false },
    ]);
  });
  it("leaves out what cannot be told", () => {
    expect(teamQuests({ team: { achieved: 0, target: 0 }, racers: [{ achieved: 1, target: 5 }], weekTotals: null, money })).toEqual([]);
  });
  it("calls the last level the target", () => {
    expect(teamQuests({ team: { achieved: 78, target: 80 }, racers: [], weekTotals: null, money })[0]!.title).toBe("Reach the team target");
  });
});

describe("podiumOf", () => {
  it("takes the first three who are placed", () => {
    const r = [{ place: 1, n: "a" }, { place: 2, n: "b" }, { place: 3, n: "c" }, { place: 4, n: "d" }];
    expect(podiumOf(r).map((x) => x?.n)).toEqual(["a", "b", "c"]);
  });
  it("leaves a step empty", () => {
    expect(podiumOf([{ place: 1 }, { place: null }])).toEqual([{ place: 1 }, null, null]);
    expect(podiumOf([])).toEqual([null, null, null]);
  });
});

describe("latestWins", () => {
  it("names who closed the newest", () => {
    const weekly = {
      rows: [{ id: "a", name: "Asha", left: false, total: 2, counts: [2] }],
      closures: [
        { rowId: "a", week: "2026-12-28", day: "2026-12-29", leadId: "l1", customer: "One" },
        { rowId: "gone", week: "2026-12-28", day: "2026-12-28", leadId: null, customer: "Two" },
        { rowId: "a", week: "2026-12-21", day: "2026-12-22", leadId: "l3", customer: "Three" },
      ],
    };
    expect(latestWins(weekly, 2)).toEqual([
      { ...weekly.closures[0], closer: "Asha" },
      { ...weekly.closures[1], closer: null },
    ]);
    expect(latestWins(null)).toEqual([]);
  });
});

describe("teamRecords", () => {
  const month = { key: "2026-12", name: "December" };
  const c = (rowId: string, day: string) => ({ rowId, week: "", day, leadId: null, customer: "x" });
  const weekly = {
    weeks: ["2026-12-28", "2026-12-21", "2026-12-14", "2026-12-07"],
    rows: [
      { id: "a", name: "Asha", left: false, total: 6, counts: [1, 1, 3, 1] },
      { id: "b", name: "Bela", left: false, total: 2, counts: [0, 2, 0, 0] },
      { id: "g", name: "Gone", left: true, total: 9, counts: [0, 0, 0, 9] },
    ],
    closures: [c("a", "2026-12-29"), c("a", "2026-12-22"), c("a", "2026-12-15"), c("a", "2026-11-30"), c("b", "2026-12-23"), c("b", "2026-12-24")],
  };
  it("names the holder of each record, never someone who left", () => {
    expect(teamRecords(weekly, month)).toEqual([
      { key: "streak", title: "Longest streak", holder: "Asha", stat: "4+ weeks in a row with a closure" },
      { key: "month", title: "Most closures in December", holder: "Asha", stat: "3 closures" },
      { key: "week", title: "Best week", holder: "Asha", stat: "3 closures, week of 14 Dec" },
    ]);
  });
  it("shares a tied record", () => {
    const tied = { ...weekly, rows: [weekly.rows[0]!, { id: "b", name: "Bela", left: false, total: 3, counts: [0, 3, 0, 0] }] };
    expect(teamRecords(tied, month)[2]).toEqual({ key: "week", title: "Best week", holder: "Asha and Bela", stat: "3 closures in one week" });
  });
  it("leaves a record open until someone earns it", () => {
    const quiet = { weeks: ["2026-12-28", "2026-12-21"], rows: [{ id: "a", name: "Asha", left: false, total: 1, counts: [0, 1] }], closures: [c("a", "2026-11-25")] };
    expect(teamRecords(quiet, month).map((r) => [r.holder, r.stat])).toEqual([
      [null, "Two weeks in a row takes it"],
      [null, "The first closure takes it"],
      [null, "Two closures in one week takes it"],
    ]);
    expect(teamRecords(null, month)).toEqual([]);
  });
});

describe("newsSince", () => {
  const now = { month: "2026-12", level: 2, done: ["a", "b"] };
  it("stays quiet on a first visit and in a new month", () => {
    expect(newsSince(null, now)).toEqual({ level: null, done: [] });
    expect(newsSince({ month: "2026-11", level: 0, done: [] }, now)).toEqual({ level: null, done: [] });
  });
  it("reports a new level and people newly done", () => {
    expect(newsSince({ month: "2026-12", level: 1, done: ["a"] }, now)).toEqual({ level: 2, done: ["b"] });
  });
  it("reports nothing when nothing moved, or it went down", () => {
    expect(newsSince(now, now)).toEqual({ level: null, done: [] });
    expect(newsSince({ month: "2026-12", level: 3, done: ["a", "b", "c"] }, now)).toEqual({ level: null, done: [] });
  });
});

describe("links", () => {
  it("open the same lists as the target board", () => {
    expect(achievedHref("team")).toBe("/leads?scope=all&show=advance");
    expect(achievedHref("mine")).toBe("/leads?scope=mine&show=advance");
    expect(achievedHref("u 1")).toBe("/leads?scope=all&show=advance&owner=u%201");
    expect(openLeadsHref("team")).toContain("scope=all&status=NEW,");
    expect(openLeadsHref("u1")).toContain("owner=u1&status=NEW,");
  });
});

describe("gameMoney", () => {
  it("keeps one decimal, like the target board", () => {
    expect([2720000, 1670000, 8000000, 16000000, 250000, 87500, 0].map(gameMoney)).toEqual(["₹27.2 L", "₹16.7 L", "₹80 L", "₹1.6 Cr", "₹2.5 L", "₹87,500", "₹0"]);
  });
});
