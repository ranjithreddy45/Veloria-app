import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation, type NavItem } from "@/config/navigation";
import { RELATED_TITLES, RELATED_WORK, SAME_ACCESS_AS, relatedWorkFor } from "@/config/related-work";
import { ROLE_PERMISSIONS } from "@/lib/permissions";

// ============================================================
// The "Related work" line: every link leads to a real page the menu knows,
// and a person is only shown pages their own menu holds.
// ============================================================

const APP = join(process.cwd(), "src/app/(dashboard)");

/** Is there a page file for this address? `[view]`-style folders count for one segment. */
function routeExists(href: string): boolean {
  const parts = href.split("/").filter(Boolean);
  if (existsSync(join(APP, ...parts, "page.tsx"))) return true;
  // One dynamic last segment: /finance/money/known-payments → finance/money/[view].
  const parent = join(APP, ...parts.slice(0, -1));
  return ["[view]", "[tab]", "[slug]"].some((dyn) => existsSync(join(parent, dyn, "page.tsx")));
}

function addresses(items: NavItem[], into = new Set<string>()): Set<string> {
  for (const item of items) {
    into.add(item.href);
    if (item.children) addresses(item.children, into);
  }
  return into;
}

function menuFor(role: string, menu: Record<string, unknown> = {}): Set<string> {
  const permissions = [...(ROLE_PERMISSIONS as Record<string, readonly string[]>)[role]!];
  return addresses(
    filterNavigationByPermissions(
      applyHrOpsMenu(sidebarNavigation, { simpleHome: false, roles: [], isAdmin: false, ...menu } as never),
      permissions,
      role,
    ),
  );
}

const ALL = addresses(sidebarNavigation);
const TARGETS = [...new Set(Object.values(RELATED_WORK).flat())];

describe("related work list", () => {
  it("leads only to real pages, each with words of its own", () => {
    expect(TARGETS.filter((href) => !routeExists(href))).toEqual([]);
    expect(TARGETS.filter((href) => !RELATED_TITLES[href])).toEqual([]);
    expect(Object.keys(RELATED_WORK).filter((href) => !routeExists(href))).toEqual([]);
  });

  it("leads only to pages whose access the menu can check", () => {
    expect(TARGETS.filter((href) => !ALL.has(SAME_ACCESS_AS[href] ?? href))).toEqual([]);
  });

  it("never sends a page to itself and has no empty row", () => {
    for (const [page, targets] of Object.entries(RELATED_WORK)) {
      expect(targets.length, page).toBeGreaterThan(0);
      expect(targets, page).not.toContain(page);
      expect(new Set(targets).size, page).toBe(targets.length);
    }
  });

  it("leaves the full-screen pages alone", () => {
    for (const page of ["/dashboard", "/bookings/calendar", "/playbook"]) {
      expect(relatedWorkFor(page, ALL), page).toEqual([]);
    }
  });
});

describe("relatedWorkFor", () => {
  it("gives a page its links in order, with their words", () => {
    expect(relatedWorkFor("/leads", ALL)).toEqual([
      { href: "/leads/followups", title: RELATED_TITLES["/leads/followups"] },
      { href: "/pipeline", title: RELATED_TITLES["/pipeline"] },
      { href: "/quotations", title: RELATED_TITLES["/quotations"] },
    ]);
    expect(relatedWorkFor("/leads/", ALL)).toHaveLength(3);
  });

  it("shows nothing on a record page or an unknown page", () => {
    expect(relatedWorkFor("/leads/abc123", ALL)).toEqual([]);
    expect(relatedWorkFor("/nowhere", ALL)).toEqual([]);
  });

  it("drops a link the person's menu does not hold", () => {
    expect(relatedWorkFor("/leads", new Set(["/pipeline"]))).toEqual([
      { href: "/pipeline", title: RELATED_TITLES["/pipeline"] },
    ]);
    expect(relatedWorkFor("/leads", new Set())).toEqual([]);
  });

  it("shows every role only pages from that role's own menu", () => {
    const staff = Object.keys(ROLE_PERMISSIONS).filter((r) => !["CLIENT", "VENDOR", "VENUE_OWNER"].includes(r));
    for (const role of staff) {
      const menu = menuFor(role);
      for (const page of Object.keys(RELATED_WORK)) {
        for (const link of relatedWorkFor(page, menu)) {
          expect(menu.has(SAME_ACCESS_AS[link.href] ?? link.href), `${role} ${page} → ${link.href}`).toBe(true);
        }
      }
    }
  });

  it("shows no line on a page the menu lists for others but not for this person", () => {
    const known = new Set(["/leads", "/pipeline", "/whatsapp/chats", "/whatsapp/console", "/crm/calls"]);
    // The page is in the whole menu but not in this person's: nothing.
    expect(relatedWorkFor("/whatsapp/chats", new Set(["/whatsapp/console", "/crm/calls"]), known)).toEqual([]);
    // The page is in this person's menu: its links, as before.
    expect(relatedWorkFor("/whatsapp/chats", known, known).map((l) => l.href)).toEqual(["/whatsapp/console", "/crm/calls"]);
    // A page the menu does not list at all cannot be checked, so it keeps its line.
    expect(relatedWorkFor("/leads", new Set(["/pipeline"]), new Set(["/pipeline"])).map((l) => l.href)).toEqual(["/pipeline"]);
  });

  it("follows the switches: the sprint's tabs go when the sprint is off", () => {
    const on = menuFor("SUPER_ADMIN", { salesSprint: true });
    const off = menuFor("SUPER_ADMIN", { salesSprint: false });
    expect(relatedWorkFor("/sales/sprint", on).length).toBeGreaterThan(0);
    expect(relatedWorkFor("/sales/sprint", off)).toEqual([]);
    expect(relatedWorkFor("/sales/dashboard", off).map((l) => l.href)).not.toContain("/sales/sprint");
  });
});
