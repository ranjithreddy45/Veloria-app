import { describe, expect, it } from "vitest";
import { COACH_SCENARIOS, coachFeedback } from "./sales-coach";

const ok = (reply: string) => Object.fromEntries(coachFeedback(reply).skills.map((s) => [s.key, s.ok]));

describe("the practice room's examples", () => {
  it("has six conversations of two turns", () => {
    expect(COACH_SCENARIOS).toHaveLength(6);
    expect(new Set(COACH_SCENARIOS.map((s) => s.key)).size).toBe(6);
  });
  for (const s of COACH_SCENARIOS) {
    s.turns.forEach((t, i) => {
      it(`${s.title}, turn ${i + 1}: the example shows all five skills`, () => {
        const f = coachFeedback(t.example);
        expect(f.skills.filter((x) => !x.ok).map((x) => x.key)).toEqual([]);
        expect(f.score).toBe(5);
      });
    });
  }
});

describe("the five checks", () => {
  it("does not review a reply that is too short", () => {
    expect(coachFeedback("Ok sure")).toMatchObject({ tooShort: true, score: 0 });
    expect(coachFeedback("")).toMatchObject({ tooShort: true });
  });
  it("marks a price cut as giving margin away", () => {
    expect(ok("Sure sir, I will give you a 10% discount and match their price, no problem for us.").margin).toBe(false);
    expect(ok("We will add the DJ for free and waive the lighting charge for your sangeet night.").margin).toBe(false);
  });
  it("does not punish saying no to a price cut", () => {
    expect(ok("I understand, but I can't offer a discount on this package, and I do not want to mislead you.").margin).toBe(true);
    expect(ok("I am sorry, we do not reduce the price, but I can change what the package includes.").margin).toBe(true);
  });
  it("marks a promise the salesperson cannot approve", () => {
    expect(ok("Do not worry madam, I guarantee the date is yours and I will hold the date for you.").promise).toBe(false);
    expect(ok("I can't guarantee the date until the advance is paid, so let me check the calendar first.").promise).toBe(true);
  });
  it("wants a question that finds something out", () => {
    expect(ok("Thank you for calling us again, we have a very nice hall and a very good menu.").discover).toBe(false);
    expect(ok("Thank you for calling us again. How many guests are you expecting for the reception?").discover).toBe(true);
  });
  it("wants a next step with a time, not one without", () => {
    expect(ok("I understand your concern and I will call you back with all the details very soon.").next).toBe(false);
    expect(ok("I understand your concern and I will call you tomorrow at 11 am with the details.").next).toBe(true);
  });
  it("wants the concern acknowledged", () => {
    expect(ok("Our price is final. What is your budget? I will call you tomorrow at 10 am.").acknowledge).toBe(false);
  });
});
