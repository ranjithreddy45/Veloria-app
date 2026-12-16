import { describe, expect, it } from "vitest";
import {
  effectiveDue,
  formatFollowUp,
  isDateOnlyFollowUp,
  istAt,
  istClock,
  istDateKeyOf,
  nextBusinessDayIst,
  parseSlot,
  FOLLOW_UP_TIME_SLOTS,
} from "./follow-up-time";

describe("follow-up times in India time", () => {
  it("istAt builds the instant for an India wall clock", () => {
    // 5 PM IST on 15 Dec = 11:30 UTC.
    expect(istAt("2026-12-15", 17, 0).toISOString()).toBe("2026-12-15T11:30:00.000Z");
    expect(istAt("2026-12-15", 0, 0).toISOString()).toBe("2026-12-14T18:30:00.000Z");
  });

  it("reads the India date and clock of an instant", () => {
    const t = new Date("2026-12-15T20:00:00.000Z"); // 1:30 AM IST on the 16th
    expect(istDateKeyOf(t)).toBe("2026-12-16");
    expect(istClock(t)).toEqual({ hour: 1, minute: 30 });
  });

  it("next working day is 9 am India time, skipping the India weekend", () => {
    // Mon 14 Dec, 3 PM IST -> Tue 15 Dec 9 am IST (03:30 UTC), not 09:00 UTC.
    expect(nextBusinessDayIst(new Date("2026-12-14T09:30:00Z")).toISOString()).toBe("2026-12-15T03:30:00.000Z");
    // Fri 18 Dec 7 PM IST -> Mon 21 Dec.
    expect(nextBusinessDayIst(new Date("2026-12-18T13:30:00Z")).toISOString()).toBe("2026-12-21T03:30:00.000Z");
    // Fri 18 Dec 11:45 PM IST is Friday in India even though UTC says Friday too;
    // Sat 19 Dec 1 AM IST (Fri 19:30 UTC) is Saturday in India -> Monday.
    expect(nextBusinessDayIst(new Date("2026-12-18T19:30:00Z")).toISOString()).toBe("2026-12-21T03:30:00.000Z");
  });

  it("a midnight-IST follow-up from the old date-only picker is due at 6 PM that day", () => {
    const dateOnly = istAt("2026-12-15", 0, 0);
    expect(isDateOnlyFollowUp(dateOnly)).toBe(true);
    expect(effectiveDue(dateOnly).toISOString()).toBe(istAt("2026-12-15", 18, 0).toISOString());
    expect(formatFollowUp(dateOnly)).toBe("15 Dec 2026");
  });

  it("an exact follow-up is due at its own time and shows the time", () => {
    const at = istAt("2026-12-15", 17, 0);
    expect(isDateOnlyFollowUp(at)).toBe(false);
    expect(effectiveDue(at)).toBe(at);
    expect(formatFollowUp(at)).toMatch(/^15 Dec 2026, 5:00 PM$/);
    // A rep's own 2:30 PM (from 22 Dec, when no old automatic value can exist) shows its time.
    expect(formatFollowUp(new Date("2026-12-22T09:00:00Z"))).toMatch(/2:30 PM$/);
  });

  it("time slots run 8 AM to 9:30 PM in half hours", () => {
    expect(FOLLOW_UP_TIME_SLOTS[0]).toEqual({ value: "08:00", label: "8:00 AM" });
    expect(FOLLOW_UP_TIME_SLOTS.find((s) => s.value === "12:30")?.label).toBe("12:30 PM");
    expect(FOLLOW_UP_TIME_SLOTS.at(-1)).toEqual({ value: "21:30", label: "9:30 PM" });
    expect(parseSlot("17:00")).toEqual({ hour: 17, minute: 0 });
    expect(parseSlot("bad")).toBeNull();
  });
});

import { isLegacyAutoFollowUp, isUntimedFollowUp } from "./follow-up-time";

describe("old automatic follow-ups (09:00 UTC = 2:30 PM IST)", () => {
  it("before 22 Dec are treated as 'no time chosen': due 6 PM, shown as a date", () => {
    const legacy = new Date("2026-12-17T09:00:00.000Z");
    expect(isLegacyAutoFollowUp(legacy)).toBe(true);
    expect(isUntimedFollowUp(legacy)).toBe(true);
    expect(effectiveDue(legacy).toISOString()).toBe(istAt("2026-12-17", 18).toISOString());
    expect(formatFollowUp(legacy)).toBe("17 Dec 2026");
  });
  it("from 22 Dec a 2:30 PM follow-up is a real choice", () => {
    const chosen = new Date("2026-12-22T09:00:00.000Z");
    expect(isLegacyAutoFollowUp(chosen)).toBe(false);
    expect(effectiveDue(chosen)).toBe(chosen);
  });
});
