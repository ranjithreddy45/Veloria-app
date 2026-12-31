import { describe, expect, it } from "vitest";
import { bestOf, contestOf, rankStandings, SPRINT_TABS } from "./sprint-extras";

describe("personal bests", () => {
  it("measures this period against the best earlier one", () => {
    expect(bestOf(1395000, [1510000, 900000], 1)).toEqual({ now: 1395000, best: 1510000, toBeat: 115001, beaten: false });
  });
  it("needs more than the record, not the same", () => {
    expect(bestOf(4, [4, 2])).toMatchObject({ beaten: false, toBeat: 1 });
    expect(bestOf(5, [4, 2])).toMatchObject({ beaten: true, toBeat: 0 });
  });
  it("has nothing to beat without an earlier figure", () => {
    expect(bestOf(3, [])).toEqual({ now: 3, best: null, toBeat: null, beaten: false });
    expect(bestOf(3, [0, 0])).toMatchObject({ best: null });
  });
});

describe("contests", () => {
  const rows = [
    { id: "a", name: "Anika", value: 114 },
    { id: "k", name: "Kabir", value: 93 },
    { id: "p", name: "Priya", value: 93 },
    { id: "z", name: "Zed", value: 0 },
  ];
  it("ranks best first, ties share a place, and nothing-yet is left out", () => {
    expect(rankStandings(rows).map((r) => [r.name, r.place])).toEqual([["Anika", 1], ["Kabir", 2], ["Priya", 2]]);
  });
  it("gives the viewer their own line", () => {
    const c = contestOf({ key: "revenue", title: "Revenue Champion", period: "Monthly", rule: "Share of target reached" }, rows, "p", (v) => `${v}%`);
    expect(c.table[0]).toMatchObject({ name: "Anika", text: "114%" });
    expect(c.you).toEqual({ place: 2, text: "93%" });
  });
  it("says nothing for a viewer who is not in it", () => {
    expect(contestOf({ key: "x", title: "X", period: "Weekly", rule: "" }, rows, "z", String).you).toBeNull();
    expect(contestOf({ key: "x", title: "X", period: "Weekly", rule: "" }, [], "a", String).table).toEqual([]);
  });
});

describe("the tabs", () => {
  it("are the design's six, each under the sprint", () => {
    expect(SPRINT_TABS.map((t) => t.title)).toEqual(["Sales sprint", "Personal bests", "Competitions", "Reward store", "Sales coach", "Earn Velos"]);
    expect(SPRINT_TABS.every((t) => t.href.startsWith("/sales/sprint"))).toBe(true);
  });
});
