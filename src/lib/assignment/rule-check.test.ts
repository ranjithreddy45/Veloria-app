import { describe, it, expect } from "vitest";
import { cleanRule, conditionsOf } from "./rule-check";

const area = { field: "area", operator: "in", value: ["YELAHANKA", "KR_PURAM"] };

describe("a rule must have someone to assign to", () => {
  it("direct needs a person, and keeps no leftover list", () => {
    expect(cleanRule({ assignmentMethod: "DIRECT", assignToUserId: null, assignToTeam: [], conditions: [area] })).toEqual({
      ok: false, error: "Choose who gets these leads.",
    });
    expect(cleanRule({ assignmentMethod: "DIRECT", assignToUserId: "u1", assignToTeam: ["x"], conditions: [area] })).toEqual({
      ok: true, rule: { assignToUserId: "u1", assignToTeam: [], people: ["u1"] },
    });
  });
  it("sharing needs two different people", () => {
    const one = cleanRule({ assignmentMethod: "ROUND_ROBIN", assignToTeam: ["a", "a"], conditions: [area] });
    expect(one.ok).toBe(false);
    expect(cleanRule({ assignmentMethod: "ROUND_ROBIN", assignToUserId: "z", assignToTeam: ["a", "b"], conditions: [area] })).toEqual({
      ok: true, rule: { assignToUserId: null, assignToTeam: ["a", "b"], people: ["a", "b"] },
    });
  });
  it("smart may have no list (any available rep)", () => {
    expect(cleanRule({ assignmentMethod: "SMART", assignToTeam: [], conditions: [area] }).ok).toBe(true);
  });
  it("area and lead-type values must be real ones", () => {
    const base = { assignmentMethod: "DIRECT" as const, assignToUserId: "u1", assignToTeam: [] };
    expect(cleanRule({ ...base, conditions: [{ field: "area", operator: "equals", value: "Yelahanka" }] }).ok).toBe(false);
    expect(cleanRule({ ...base, conditions: [{ field: "area", operator: "equals", value: "SARJAPUR" }] }).ok).toBe(true);
    expect(cleanRule({ ...base, conditions: [{ field: "salesTeam", operator: "equals", value: "Corporate" }] }).ok).toBe(false);
    expect(cleanRule({ ...base, conditions: [{ field: "salesTeam", operator: "equals", value: "CORPORATE" }] }).ok).toBe(true);
    expect(cleanRule({ ...base, conditions: [{ field: "area", operator: "in", value: [] }] }).ok).toBe(false);
  });
});

describe("reading saved conditions", () => {
  it("reads a list, and a list saved as text", () => {
    expect(conditionsOf([area])).toEqual([area]);
    expect(conditionsOf(JSON.stringify([area]))).toEqual([area]);
  });
  it("anything else is no conditions", () => {
    expect(conditionsOf("not json")).toEqual([]);
    expect(conditionsOf(null)).toEqual([]);
    expect(conditionsOf({ field: "area" })).toEqual([]);
  });
});
