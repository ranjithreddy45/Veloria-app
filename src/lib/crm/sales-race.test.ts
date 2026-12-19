import { expect, it } from "vitest";
import { rankRace } from "./sales-race";

const p = (name: string, achieved: number, target: number, points = 0) => ({ id: name, name, achieved, target, points });

it("ranks by share of their own target, not by rupees", () => {
  const r = rankRace([p("Big", 600_000, 2_000_000), p("Small", 500_000, 1_000_000)]);
  expect(r.map((x) => [x.name, x.place, x.pct])).toEqual([["Small", 1, 50], ["Big", 2, 30]]);
  expect(r[0].toPass).toBeNull();
});

it("the amount to pass someone really passes them", () => {
  const r = rankRace([p("A", 581_000, 1_500_000), p("B", 246_536, 1_000_000)]);
  const { amount, name } = r[1].toPass!;
  expect(name).toBe("A");
  expect(rankRace([p("A", 581_000, 1_500_000), p("B", 246_536 + amount, 1_000_000)])[0].name).toBe("B");
});

it("equal shares share a place, nothing achieved has none, and no target means no race", () => {
  const r = rankRace([p("A", 50, 100), p("B", 100, 200), p("C", 25, 100), p("D", 0, 100), p("E", 10, 0)]);
  expect(r.map((x) => [x.name, x.place])).toEqual([["A", 1], ["B", 1], ["C", 3], ["D", null]]);
  expect(r[1].toPass).toBeNull();
  expect(r[3].toPass?.name).toBe("C");
});
