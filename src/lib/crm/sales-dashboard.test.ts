import { describe, expect, it } from "vitest";
import { coldHref, dayGoal, daysLeftText, firstName, openHref, overdueHref, paceOf, plural, soldHref, untouchedHref, wonHref } from "./sales-dashboard";

describe("sales dashboard links", () => {
  it("opens the sold list for a period, for everyone or one person", () => {
    expect(soldHref("2026-12-01", "2026-12-28")).toBe("/leads?scope=all&soldFrom=2026-12-01&soldTo=2026-12-28");
    expect(soldHref("2026-12-01", "2026-12-28", "u1")).toBe("/leads?scope=all&soldFrom=2026-12-01&soldTo=2026-12-28&owner=u1");
  });

  it("opens the open, overdue, untouched and cold lists the leads page already understands", () => {
    expect(openHref()).toContain("status=NEW%2CNOT_CONNECTED%2CCONTACT_NOT_CONNECTED%2CCONTACTED%2CQUALIFIED%2CPROPOSAL_SENT%2CNEGOTIATION");
    expect(overdueHref("u2")).toBe("/leads?scope=all&due=overdue&owner=u2");
    expect(untouchedHref()).toBe("/leads?scope=all&due=untouched");
    expect(coldHref("u3")).toContain("sort=cold");
    expect(coldHref("u3")).toContain("owner=u3");
    expect(wonHref("2026-12-01", "2026-12-31", null)).toBe("/leads?scope=all&wonFrom=2026-12-01&wonTo=2026-12-31");
  });
});

describe("pace words", () => {
  it("is done, behind or on track", () => {
    expect(paceOf({ toGo: 0, behind: 0 })).toBe("done");
    expect(paceOf({ toGo: 5, behind: 2 })).toBe("behind");
    expect(paceOf({ toGo: 5, behind: 0 })).toBe("on-track");
  });

  it("words the days left and the plurals", () => {
    expect(daysLeftText(1)).toBe("Last day, today");
    expect(daysLeftText(4)).toBe("4 days left, with today");
    expect(plural(1, "booking")).toBe("1 booking");
    expect(plural(12, "booking")).toBe("12 bookings");
    expect(firstName("Nickson Walter Fernandes")).toBe("Nickson");
  });
});

describe("dayGoal", () => {
  it("shares what was left this morning over the days left, today included", () => {
    // ₹50 left now and ₹10 closed today: ₹60 was left this morning, over 3 days.
    expect(dayGoal({ unit: "value", toGo: 50, daysLeft: 3 }, { advances: 1, advanceValue: 10 })).toEqual({ unit: "value", done: 10, need: 20 });
  });

  it("counts bookings against a bookings target", () => {
    expect(dayGoal({ unit: "bookings", toGo: 4, daysLeft: 2 }, { advances: 0, advanceValue: 0 })).toEqual({ unit: "bookings", done: 0, need: 2 });
  });

  it("has no goal without a target, or when nothing was left this morning", () => {
    expect(dayGoal(null, { advances: 2, advanceValue: 900 })).toBeNull();
    expect(dayGoal({ unit: "value", toGo: 0, daysLeft: 5 }, { advances: 0, advanceValue: 0 })).toBeNull();
  });

  it("keeps the goal the day the target is finished", () => {
    expect(dayGoal({ unit: "value", toGo: 0, daysLeft: 1 }, { advances: 1, advanceValue: 30 })).toEqual({ unit: "value", done: 30, need: 30 });
  });
});
