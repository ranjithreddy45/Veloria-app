import { describe, expect, it } from "vitest";
import { DEFAULT_LEAD_RULES as RULES, isGoodFit, leadRulesError, sameRules, staleSince, type FlagInput } from "./lead-rules";

const now = new Date("2026-12-19T06:00:00Z"); // 11:30 AM in India
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const lead = (over: Partial<FlagInput> = {}): FlagInput => ({ status: "CONTACTED", createdAt: ago(1000), lastTouchedAt: null, lastContactAt: null, ...over });

describe("stale", () => {
  it("a new lead after its hours, not before", () => {
    expect(staleSince(lead({ status: "NEW", createdAt: ago(23) }), RULES, now)).toBeNull();
    expect(staleSince(lead({ status: "NEW", createdAt: ago(25) }), RULES, now)).toEqual(ago(25));
  });
  it("any other open lead after its days, from the latest of touch and contact", () => {
    expect(staleSince(lead({ lastTouchedAt: ago(200), lastContactAt: ago(100) }), RULES, now)).toBeNull();
    expect(staleSince(lead({ lastTouchedAt: ago(200), lastContactAt: ago(300) }), RULES, now)).toEqual(ago(200));
    expect(staleSince(lead({ lastTouchedAt: ago(100) }), { ...RULES, staleOpenDays: 3 }, now)).toEqual(ago(100));
  });
  it("never a closed lead", () => {
    for (const status of ["WON", "LOST"]) expect(staleSince(lead({ status }), RULES, now)).toBeNull();
  });
});

describe("good fit", () => {
  const fit = (over: Partial<FlagInput>) => isGoodFit(lead({ eventDate: new Date("2027-02-01T00:00:00Z"), guestCount: 60, ...over }), RULES, now);
  it("needs a real date to come and enough guests", () => {
    expect(fit({})).toBe(true);
    expect(fit({ guestCount: 49 })).toBe(false);
    expect(fit({ guestCount: null })).toBe(false);
    expect(fit({ eventDate: null })).toBe(false);
    expect(fit({ eventDate: new Date("2026-12-18T00:00:00Z") })).toBe(false);
    expect(fit({ status: "LOST" })).toBe(false);
  });
  it("today still counts, however the day was stored", () => {
    expect(fit({ eventDate: new Date("2026-12-19T00:00:00Z") })).toBe(true);
    expect(fit({ eventDate: new Date("2026-12-18T18:30:00Z") })).toBe(true);
  });
  it("uses the property's own number where there is one", () => {
    const rules = { ...RULES, byVenue: { big: 200 } };
    const l = lead({ eventDate: new Date("2027-02-01T00:00:00Z"), guestCount: 120 });
    expect(isGoodFit({ ...l, venueId: "big" }, rules, now)).toBe(false);
    expect(isGoodFit({ ...l, venueId: "small" }, rules, now)).toBe(true);
  });
});

it("refuses rules that make no sense", () => {
  expect(leadRulesError(RULES)).toBeNull();
  for (const bad of [{ staleNewHours: 0 }, { staleOpenDays: 1.5 }, { minGuests: NaN }, { byVenue: { v: -1 } }]) expect(leadRulesError({ ...RULES, ...bad })).toBeTruthy();
});

it("knows when nothing was changed", () => {
  const a = { ...RULES, byVenue: { x: 100, y: 200 } };
  expect(sameRules(a, { ...RULES, byVenue: { y: 200, x: 100 } })).toBe(true);
  expect(sameRules(a, { ...RULES, byVenue: { x: 100 } })).toBe(false);
  expect(sameRules(a, { ...RULES, byVenue: { x: 100, z: 200 } })).toBe(false);
  expect(sameRules(a, { ...a, staleOpenDays: a.staleOpenDays + 1 })).toBe(false);
});
