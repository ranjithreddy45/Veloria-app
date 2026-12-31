import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation, type HrOpsMenu, type NavItem } from "@/config/navigation";
import { routePermission } from "@/lib/permissions";

// ============================================================
// The "Fix list" menu entry is dropped when the server sets hideFixList
// (FIX_LIST_MODE not "on", viewer not admin / management), and /fix-list is a
// signed-in staff route with no extra permission, so a signed-out visitor from
// an email link is sent to sign in and brought back.
// ============================================================

const hrefs = (items: NavItem[]): string[] => items.flatMap((i) => [i.href, ...(i.children ? hrefs(i.children) : [])]);
const menu = (m: Partial<HrOpsMenu>): HrOpsMenu => ({ simpleHome: false, isAdmin: false, roles: [], ...m });

describe("Fix list menu entry", () => {
  it("is in the menu for everyone when not hidden (no permission needed)", () => {
    expect(hrefs(filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, menu({})), []))).toContain("/fix-list");
    expect(applyHrOpsMenu(sidebarNavigation, menu({ hideFixList: false }))).toBe(sidebarNavigation);
  });

  it("is dropped when hideFixList is set, with or without the HR short menu", () => {
    for (const simpleHome of [false, true]) {
      const nav = applyHrOpsMenu(sidebarNavigation, menu({ simpleHome, hideFixList: true }));
      expect(hrefs(nav)).not.toContain("/fix-list");
      expect(hrefs(nav)).toContain("/my-work");
    }
  });
});

describe("/fix-list and sign-in", () => {
  it("is a middleware staff route, so signed-out visitors get a callbackUrl back to it", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../middleware.ts"), "utf8");
    const routes = src.slice(src.indexOf("const INTERNAL_ROUTES"), src.indexOf("];", src.indexOf("const INTERNAL_ROUTES")));
    expect(routes).toMatch(/"\/fix-list"/);
  });

  it("needs no extra permission beyond being staff", () => {
    expect(routePermission("/fix-list")).toBeNull();
  });
});
