import { describe, expect, it } from "vitest";
import { bookingsNeeded, heroPercent, leftOf, levelsReached, pickView, placeOf, shareOf, sideGoal, venueGoals, type Goal, type HeroPerson, type HeroSide, type HeroVenue, type TargetHeroData } from "./target-hero";

const side = (over: Partial<HeroSide> = {}): HeroSide => ({ sales: { achieved: 300, target: 1000 }, margin: { achieved: 90, target: null }, closed: 6, costed: 3, ...over });
const person = (id: string): HeroPerson => ({ ...side(), id, name: id, image: null });
const venue = (id: string, deals: [number, number], revenue: [number, number]): HeroVenue => ({ id, name: id, crm: null, deals: { achieved: deals[0], target: deals[1] }, revenue: { achieved: revenue[0], target: revenue[1] } });
const data = (over: Partial<TargetHeroData> = {}): TargetHeroData => ({ month: "January", daysLeft: 9, manager: true, viewerId: "me", mayEdit: false, mayEditVenues: false, company: side(), people: [person("a"), person("me")], venues: [venue("v1", [0, 0], [0, 0]), venue("v2", [1, 4], [50, 100])], ranks: { kind: "sales", rows: [] }, ...over });

describe("the goal a side aims at", () => {
  it("is sales until a margin target is typed, then margin", () => {
    expect(sideGoal(side())).toEqual({ kind: "sales", achieved: 300, target: 1000 });
    expect(sideGoal(side({ margin: { achieved: 90, target: 400 } }))).toEqual({ kind: "margin", achieved: 90, target: 400 });
    expect(sideGoal(side({ margin: { achieved: 90, target: 0 } })).kind).toBe("sales");
  });
});

describe("levels", () => {
  const g = (achieved: number, target = 2000): Goal => ({ kind: "margin", achieved, target });
  it("a near miss is not rounded up to the level", () => {
    expect(heroPercent(1499 / 2000)).toBe(74);
    expect(levelsReached([g(1499)])).toBe(2);
    expect(heroPercent(0.75)).toBe(75);
    expect(levelsReached([g(1500)])).toBe(3);
    expect(heroPercent(0.999)).toBe(99);
    expect(heroPercent(1.256)).toBe(125);
  });
  it("a loss reads as nothing done, and what is left includes it", () => {
    expect(shareOf([g(-100)])).toBe(0);
    expect(heroPercent(shareOf([g(-100)]))).toBe(0);
    expect(levelsReached([g(-100)])).toBe(0);
    expect(leftOf(g(-100))).toBe(2100);
  });
  it("a venue needs both goals; the one behind decides", () => {
    const goals = venueGoals(venue("v", [6, 8], [1080, 1500]));
    expect(heroPercent(shareOf(goals))).toBe(72);
    expect(levelsReached(goals)).toBe(2);
    expect(goals.map((x) => leftOf(x, 3))).toEqual([0, 45]);
  });
  it("a part booking is a whole one", () => {
    const [deals] = venueGoals(venue("v", [1, 3], [0, 0]));
    expect(leftOf(deals!, 2)).toBe(1);
    expect(levelsReached([deals!])).toBe(1);
  });
  it("no goals: nothing reached", () => {
    expect(levelsReached([])).toBe(0);
    expect(shareOf([])).toBe(0);
  });
});

describe("bookings needed", () => {
  it("only once there are enough bookings, and margin counts the costed ones", () => {
    expect(bookingsNeeded({ kind: "sales", achieved: 600, target: 1000 }, { closed: 6, costed: 3 })).toBe(4);
    expect(bookingsNeeded({ kind: "margin", achieved: 600, target: 1000 }, { closed: 6, costed: 3 })).toBeNull();
    expect(bookingsNeeded({ kind: "sales", achieved: 1000, target: 1000 }, { closed: 6, costed: 3 })).toBeNull();
    expect(bookingsNeeded({ kind: "margin", achieved: -5, target: 1000 }, { closed: 6, costed: 6 })).toBeNull();
  });
});

describe("the view that opens", () => {
  it("a manager starts on the company, a salesperson on their own", () => {
    expect(pickView(data(), null).scope).toBe("company");
    expect(pickView(data({ manager: false, people: [person("me")] }), null)).toMatchObject({ scope: "person", person: { id: "me" } });
  });
  it("keeps the saved choice while it exists", () => {
    expect(pickView(data(), { scope: "person", person: "a" })).toMatchObject({ scope: "person", person: { id: "a" } });
    expect(pickView(data(), { scope: "person", person: "gone" }).person?.id).toBe("me");
    expect(pickView(data({ people: [] }), { scope: "person" }).scope).toBe("company");
    expect(pickView(data(), { scope: "nonsense" }).scope).toBe("company");
  });
  it("venues open on the first one with a target", () => {
    expect(pickView(data(), { scope: "venue" }).venue?.id).toBe("v2");
  });
});

describe("places in the race", () => {
  it("nobody holds a place before their first sale", () => {
    const start = [{ share: 0 }, { share: 0 }];
    expect(start.map((r) => placeOf(r.share, start))).toEqual([null, null]);
    expect(placeOf(-0.2, [{ share: -0.2 }])).toBeNull();
  });
  it("counts from the front, and level shares share a place", () => {
    const rows = [{ share: 0.6 }, { share: 0.3 }, { share: 0.3 }, { share: 0.1 }, { share: 0 }];
    expect(rows.map((r) => placeOf(r.share, rows))).toEqual([1, 2, 2, 4, null]);
  });
});
