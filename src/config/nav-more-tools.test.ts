import { describe, expect, it } from "vitest";
import { filterNavigationByPermissions, sidebarNavigation, type NavItem } from "@/config/navigation";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { buildMenuAreas, linksOf, pagesOf, placeOf, searchPages } from "@/config/menu-areas";
import { flattenPinnable, resolvePins } from "@/lib/workspace/pins";
import {
  HIDDEN_MENU_HREFS,
  HIDE_NOTHING,
  NEVER_FOLD_TOP_LEVEL,
  RARELY_USED_HREFS,
  foldRarelyUsed,
  isInMoreTools,
  withoutHidden,
} from "@/config/nav-more-tools";

/** The rows the sidebar draws: top-level links and direct children of groups. */
const rows = (items: NavItem[]): string[] =>
  items.flatMap((i) => (i.children?.length ? i.children.map((c) => c.href) : [i.href]));

const allHrefs = (items: NavItem[]): string[] =>
  items.flatMap((i) => [i.href, ...(i.children ? allHrefs(i.children) : [])]);

describe("More tools fold", () => {
  it("lists only pages that are in the menu (no typos or stale entries)", () => {
    const menuRows = new Set(rows(sidebarNavigation));
    for (const href of RARELY_USED_HREFS) expect(menuRows.has(href), href).toBe(true);
  });

  it("never-fold groups exist at the top level", () => {
    const tops = new Set(sidebarNavigation.map((t) => t.href));
    for (const href of NEVER_FOLD_TOP_LEVEL) expect(tops.has(href), href).toBe(true);
  });

  for (const role of Object.keys(ROLE_PERMISSIONS)) {
    it(`${role}: every row stays reachable exactly once, nothing is added`, () => {
      // Hidden pages are in neither list; the "hidden from the menu" tests below cover them.
      const nav = withoutHidden(filterNavigationByPermissions(sidebarNavigation, ROLE_PERMISSIONS[role], role));
      const { main, more } = foldRarelyUsed(nav);
      const before = rows(nav).sort();
      const after = [...rows(main), ...more.flatMap((s) => s.items.map((i) => i.href))].sort();
      expect(after).toEqual(before);
      // No empty groups left behind in the main menu.
      for (const top of main) if (top.children) expect(top.children.length).toBeGreaterThan(0);
      // Never-fold groups are passed through untouched (same object).
      for (const top of nav) if (NEVER_FOLD_TOP_LEVEL.has(top.href)) expect(main).toContain(top);
      // A folded row keeps its own children (e.g. Referrals' sub-pages).
      for (const s of more) for (const i of s.items) {
        const original = nav
          .flatMap((t) => (t.children?.length ? t.children : [t]))
          .find((x) => x.href === i.href);
        expect(i).toBe(original);
      }
    });
  }

  it("a page kept in the main menu never lights up More tools", () => {
    const { main, more } = foldRarelyUsed(sidebarNavigation);
    for (const href of allHrefs(main)) {
      if (RARELY_USED_HREFS.has(href)) continue; // group headers that share a folded child's href
      expect(isInMoreTools(more, href), href).toBe(false);
    }
  });

  it("is a no-op with an empty list (the undo switch)", () => {
    const { main, more } = foldRarelyUsed(sidebarNavigation, new Set(), undefined, HIDE_NOTHING);
    expect(main).toEqual(sidebarNavigation);
    expect(more).toEqual([]);
  });

  it("a fully folded group leaves the main menu", () => {
    const nav: NavItem[] = [
      { title: "A", href: "/a", icon: "X", permissions: [], children: [
        { title: "A1", href: "/a", icon: "X", permissions: [] },
        { title: "A2", href: "/a/2", icon: "X", permissions: [] },
      ] },
      { title: "B", href: "/b", icon: "X", permissions: [] },
    ];
    const { main, more } = foldRarelyUsed(nav, new Set(["/a", "/a/2"]), new Set());
    expect(main.map((m) => m.title)).toEqual(["B"]);
    expect(more).toEqual([{ section: "A", items: nav[0].children }]);
  });
});

describe("pages hidden from the menu", () => {
  const menuFor = (role: string) => filterNavigationByPermissions(sidebarNavigation, ROLE_PERMISSIONS[role], role);
  const owner = menuFor("SUPER_ADMIN");
  /** Every page of a menu, the pages under a page included; group headings are not pages. */
  const pages = (items: NavItem[]) => new Set(items.flatMap(linksOf).map((l) => l.item.href));
  /** Everything the old menu offers: the main list and "More tools". */
  const oldMenu = (nav: NavItem[], hidden?: ReadonlySet<string>) => {
    const { main, more } = foldRarelyUsed(nav, undefined, undefined, hidden);
    return pages([...main, ...more.flatMap((s) => s.items)]);
  };
  const splitMenu = (nav: NavItem[], hidden?: ReadonlySet<string>) => new Set(buildMenuAreas(nav, hidden).flatMap(pagesOf).map((p) => p.href));
  const minusHidden = (all: Set<string>) => [...all].filter((h) => !HIDDEN_MENU_HREFS.has(h)).sort();

  it("lists only pages of the navigation, all of which the owner could see before", () => {
    const all = pages(sidebarNavigation);
    const before = pages(owner);
    for (const href of HIDDEN_MENU_HREFS) {
      expect(all.has(href), href).toBe(true);
      expect(before.has(href), href).toBe(true);
    }
  });

  it("are in neither menu for SUPER_ADMIN", () => {
    for (const href of HIDDEN_MENU_HREFS) {
      expect(oldMenu(owner).has(href), `old menu ${href}`).toBe(false);
      expect(splitMenu(owner).has(href), `split menu ${href}`).toBe(false);
    }
  });

  for (const role of Object.keys(ROLE_PERMISSIONS)) {
    it(`${role}: nothing else disappears, and no heading is left empty`, () => {
      const nav = menuFor(role);
      expect([...oldMenu(nav)].sort()).toEqual(minusHidden(oldMenu(nav, HIDE_NOTHING)));
      expect([...splitMenu(nav)].sort()).toEqual(minusHidden(splitMenu(nav, HIDE_NOTHING)));
      const { main, more } = foldRarelyUsed(nav);
      const areas = buildMenuAreas(nav);
      for (const entry of [...main, ...more.flatMap((s) => s.items), ...areas.flatMap((a) => [...a.items, ...a.more])]) {
        if (entry.children) expect(entry.children.length, entry.title).toBeGreaterThan(0);
      }
      for (const s of more) expect(s.items.length, s.section).toBeGreaterThan(0);
    });
  }

  it("a group with no page left goes; a group whose own address is hidden keeps its other pages", () => {
    const { main, more } = foldRarelyUsed(owner);
    const headings = [...main.map((m) => m.title), ...more.map((s) => s.section)];
    expect(headings).not.toContain("Supply Chain");
    expect(headings).not.toContain("Performance");
    expect(main.find((m) => m.title === "Engagement")?.children?.map((c) => c.href)).toEqual(["/crm/inbox", "/crm/calls"]);
    // Performance stays as a page, with what is left under it. Recruitment, HR
    // Admin and Marketing keep their other pages though their own address is hidden.
    const split = splitMenu(owner);
    for (const href of ["/performance", "/performance/kra", "/performance/velos", "/performance/leaderboard", "/recruitment/jobs", "/people/reports", "/accounts"]) {
      expect(split.has(href), href).toBe(true);
    }
  });

  it("pages where something may be waiting stay in the menu", () => {
    const split = splitMenu(owner);
    for (const href of ["/reviews", "/feedback", "/recruitment/applications", "/people/helpdesk", "/people/requests", "/support"]) {
      expect(HIDDEN_MENU_HREFS.has(href), href).toBe(false);
      expect(split.has(href), href).toBe(true);
    }
  });

  it("five pages that were listed twice have one row each, and everyone who could see them still can", () => {
    // [address, who could open the copy that was removed]
    const once: [string, string][] = [
      ["/bookings", "bookings:read"],
      ["/people/handbook", "dashboard:read"],
      ["/settings/notifications", "dashboard:read"],
      ["/settings/rep-availability", "leads:read"],
      ["/hr-ops/recruitment", "hr:read"],
    ];
    const count = (nav: NavItem[], href: string) => rows(nav).filter((h) => h === href).length;
    for (const [href, permission] of once) {
      expect(count(sidebarNavigation, href), href).toBe(1);
      for (const role of Object.keys(ROLE_PERMISSIONS)) {
        if (ROLE_PERMISSIONS[role].includes(permission)) expect(count(menuFor(role), href), `${role} ${href}`).toBe(1);
      }
    }
  });

  it("a hidden page someone pinned still resolves as a pin", () => {
    for (const href of HIDDEN_MENU_HREFS) {
      expect(resolvePins([href], flattenPinnable(owner)).map((i) => i.href)).toEqual([href]);
    }
  });

  it("the split menu's search still finds them, and knows their area", () => {
    const all = buildMenuAreas(owner, HIDE_NOTHING);
    expect(searchPages(all, "procurement").map((r) => r.item.href)).toContain("/procurement");
    expect(placeOf(all, "/surveys")).toEqual({ area: "insights", href: "/surveys" });
  });

  it("an empty list hides nothing (the undo switch)", () => {
    expect(withoutHidden(sidebarNavigation, HIDE_NOTHING)).toBe(sidebarNavigation);
  });

  it("pages under a hidden page take its place", () => {
    const page = (href: string, children?: NavItem[]): NavItem => ({ title: href, href, icon: "X", permissions: [], children });
    const nav = [page("/g", [page("/a", [page("/a/1"), page("/a/2")]), page("/b", [page("/b/1")])])];
    const [group] = withoutHidden(nav, new Set(["/a", "/a/2", "/b/1"]));
    expect(group!.children!.map((c) => [c.href, c.children])).toEqual([["/a/1", undefined], ["/b", undefined]]);
  });
});
