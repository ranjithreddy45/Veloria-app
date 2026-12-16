import { describe, expect, it } from "vitest";
import { filterNavigationByPermissions, sidebarNavigation, type NavItem } from "@/config/navigation";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import {
  NEVER_FOLD_TOP_LEVEL,
  RARELY_USED_HREFS,
  foldRarelyUsed,
  isInMoreTools,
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
      const nav = filterNavigationByPermissions(sidebarNavigation, ROLE_PERMISSIONS[role], role);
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
    const { main, more } = foldRarelyUsed(sidebarNavigation, new Set());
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
