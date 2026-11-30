import { describe, it, expect, beforeEach } from "vitest";
import { isStartingPage, parentHref, recordVisit, hasInAppPrevious, resetVisits, SIDEBAR_HREFS } from "./back-target";

const SIDEBAR = new Set(["/dashboard", "/leads", "/leads/followups", "/people/payroll", "/bookings"]);

describe("where Back goes", () => {
  it("sidebar pages and single-segment pages are starting points (no arrow)", () => {
    expect(isStartingPage("/leads", SIDEBAR)).toBe(true);
    expect(isStartingPage("/leads/followups", SIDEBAR)).toBe(true);
    expect(isStartingPage("/leads?area=ZALL_NORTH", SIDEBAR)).toBe(true);
    expect(isStartingPage("/reports", SIDEBAR)).toBe(true);
    expect(isStartingPage("/leads/cmabc123", SIDEBAR)).toBe(false);
    expect(isStartingPage("/leads/cmabc123/edit", SIDEBAR)).toBe(false);
  });

  it("goes up to the nearest sidebar page", () => {
    expect(parentHref("/leads/cmabc123", SIDEBAR)).toBe("/leads");
    expect(parentHref("/leads/cmabc123/edit", SIDEBAR)).toBe("/leads");
    expect(parentHref("/people/payroll/runs/7", SIDEBAR)).toBe("/people/payroll");
    expect(parentHref("/quotations/q1", SIDEBAR)).toBe("/quotations");
    expect(parentHref("/x", SIDEBAR)).toBe("/dashboard");
  });

  it("the real sidebar includes the main CRM pages", () => {
    expect(SIDEBAR_HREFS.has("/leads")).toBe(true);
    expect(SIDEBAR_HREFS.has("/dashboard")).toBe(true);
    expect(isStartingPage("/leads")).toBe(true);
    expect(parentHref("/leads/abc")).toBe("/leads");
  });
});

describe("in-app history", () => {
  beforeEach(() => resetVisits());

  it("arriving from outside has no in-app page to go back to", () => {
    recordVisit("/leads/abc");
    expect(hasInAppPrevious()).toBe(false);
  });

  it("list → lead can go back; going back pops the step", () => {
    recordVisit("/leads");
    recordVisit("/leads/abc");
    expect(hasInAppPrevious()).toBe(true);
    recordVisit("/leads"); // the back navigation lands here
    expect(hasInAppPrevious()).toBe(false);
  });

  it("a re-render of the same page adds nothing", () => {
    recordVisit("/leads");
    recordVisit("/leads");
    expect(hasInAppPrevious()).toBe(false);
  });
});
