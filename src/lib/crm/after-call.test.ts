import { describe, expect, it } from "vitest";
import { nextStepChoices, nextStepError, statusAfterCall, whatsAppLink } from "./after-call";
import { istAt } from "./follow-up-time";

describe("status after a call", () => {
  it.each([
    ["NEW", "CONNECTED", "CONTACTED"],
    ["NEW", "NO_ANSWER", "NOT_CONNECTED"],
    ["NEW", "BUSY", "NOT_CONNECTED"],
    ["NOT_CONNECTED", "FOLLOW_UP", "CONTACTED"],
    ["CONTACT_NOT_CONNECTED", "CONNECTED", "CONTACTED"],
    ["NOT_CONNECTED", "NO_ANSWER", null],
    ["CONTACTED", "NO_ANSWER", null],
    ["QUALIFIED", "CONNECTED", null],
    ["NEGOTIATION", "BUSY", null],
  ])("%s + %s gives %s", (status, outcome, next) => expect(statusAfterCall(status, outcome)).toBe(next));
});

describe("next step", () => {
  it("offers later today, and only inside calling hours", () => {
    expect(nextStepChoices(istAt("2026-12-18", 11, 10)).map((c) => c.label)).toEqual([
      "Today, 1:30 PM", "Tomorrow, 11:00 AM", "In 2 days, 11:00 AM", "In a week, 11:00 AM",
    ]);
    expect(nextStepChoices(istAt("2026-12-18", 19, 0))[0].label).toBe("Tomorrow, 11:00 AM");
    expect(nextStepChoices(istAt("2026-12-18", 23, 30))[0].at).toEqual(istAt("2026-12-19", 11));
    expect(nextStepChoices(istAt("2026-12-18", 2, 0))[0].label).toBe("Tomorrow, 11:00 AM");
  });
  it("every choice passes its own check", () => {
    const now = istAt("2026-12-18", 15, 47);
    for (const c of nextStepChoices(now)) expect(nextStepError(c.at, now)).toBeNull();
  });
  it("refuses the past, nonsense and far-off dates", () => {
    const now = istAt("2026-12-18", 15);
    expect(nextStepError(istAt("2026-12-17", 15), now)).toMatch(/passed/);
    expect(nextStepError(new Date("x"), now)).toMatch(/Pick when/);
    expect(nextStepError(istAt("2036-12-18", 15), now)).toMatch(/too far/);
  });
});

describe("WhatsApp link", () => {
  it.each([
    ["9876543210", "https://wa.me/919876543210"],
    ["+91 98765 43210", "https://wa.me/919876543210"],
    ["+971501234567", "https://wa.me/971501234567"],
    ["+914428150000", null],
    ["04428150000", null],
    ["", null],
    [null, null],
  ])("%s gives %s", (phone, link) => expect(whatsAppLink(phone)).toBe(link));
});
