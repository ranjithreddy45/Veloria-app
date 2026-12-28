import { expect, it } from "vitest";
import { closureWeeks, mondayOf, ownerAt, weeklyClosures, type Closure } from "./weekly-closures";

const at = (d: string) => new Date(`${d}T06:00:00Z`);

it("covers 3 months of weeks, newest first, each starting on a Monday in India", () => {
  const weeks = closureWeeks(at("2026-12-30"));
  expect(weeks[0]).toBe("2026-12-28");
  expect(weeks.at(-1)).toBe("2026-09-28");
  expect(weeks).toHaveLength(14);
  // Sunday 19:00 UTC is already Monday in India.
  expect(closureWeeks(new Date("2026-12-27T19:00:00Z"))[0]).toBe("2026-12-28");
  expect(closureWeeks(at("2026-05-31")).at(-1)).toBe(mondayOf("2026-02-28"));
  expect(mondayOf("2027-01-03")).toBe("2026-12-28");
});

it("credits whoever held the lead when it closed, not who has it now", () => {
  const close = at("2026-10-30");
  expect(ownerAt([], close, "now")).toBe("now");
  expect(ownerAt([{ at: at("2026-10-01"), from: "x", to: "y" }], close, "now")).toBe("now");
  expect(ownerAt([{ at: at("2026-12-27"), from: "b", to: "now" }, { at: at("2026-12-19"), from: "a", to: "b" }], close, "now")).toBe("a");
  // An old move that does not say from whom: the person it was given to before that.
  expect(ownerAt([{ at: at("2026-12-04"), to: "now" }, { at: at("2026-09-24"), to: "a" }], close, "now")).toBe("a");
  expect(ownerAt([{ at: at("2026-12-04"), to: "now" }], close, "now")).toBeNull();
});

it("counts per person and week, keeps people with none, joins two logins of one person", () => {
  const people = [
    { id: "nil", name: "Rep Nil", active: true },
    { id: "a", name: "Rep A", active: true },
    { id: "a-old", name: "rep  a", active: false },
    { id: "gone", name: "Rep Gone", active: false },
  ];
  const c = (personId: string | null, d: string, leadId: string | null = d): Closure => ({ personId, at: at(d), leadId, customer: `C ${d}` });
  const got = weeklyClosures(
    ["2026-12-28", "2026-12-21"],
    [c("a", "2026-12-28"), c("a-old", "2026-12-27"), c("a", "2026-12-21"), c("gone", "2026-12-22"), c(null, "2026-12-23", null), c("a", "2026-12-20")],
    people,
    ["nil", "a"],
  );
  expect(got.rows.map((r) => [r.name, r.left, r.total, r.counts])).toEqual([
    ["Rep A", false, 3, [1, 2]],
    ["Rep Gone", true, 1, [0, 1]],
    ["Rep Nil", false, 0, [0, 0]],
    ["Not recorded", false, 1, [0, 1]],
  ]);
  expect(got.totals).toEqual([1, 4]);
  expect(got.total).toBe(5);
  expect(got.closures.map((x) => x.day)).toEqual(["2026-12-28", "2026-12-27", "2026-12-23", "2026-12-22", "2026-12-21"]);
});
