import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation, type NavItem } from "@/config/navigation";
import { buildMenuAreas, pagesOf } from "@/config/menu-areas";
import { HIDDEN_MENU_HREFS, HIDE_NOTHING } from "@/config/nav-more-tools";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { flattenPinnable, resolvePins } from "@/lib/workspace/pins";
import { MIN_WORK_ROWS, activeRowKey, approvalsHref, appCount, appGroups, buildShellMenu, openPages, pageName, pageNames, rowsOf, topPagesOf, type ApprovalsInfo, type ShellMenu } from "./menu-model";

const STAFF_ROLES = Object.keys(ROLE_PERMISSIONS).filter((r) => !["CLIENT", "VENDOR", "VENUE_OWNER"].includes(r));

/** The menu a role gets today, as AppSidebar and SplitMenu build it. */
function menuFor(role: string, hrOps: Record<string, unknown> = {}): NavItem[] {
  const permissions = [...(ROLE_PERMISSIONS as Record<string, readonly string[]>)[role]!];
  return filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, roles: [], isAdmin: false, salesSprint: true, ...hrOps } as never), permissions, role);
}

function shellFor(role: string, opts: { pins?: string[]; approvals?: ApprovalsInfo | null; hrOps?: Record<string, unknown> } = {}) {
  const filtered = menuFor(role, opts.hrOps);
  const areas = buildMenuAreas(filtered);
  const allAreas = buildMenuAreas(filtered, HIDE_NOTHING);
  const pinned = resolvePins(opts.pins ?? [], flattenPinnable(filtered));
  const menu = buildShellMenu({ filtered, areas, allAreas, role, pinned, approvals: opts.approvals });
  return { filtered, areas, allAreas, menu };
}

const titles = (menu: ShellMenu, key: string) => menu.sections.find((s) => s.key === key)?.rows.map((r) => r.title) ?? [];

describe("design shell: the sidebar", () => {
  it("draws the owner's rows for someone who may open them all", () => {
    const { menu } = shellFor("SUPER_ADMIN");
    expect(menu.sections.map((s) => s.label)).toEqual(["Workspace", "Sales & bookings", "Manage"]);
    expect(titles(menu, "workspace")).toEqual(["Dashboard", "My work", "Fix list", "Approvals"]);
    expect(titles(menu, "sales")).toEqual(["Leads", "Pipeline", "All bookings", "Booking calendar", "Slot availability"]);
    expect(titles(menu, "manage")).toEqual(["Event operations", "Finance", "People", "Reports"]);
    expect(menu.base.map((r) => r.title)).toEqual(["Playbook", "Settings"]);
    expect(rowsOf(menu).map((r) => r.href)).toEqual([
      "/dashboard", "/my-work", "/fix-list", "/approvals",
      "/leads", "/pipeline", "/bookings", "/bookings/calendar", "/availability",
      "/beo", "/finance/today", "/people", "/reports",
      "/playbook", "/settings/venues",
    ]);
  });

  it("never offers a page the person's own menu does not hold", () => {
    for (const role of STAFF_ROLES) {
      for (const hrOps of [{}, { simpleHome: true }, { financeOps: false, salesSprint: false, hideFixList: true }]) {
        const { menu, allAreas } = shellFor(role, { hrOps });
        const open = openPages(allAreas);
        for (const row of rowsOf(menu)) expect(open.has(row.href), `${role} ${row.title} ${row.href}`).toBe(true);
      }
    }
  });

  it("has no two rows for the same page and no empty section", () => {
    for (const role of STAFF_ROLES) {
      const { menu } = shellFor(role);
      const hrefs = rowsOf(menu).map((r) => r.href);
      expect(new Set(hrefs).size, role).toBe(hrefs.length);
      const keys = rowsOf(menu).map((r) => r.key);
      expect(new Set(keys).size, role).toBe(keys.length);
      for (const s of menu.sections) expect(s.rows.length, `${role} ${s.label}`).toBeGreaterThan(0);
    }
  });

  it("leaves nobody with an almost empty menu: people with few of the design's rows get their own areas", () => {
    for (const role of STAFF_ROLES) {
      const { menu, areas } = shellFor(role);
      const work = [...(menu.sections.find((s) => s.key === "sales")?.rows ?? []), ...(menu.sections.find((s) => s.key === "manage")?.rows ?? [])];
      const filled = menu.sections.filter((s) => s.key.startsWith("area:"));
      if (work.length >= MIN_WORK_ROWS) {
        expect(filled, role).toEqual([]);
      } else if (areas.some((a) => a.key !== "home" && a.key !== "settings")) {
        expect(filled.length, role).toBeGreaterThan(0);
        // Under the area's own name, and only with pages of that area.
        for (const s of filled) {
          const area = areas.find((a) => `area:${a.key}` === s.key)!;
          expect(s.label).toBe(area.label);
          const inArea = new Set(pagesOf(area).map((p) => p.href));
          for (const r of s.rows) expect(inArea.has(r.href), `${role} ${r.href}`).toBe(true);
        }
      }
      expect(rowsOf(menu).length, role).toBeGreaterThanOrEqual(5);
    }
  });

  it("keeps filling past three areas while those gave only a page each", () => {
    // A BD executive's first three areas hold one page each: their own HR pages still make the menu.
    const bd = shellFor("BD_EXECUTIVE").menu;
    expect(bd.sections.map((s) => s.key)).toContain("area:people");
    expect(rowsOf(bd).length).toBeGreaterThanOrEqual(12);
    // Someone whose first three areas are full stops at three.
    expect(shellFor("AUDITOR").menu.sections.filter((s) => s.key.startsWith("area:"))).toHaveLength(3);
  });

  it("names the People row for what it opens", () => {
    expect(rowsOf(shellFor("HR_MANAGER").menu).find((r) => r.key === "people")).toMatchObject({ title: "People", href: "/people" });
    // A salesperson has only their own HR pages.
    expect(rowsOf(shellFor("SALES_EXEC").menu).find((r) => r.key === "people")).toMatchObject({ title: "My HR", href: "/me/attendance" });
    // The HR "Today" page is open to everyone while simple_home is on: it is still not "People".
    expect(rowsOf(shellFor("SALES_EXEC", { hrOps: { simpleHome: true } }).menu).find((r) => r.key === "people")).toMatchObject({ title: "My HR" });
  });

  it("lists a pinned page once, under PINNED, in the person's order", () => {
    const { menu } = shellFor("SUPER_ADMIN", { pins: ["/quotations", "/leads", "/not-a-page"] });
    expect(menu.sections.map((s) => s.label)).toEqual(["Workspace", "Pinned", "Sales & bookings", "Manage"]);
    expect(titles(menu, "pinned")).toEqual(["Quotations", "Leads"]);
    expect(titles(menu, "sales")).toEqual(["Pipeline", "All bookings", "Booking calendar", "Slot availability"]);
    expect(rowsOf(menu).filter((r) => r.href === "/leads")).toHaveLength(1);
  });

  it("never shows two rows with the same name: a pinned namesake says where it is from", () => {
    const { menu } = shellFor("SUPER_ADMIN", { pins: ["/bd/leads"] });
    expect(titles(menu, "pinned")).toEqual(["Leads (BD CRM)"]);
    expect(titles(menu, "sales")).toContain("Leads");
    // Alone, it keeps its own name.
    expect(titles(shellFor("SUPER_ADMIN", { pins: ["/quotations"] }).menu, "pinned")).toEqual(["Quotations"]);
    for (const role of STAFF_ROLES) {
      const names = rowsOf(shellFor(role).menu).map((r) => r.title);
      expect(new Set(names).size, `${role}: ${names.join(", ")}`).toBe(names.length);
    }
  });

  it("drops a pin the person may no longer open", () => {
    const { menu } = shellFor("HR_MANAGER", { pins: ["/leads", "/people/leave"] });
    expect(titles(menu, "pinned")).toEqual(["Leave"]);
  });

  it("puts today's approvals count and target on the Approvals row", () => {
    const none = rowsOf(shellFor("SUPER_ADMIN").menu).find((r) => r.key === "approvals")!;
    expect(none.badge).toBeUndefined();
    expect(none.href).toBe("/approvals");
    const some = rowsOf(shellFor("SUPER_ADMIN", { approvals: { total: 7, href: "/people/attendance/regularizations" } }).menu).find((r) => r.key === "approvals")!;
    expect(some).toMatchObject({ badge: 7, href: "/people/attendance/regularizations", title: "Approvals" });
    // Zero waiting is the same as no count.
    expect(rowsOf(shellFor("SUPER_ADMIN", { approvals: { total: 0, href: "/x" } }).menu).find((r) => r.key === "approvals")).toMatchObject({ href: "/approvals" });
    // Pinning the page it points to does not take the counted row away.
    const pinned = shellFor("SUPER_ADMIN", { pins: ["/approvals"] }).menu;
    expect(titles(pinned, "workspace")).toContain("Approvals");
  });
});

describe("design shell: where the approvals count points", () => {
  it("is the same place today's chip opens", () => {
    expect(approvalsHref({ leave: 2, regularizations: 1, flagged: 1 }, true)).toBe("/people/leave/approvals");
    expect(approvalsHref({ leave: 0, regularizations: 1, flagged: 1 }, true)).toBe("/people/attendance/regularizations");
    expect(approvalsHref({ leave: 0, regularizations: 0, flagged: 3 }, true)).toBe("/people/attendance/flagged");
    expect(approvalsHref({ leave: 0, regularizations: 0, flagged: 0 }, true)).toBe("/people/leave/approvals");
    // A manager outside HR cannot open /people.
    expect(approvalsHref({ leave: 2, regularizations: 1, flagged: 1 }, false)).toBe("/me/team-requests");
  });
});

describe("design shell: the lit row", () => {
  const at = (role: string, path: string, opts: Parameters<typeof shellFor>[1] = {}) => {
    const { menu, allAreas } = shellFor(role, opts);
    return activeRowKey(menu, path, allAreas);
  };

  it("follows the page, its sub-pages, and the longest address", () => {
    expect(at("SUPER_ADMIN", "/dashboard")).toBe("dashboard");
    expect(at("SUPER_ADMIN", "/leads")).toBe("leads");
    expect(at("SUPER_ADMIN", "/leads/abc123")).toBe("leads");
    expect(at("SUPER_ADMIN", "/leads/followups")).toBe("leads");
    expect(at("SUPER_ADMIN", "/bookings")).toBe("bookings");
    expect(at("SUPER_ADMIN", "/bookings/abc")).toBe("bookings");
    expect(at("SUPER_ADMIN", "/bookings/calendar")).toBe("calendar");
    expect(at("SUPER_ADMIN", "/availability")).toBe("availability");
    expect(at("SUPER_ADMIN", "/people")).toBe("people");
    expect(at("SUPER_ADMIN", "/people/payroll/runs")).toBe("people");
    expect(at("SUPER_ADMIN", "/playbook/sales")).toBe("playbook");
  });

  it("keeps an area's row lit on the area's other pages", () => {
    expect(at("SUPER_ADMIN", "/invoices")).toBe("finance");
    expect(at("SUPER_ADMIN", "/finance/bank")).toBe("finance");
    expect(at("SUPER_ADMIN", "/me/leave")).toBe("people");
    expect(at("SUPER_ADMIN", "/kitchen")).toBe("event-ops");
    expect(at("SUPER_ADMIN", "/settings/users")).toBe("settings");
    expect(at("SALES_EXEC", "/me/leave")).toBe("people");
  });

  it("lights nothing on a page that belongs to no row", () => {
    expect(at("SUPER_ADMIN", "/quotations")).toBeNull();
    expect(at("SUPER_ADMIN", "/not-in-the-menu")).toBeNull();
  });

  it("lights the pin, not the area, on a pinned page", () => {
    expect(at("SUPER_ADMIN", "/invoices/123", { pins: ["/invoices"] })).toBe("pin:/invoices");
    expect(at("SUPER_ADMIN", "/quotations", { pins: ["/quotations"] })).toBe("pin:/quotations");
  });

  it("lights Approvals on the queue it points to", () => {
    expect(at("SUPER_ADMIN", "/people/leave/approvals", { approvals: { total: 2, href: "/people/leave/approvals" } })).toBe("approvals");
    expect(at("SUPER_ADMIN", "/approvals")).toBe("approvals");
  });
});

describe("design shell: All apps", () => {
  it("lists for every role exactly the pages today's menu and its More lists reach", () => {
    for (const role of STAFF_ROLES) {
      for (const hrOps of [{}, { simpleHome: true }, { financeOps: false, salesSprint: false, hideFixList: true }]) {
        const { areas } = shellFor(role, { hrOps });
        const today = [...new Set(areas.flatMap(pagesOf).map((p) => p.href))].sort();
        const groups = appGroups(areas);
        const mine = [...new Set(groups.flatMap((g) => g.entries.map((e) => e.item.href)))].sort();
        expect(mine, role).toEqual(today);
        expect(appCount(groups), role).toBe(today.length);
        // An area lists a page once.
        for (const g of groups) expect(new Set(g.entries.map((e) => e.item.href)).size, `${role} ${g.label}`).toBe(g.entries.length);
      }
    }
  });

  it("names each page's group under it, or its area when it has no group", () => {
    const groups = appGroups(shellFor("SUPER_ADMIN").areas);
    const find = (href: string) => groups.flatMap((g) => g.entries).find((e) => e.item.href === href);
    expect(find("/dashboard")?.sub).toBe("Daily work");
    expect(find("/leads")?.sub).toBe("Sales CRM");
    expect(find("/bookings")?.sub).toBe("Bookings");
  });

  it("says whose dashboard it is when a group's Dashboard stands away from its group", () => {
    expect(pageName("Dashboard", "Sales CRM")).toBe("Sales CRM dashboard");
    expect(pageName("Dashboard", null)).toBe("Dashboard");
    expect(pageName("Leads", "Sales CRM")).toBe("Leads");
    const { areas, allAreas } = shellFor("SUPER_ADMIN");
    const find = (href: string) => appGroups(areas).flatMap((g) => g.entries).find((e) => e.item.href === href);
    expect(find("/dashboard")?.name).toBe("Dashboard");
    expect(find("/sales/dashboard")?.name).toBe("Sales CRM dashboard");
    expect(find("/bd/dashboard")?.name).toBe("BD CRM dashboard");
    expect(pageNames(allAreas).get("/sales/dashboard")).toBe("Sales CRM dashboard");
    // No two pages of one area share a shown name AND a line under it.
    for (const role of STAFF_ROLES) {
      for (const g of appGroups(shellFor(role).areas)) {
        const seen = g.entries.map((e) => `${e.name} / ${e.sub}`);
        expect(new Set(seen).size, `${role} ${g.label}`).toBe(seen.length);
      }
    }
    // A pinned group dashboard is not a second "Dashboard" in the sidebar.
    const { menu } = shellFor("SUPER_ADMIN", { pins: ["/sales/dashboard"] });
    expect(titles(menu, "pinned")).toEqual(["Sales CRM dashboard"]);
    expect(titles(menu, "workspace")).toContain("Dashboard");
  });

  it("reaches, for every role, every page of today's raw menu: listed in All apps, or found by its search when the menu hides it", () => {
    const flat = (items: NavItem[]): NavItem[] => items.flatMap((i) => [i, ...flat(i.children ?? [])]);
    for (const role of STAFF_ROLES) {
      for (const hrOps of [{}, { simpleHome: true }, { financeOps: false, salesSprint: false, hideFixList: true }]) {
        const { filtered, areas, allAreas } = shellFor(role, { hrOps });
        // Today's pages: every row of the filtered menu that is a page. A top-level
        // group's own row is a heading; a row under it is a page even when it has rows of its own.
        const todays = new Set(filtered.flatMap((top) => (top.children?.length ? flat(top.children) : [top])).map((i) => i.href));
        const listed = new Set(appGroups(areas).flatMap((g) => g.entries.map((e) => e.item.href)));
        const searchable = new Set(allAreas.flatMap(pagesOf).map((p) => p.href));
        for (const href of todays) {
          expect(searchable.has(href), `${role} search ${href}`).toBe(true);
          if (!HIDDEN_MENU_HREFS.has(href)) expect(listed.has(href), `${role} list ${href}`).toBe(true);
        }
        // And nothing the raw menu does not hold (the Sales team tabs come with the sprint row).
        const sprint = todays.has("/sales/sprint");
        for (const href of searchable) expect(todays.has(href) || (sprint && href.startsWith("/sales/sprint/")), `${role} extra ${href}`).toBe(true);
      }
    }
  });

  it("every sidebar row is also in All apps or its search, so nothing is only in the sidebar", () => {
    for (const role of STAFF_ROLES) {
      const { menu, allAreas } = shellFor(role);
      const searchable = new Set(allAreas.flatMap(pagesOf).map((p) => p.href));
      for (const row of rowsOf(menu)) expect(searchable.has(row.href), `${role} ${row.href}`).toBe(true);
    }
  });
});

describe("design shell: filling an area", () => {
  it("takes one page from each group in turn and skips what is already shown", () => {
    const { areas } = shellFor("SUPER_ADMIN");
    const finance = areas.find((a) => a.key === "finance")!;
    const top = topPagesOf(finance, new Set(["/finance/today"]), 4);
    expect(top).toHaveLength(4);
    expect(top.some((p) => p.href === "/finance/today")).toBe(false);
    // Four different groups, not the first four pages of the first group.
    const groupOf = (href: string) => finance.items.find((g) => (g.children ?? [g]).some((c) => c.href === href || c.children?.some((x) => x.href === href)))?.title;
    expect(new Set(top.map((p) => groupOf(p.href))).size).toBe(4);
  });
});
