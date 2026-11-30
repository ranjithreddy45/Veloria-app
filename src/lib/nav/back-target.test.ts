import { describe, it, expect, beforeEach } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  isStartingPage, parentHref, recordVisit, notePopState, stepsBack, hasInAppPrevious, resetVisits, SIDEBAR_HREFS, pageExists,
} from "./back-target";
import { APP_ROUTES } from "./app-routes";
// @ts-expect-error plain .mjs script, no types
import { collectRoutes } from "../../../scripts/gen-app-routes.mjs";

const SIDEBAR = new Set(["/dashboard", "/leads", "/leads/followups", "/people/payroll", "/bookings", "/pricing"]);
const ID = "cmsh1pgsr0002ks04hhk7olvy";

describe("where Back goes when you arrived from outside", () => {
  it("sidebar pages and single-segment pages are starting points (no arrow)", () => {
    expect(isStartingPage("/leads", SIDEBAR)).toBe(true);
    expect(isStartingPage("/leads/followups", SIDEBAR)).toBe(true);
    expect(isStartingPage("/leads?area=ZALL_NORTH", SIDEBAR)).toBe(true);
    expect(isStartingPage("/reports", SIDEBAR)).toBe(true);
    expect(isStartingPage(`/leads/${ID}`, SIDEBAR)).toBe(false);
  });

  it("goes up to the nearest page that exists", () => {
    const pages = new Set(["/leads", "/leads/[id]", "/bookings", "/bookings/[id]", "/pricing", "/pricing/rate-plans", "/people/payroll"]);
    const exists = (p: string) =>
      [...pages].some((r) => new RegExp("^" + r.replace(/\[[^\]]+\]/g, "[^/]+") + "$").test(p));
    expect(parentHref(`/leads/${ID}`, exists)).toBe("/leads");
    expect(parentHref(`/leads/${ID}/edit`, exists)).toBe(`/leads/${ID}`);
    expect(parentHref(`/bookings/${ID}/day-of`, exists)).toBe(`/bookings/${ID}`);
    expect(parentHref("/pricing/rate-plans/new", exists)).toBe("/pricing/rate-plans");
    expect(parentHref(`/pricing/${ID}/edit`, exists)).toBe("/pricing");
    expect(parentHref("/people/payroll/runs/7", exists)).toBe("/people/payroll");
    expect(parentHref("/x/y", exists)).toBe("/dashboard");
  });

  it("the generated route list matches the app (run: node scripts/gen-app-routes.mjs)", () => {
    expect([...APP_ROUTES]).toEqual(collectRoutes(join(__dirname, "..", "..", "app", "(dashboard)")));
    expect(pageExists("/leads")).toBe(true);
    expect(pageExists(`/leads/${ID}`)).toBe(true);
  });

  // Every page in the team app: Back from outside must land on a page that exists.
  it("never sends anyone to a page that doesn't exist", () => {
    const appDir = join(__dirname, "..", "..", "app", "(dashboard)");
    const routes: string[] = [];
    const walk = (dir: string, parts: string[]) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name.startsWith("_") || name.startsWith("@")) continue;
          walk(p, name.startsWith("(") ? parts : [...parts, name]);
        } else if (name === "page.tsx") routes.push("/" + parts.join("/"));
      }
    };
    walk(appDir, []);
    const patterns = routes.map((r) => new RegExp("^" + r.replace(/\[\[?\.\.\.[^\]]+\]?\]/g, ".+").replace(/\[[^\]]+\]/g, "[^/]+") + "$"));
    const exists = (p: string) => patterns.some((re) => re.test(p));
    const missing: string[] = [];
    for (const r of routes) {
      const concrete = r.replace(/\[[^\]]+\]/g, ID);
      if (isStartingPage(concrete)) continue;
      const parent = parentHref(concrete);
      if (!exists(parent)) missing.push(`${r} → ${parent}`);
    }
    expect(missing).toEqual([]);
  });

  it("the real sidebar includes the main CRM pages", () => {
    expect(SIDEBAR_HREFS.has("/leads")).toBe(true);
    expect(isStartingPage("/leads")).toBe(true);
  });
});

describe("in-app history", () => {
  beforeEach(() => resetVisits());
  const pop = (path: string) => {
    notePopState(path);
    recordVisit(path);
  };

  it("arriving from outside has nothing in-app to go back to", () => {
    recordVisit(`/leads/${ID}`);
    expect(hasInAppPrevious()).toBe(false);
  });

  it("list → lead → Back → the list", () => {
    recordVisit("/leads");
    recordVisit(`/leads/${ID}`);
    expect(stepsBack()).toBe(1);
    pop("/leads");
    expect(hasInAppPrevious()).toBe(false);
  });

  it("after Edit → Save, Back skips the form and goes to the list", () => {
    recordVisit("/bookings");
    recordVisit(`/bookings/${ID}`);
    recordVisit(`/bookings/${ID}/edit`);
    recordVisit(`/bookings/${ID}`); // Save pushes the record again
    expect(stepsBack()).toBe(3);
    pop("/bookings"); // history.go(-3)
    expect(hasInAppPrevious()).toBe(false);
  });

  it("after New → Save, Back skips the blank form", () => {
    recordVisit("/bookings");
    recordVisit("/bookings/new");
    recordVisit(`/bookings/${ID}`);
    expect(stepsBack()).toBe(2);
  });

  it("from a WhatsApp link: Back, filter, reopen, Back keeps the filtered list", () => {
    recordVisit(`/leads/${ID}`); // fresh load
    recordVisit("/leads"); // Back → parent (push)
    recordVisit(`/leads/${ID}`); // open the lead again (filters are query-only)
    expect(stepsBack()).toBe(1); // router.back() → the filtered list
  });

  it("a popstate on the same page (a filter step) changes nothing", () => {
    recordVisit("/leads");
    recordVisit(`/leads/${ID}`);
    notePopState(`/leads/${ID}`);
    recordVisit("/leads/other1234567890abcd"); // a normal push after it
    expect(stepsBack()).toBe(1);
  });
});
