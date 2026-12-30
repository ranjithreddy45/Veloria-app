import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation, type NavItem } from "@/config/navigation";
import { AREA_OF_TOP, MENU_AREAS, RAIL_AREAS, blocksOf, buildMenuAreas, linksOf, pagesOf, placeOf, railAreas, searchPages } from "@/config/menu-areas";
import { HIDDEN_MENU_HREFS } from "@/config/nav-more-tools";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { SPRINT_TABS } from "@/lib/crm/sprint-extras";

const STAFF_ROLES = Object.keys(ROLE_PERMISSIONS).filter((r) => !["CLIENT", "VENDOR", "VENUE_OWNER"].includes(r));

/** The menu a role gets today, as AppSidebar builds it. */
function menuFor(role: string, sprint = true): NavItem[] {
  const permissions = [...(ROLE_PERMISSIONS as Record<string, readonly string[]>)[role]!];
  return filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, roles: [], isAdmin: false, salesSprint: sprint } as never), permissions, role);
}

/** Every page the old menu offers: a top-level page, a group's pages, and the pages under those, less the hidden ones. */
function oldPages(items: NavItem[]): string[] {
  const out = new Set<string>();
  for (const top of items) for (const l of linksOf(top)) out.add(l.item.href);
  return [...out].filter((href) => !HIDDEN_MENU_HREFS.has(href)).sort();
}

describe("split menu areas", () => {
  it("places every top-level entry of today's menu on purpose", () => {
    const unplaced = sidebarNavigation.filter((t) => t.href !== "/sales/sprint" && !(t.href in AREA_OF_TOP)).map((t) => t.title);
    expect(unplaced).toEqual([]);
  });

  it("offers each role exactly the pages the old menu offers, plus the Sales team pages when the sprint is on", () => {
    const sprintExtra = SPRINT_TABS.map((t) => t.href).filter((h) => h !== "/sales/sprint");
    for (const role of STAFF_ROLES) {
      const old = menuFor(role);
      // Today's menu lists a few pages in two groups under two names (Bookings, the handbook); those stay as they are.
      const pages = [...new Set(buildMenuAreas(old).flatMap(pagesOf).map((p) => p.href))];
      const hasSprint = oldPages(old).includes("/sales/sprint");
      expect(pages.sort(), role).toEqual([...oldPages(old), ...(hasSprint ? sprintExtra : [])].sort());
      // The sprint is the one page the old menu repeats for the same reason twice; here it is listed once.
      expect(buildMenuAreas(old).flatMap(pagesOf).filter((p) => p.href === "/sales/sprint").length, role).toBe(hasSprint ? 1 : 0);
    }
  });

  it("has no Sales team area while the sprint switch is off", () => {
    for (const role of STAFF_ROLES) {
      const areas = buildMenuAreas(menuFor(role, false));
      expect(areas.some((a) => a.key === "team"), role).toBe(false);
      expect(areas.flatMap(pagesOf).some((p) => p.href.startsWith("/sales/sprint")), role).toBe(false);
    }
  });

  it("gives the sprint its own area and takes it out of the others", () => {
    const areas = buildMenuAreas(menuFor("SALES_EXEC"));
    expect(areas.find((a) => a.key === "team")?.items.map((i) => i.title)).toEqual(SPRINT_TABS.map((t) => t.title));
    expect(areas.filter((a) => a.key !== "team").flatMap(pagesOf).some((p) => p.href === "/sales/sprint")).toBe(false);
    // Someone who cannot open leads has the sprint too, and still only once.
    const ops = buildMenuAreas(menuFor("OPERATIONS"));
    expect(ops.find((a) => a.key === "team")?.items).toHaveLength(SPRINT_TABS.length);
    expect(ops.find((a) => a.key === "home")?.items.some((i) => i.href === "/sales/sprint")).toBe(false);
  });

  it("keeps the areas in one fixed order and leaves empty ones out", () => {
    const order = MENU_AREAS.map((a) => a.key);
    for (const role of STAFF_ROLES) {
      const keys = buildMenuAreas(menuFor(role)).map((a) => a.key);
      expect(keys, role).toEqual(order.filter((k) => keys.includes(k)));
      for (const a of buildMenuAreas(menuFor(role))) expect(pagesOf(a).length, `${role} ${a.key}`).toBeGreaterThan(0);
    }
  });

  it("highlights one page: the longest address that matches", () => {
    const areas = buildMenuAreas(menuFor("SUPER_ADMIN"));
    expect(placeOf(areas, "/sales/sprint/coach")).toEqual({ area: "team", href: "/sales/sprint/coach" });
    expect(placeOf(areas, "/sales/sprint")).toEqual({ area: "team", href: "/sales/sprint" });
    expect(placeOf(areas, "/leads/abc123")).toEqual({ area: "sales", href: "/leads" });
    expect(placeOf(areas, "/dashboard")).toEqual({ area: "home", href: "/dashboard" });
    expect(placeOf(areas, "/not-in-the-menu")).toBeNull();
  });

  it("puts each person's own work first on the strip and always shows the area they are in", () => {
    const strip = (role: string, current: Parameters<typeof railAreas>[2] = null) => railAreas(buildMenuAreas(menuFor(role)), role, current).map((a) => a.key);
    // The owner's design.
    expect(strip("SUPER_ADMIN").slice(0, 4)).toEqual(["sales", "bookings", "finance", "team"]);
    expect(strip("SALES_EXEC")[0]).toBe("sales");
    expect(strip("FINANCE")[0]).toBe("finance");
    expect(strip("OPERATIONS")[0]).toBe("ops");
    for (const role of STAFF_ROLES) {
      expect(strip(role).length, role).toBeLessThanOrEqual(RAIL_AREAS);
      expect(strip(role), role).not.toContain("home");
    }
    // Settings is past the cut for the owner, until they are in it.
    expect(strip("SUPER_ADMIN")).not.toContain("settings");
    const inSettings = strip("SUPER_ADMIN", "settings");
    expect(inSettings).toHaveLength(RAIL_AREAS);
    expect(inSettings[inSettings.length - 1]).toBe("settings");
  });

  it("lists an area's loose pages, then its groups, then the folded pages", () => {
    const home = buildMenuAreas(menuFor("SUPER_ADMIN")).find((a) => a.key === "home")!;
    expect(blocksOf(home)[0]).toMatchObject({ title: null });
    expect(blocksOf(home)[0]!.links.map((l) => l.item.href)).toContain("/dashboard");
    for (const area of buildMenuAreas(menuFor("SUPER_ADMIN"))) {
      expect(blocksOf(area).flatMap((b) => b.links.map((l) => l.item.href)).sort(), area.key).toEqual(pagesOf(area).map((p) => p.href).sort());
    }
  });

  it("searches by page, group and area name, and never finds a page the role cannot open", () => {
    const owner = buildMenuAreas(menuFor("SUPER_ADMIN"));
    expect(searchPages(owner, "quotations").some((r) => r.item.href === "/quotations")).toBe(true);
    expect(searchPages(owner, "  ")).toEqual([]);
    expect(searchPages(owner, "sales coach").map((r) => r.item.href)).toContain("/sales/sprint/coach");
    const ops = buildMenuAreas(menuFor("OPERATIONS"));
    expect(searchPages(ops, "leads").some((r) => r.item.href === "/leads")).toBe(false);
  });
});
