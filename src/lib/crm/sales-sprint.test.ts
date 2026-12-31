import { describe, expect, it } from "vitest";
import type { Pipeline, PlanLead } from "./game-plan";
import { challengeOf, fewestToReach, focusDeals, projectionOf, whatIfDeals } from "./sales-sprint";

const lead = (id: string, value: number | null, ownerId = "u1", note = "Quotation given, no advance yet"): PlanLead => ({ id, name: `Lead ${id}`, ownerId, value, note });
const pipe = (over: Partial<Pipeline> = {}): Pipeline => ({
  won: { count: 0, value: 0, top: [] },
  quoted: { count: 0, value: 0, top: [] },
  quiet: { count: 0, value: 0, top: [] },
  toQuote: { count: 0, top: [] },
  overdue: 0,
  untouched: 0,
  ...over,
});
const names = (id: string | null) => (id === "u2" ? "Rohan" : id ? "Someone" : null);

describe("the level being chased", () => {
  it("is the next of the four, with what is left to reach it", () => {
    expect(challengeOf({ achieved: 54.4, target: 80 })).toEqual({ level: 3, amount: 60, toGo: 60 - 54.4, pct: 90, done: false });
  });
  it("starts at level 1 with nothing booked", () => {
    expect(challengeOf({ achieved: 0, target: 80 })).toMatchObject({ level: 1, amount: 20, toGo: 20, pct: 0, done: false });
  });
  it("is done once the target is reached", () => {
    expect(challengeOf({ achieved: 90, target: 80 })).toEqual({ level: 4, amount: 80, toGo: 0, pct: 100, done: true });
  });
  it("has nothing to chase without a target", () => {
    expect(challengeOf({ achieved: 5, target: 0 }).done).toBe(true);
  });
});

describe("what if we close…", () => {
  const p = pipe({
    won: { count: 1, value: 3, top: [lead("w", 3)] },
    quoted: { count: 3, value: 9, top: [lead("a", 5), lead("w", 3), lead("b", 1), lead("z", null)] },
  });
  const deals = whatIfDeals(p);

  it("offers each lead once, biggest first, and only those with a figure", () => {
    expect(deals.map((d) => [d.id, d.won])).toEqual([["a", false], ["w", true], ["b", false]]);
  });
  it("adds the ticked quotations to a rupee target", () => {
    const plan = { achieved: 54, target: 80, unit: "value" as const };
    expect(projectionOf(plan, { amount: 60 }, deals, new Set(["a", "w"]))).toEqual({ projected: 62, overLevel: 2, overTarget: -18 });
    expect(projectionOf(plan, { amount: 60 }, deals, new Set())).toEqual({ projected: 54, overLevel: -6, overTarget: -26 });
  });
  it("adds one each to a bookings target", () => {
    expect(projectionOf({ achieved: 4, target: 10, unit: "bookings" }, { amount: 5 }, deals, new Set(["a", "b"])).projected).toBe(6);
  });
  it("finds the fewest deals that reach a figure", () => {
    expect(fewestToReach(deals, 6, "value")).toEqual(["a", "w"]);
    expect(fewestToReach(deals, 4, "value")).toEqual(["a"]);
    expect(fewestToReach(deals, 2, "bookings")).toEqual(["a", "w"]);
  });
  it("ticks everything when even all of them fall short, and nothing when nothing is needed", () => {
    expect(fewestToReach(deals, 100, "value")).toEqual(["a", "w", "b"]);
    expect(fewestToReach(deals, 0, "value")).toEqual([]);
  });
});

describe("three deals to focus on", () => {
  it("puts a lead marked Won with no payment first, then a quiet quotation, then a teammate's", () => {
    const p = pipe({
      won: { count: 1, value: 3, top: [lead("w", 3)] },
      quoted: { count: 3, value: 9, top: [lead("a", 5), lead("q", 3), lead("r", 1, "u2")] },
      quiet: { count: 1, value: 3, top: [lead("q", 3, "u1", "No contact for 8 days")] },
    });
    const out = focusDeals(p, new Set(["u2"]), names);
    expect(out.map((d) => [d.kind, d.lead.id])).toEqual([["advance", "w"], ["quiet", "q"], ["assist", "r"]]);
    expect(out[0]!.tag).toBe("Won, not paid");
    expect(out[1]!.tag).toBe("8 days quiet");
    expect(out[2]!.why).toContain("Rohan has no booking yet this month");
  });
  it("asks for a first call when a quotation's customer was never contacted", () => {
    const q = lead("q", 3, "u1", "Never contacted");
    const out = focusDeals(pipe({ won: { count: 1, value: 1, top: [lead("w", 1)] }, quoted: { count: 1, value: 3, top: [q] }, quiet: { count: 1, value: 3, top: [q] } }), new Set(), names);
    expect(out[1]).toMatchObject({ kind: "quiet", tag: "Never contacted", title: "Make the first call" });
  });
  it("starts from the biggest quotation when nothing is marked Won", () => {
    const p = pipe({ quoted: { count: 2, value: 6, top: [lead("a", 5), lead("b", 1)] } });
    const out = focusDeals(p, new Set(), names);
    expect(out.map((d) => [d.kind, d.lead.id, d.tag])).toEqual([["advance", "a", "Ready to book"], ["advance", "b", "Ready to book"]]);
  });
  it("never shows the same lead twice", () => {
    const only = lead("a", 5, "u2", "No contact for 4 days");
    const p = pipe({ quoted: { count: 1, value: 5, top: [only] }, quiet: { count: 1, value: 5, top: [only] } });
    expect(focusDeals(p, new Set(["u2"]), names).map((d) => d.lead.id)).toEqual(["a"]);
  });
  it("fills an empty place with the warm lead that has no quotation", () => {
    const p = pipe({ quoted: { count: 1, value: 5, top: [lead("a", 5)] }, toQuote: { count: 1, top: [lead("t", null, "u1", "Event in 3 days")] } });
    expect(focusDeals(p, new Set(), names).map((d) => [d.kind, d.lead.id])).toEqual([["advance", "a"], ["quote", "t"]]);
  });
  it("is empty with nothing open", () => {
    expect(focusDeals(pipe(), new Set(), names)).toEqual([]);
  });
});
