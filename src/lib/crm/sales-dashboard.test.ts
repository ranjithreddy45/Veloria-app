import { describe, expect, it } from "vitest";
import { coldHref, daysLeftText, firstName, openHref, overdueHref, paceOf, plural, soldHref, untouchedHref, wonHref } from "./sales-dashboard";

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
