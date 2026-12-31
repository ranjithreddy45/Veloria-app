// ============================================================
// Split menu — the areas of the team app (pure logic)
// ============================================================
//
// Owner's design, 30 Dec 2026 ("B · Split menu"): a narrow strip of big icons,
// one per area, and a panel beside it that lists the chosen area's pages.
//
// Nothing here decides who may open a page. Every function takes the menu that
// has ALREADY been filtered for the signed-in person (switches, permissions,
// venue scope) and only re-groups it, so the split menu can never offer a page
// the old menu would not.

import type { NavItem } from "@/config/navigation";
import { HIDDEN_MENU_HREFS, foldRarelyUsed } from "@/config/nav-more-tools";
import { SPRINT_TABS } from "@/lib/crm/sprint-extras";

/** Widths the layout gives the shared sidebar: the strip and the panel together, and the strip alone (the "closed" menu). */
export const SPLIT_MENU_WIDTH = "19.0625rem";
export const SPLIT_MENU_WIDTH_CLOSED = "5.1875rem";

export type MenuAreaKey =
  | "home"
  | "sales"
  | "bookings"
  | "team"
  | "ops"
  | "people"
  | "catalog"
  | "finance"
  | "insights"
  | "workspace"
  | "settings";

/** The areas, in the order "All apps" lists them. `rail` is the short name under the icon. */
export const MENU_AREAS: { key: MenuAreaKey; label: string; rail: string; icon: string }[] = [
  { key: "home", label: "Daily work", rail: "Dashboard", icon: "LayoutDashboard" },
  { key: "sales", label: "Sales & leads", rail: "Sales & leads", icon: "Contact" },
  { key: "bookings", label: "Bookings", rail: "Bookings", icon: "CalendarCheck" },
  { key: "team", label: "Sales team", rail: "Sales team", icon: "Zap" },
  { key: "ops", label: "Operations", rail: "Operations", icon: "Cog" },
  { key: "people", label: "People", rail: "People", icon: "Users" },
  { key: "catalog", label: "Catalog", rail: "Catalog", icon: "Package" },
  { key: "finance", label: "Finance", rail: "Finance", icon: "Wallet" },
  { key: "insights", label: "Marketing & insights", rail: "Insights", icon: "BarChart3" },
  { key: "workspace", label: "Documents & gallery", rail: "Documents", icon: "FolderOpen" },
  { key: "settings", label: "Settings", rail: "Settings", icon: "Settings" },
];

/**
 * The area of each top-level menu entry, by its address. An entry that is not
 * listed joins the area of the entry before it; the test in menu-areas.test.ts
 * fails when today's menu has such an entry, so a new one is placed on purpose.
 */
export const AREA_OF_TOP: Record<string, MenuAreaKey> = {
  "/dashboard": "home",
  "/my-work": "home",
  "/fix-list": "home",
  "/chat": "home",
  "/playbook": "home",
  "/bd/dashboard": "sales",
  "/contacts": "sales",
  "/crm/cadences": "sales",
  "/bookings": "bookings",
  "/projects": "ops",
  "/tasks": "ops",
  "/beo": "ops",
  "/procurement": "ops",
  "/support": "ops",
  "/recruitment": "people",
  "/hr-ops/tasks": "people",
  // The short HR group (simple_home on).
  "/hr-ops/today": "people",
  "/me/attendance": "people",
  "/people": "people",
  "/people/attendance": "people",
  "/people/performance": "people",
  "/people/analytics": "people",
  "/people/payroll": "people",
  "/packages": "catalog",
  "/finance/accountability": "finance",
  "/finance": "finance",
  "/finance/command-center": "finance",
  "/invoices": "finance",
  "/payouts": "finance",
  "/campaigns": "insights",
  "/reports": "insights",
  "/documents": "workspace",
  "/gallery": "workspace",
  "/franchise": "workspace",
  "/settings": "settings",
};

const SPRINT_HREF = "/sales/sprint";

export interface MenuArea {
  key: MenuAreaKey;
  label: string;
  rail: string;
  icon: string;
  /** The area's entries: a page, or a group of pages. */
  items: NavItem[];
  /** Rarely opened pages of the area, shown folded under "More". */
  more: NavItem[];
}

/** A row of the panel: a page, with `depth` 1 for a page listed under another page. */
export interface MenuLink {
  item: NavItem;
  depth: 0 | 1;
}

/** The pages of one entry, in the order they are drawn. A group's own row is a heading, not a page. */
export function linksOf(entry: NavItem): MenuLink[] {
  if (!entry.children?.length) return [{ item: entry, depth: 0 }];
  const out: MenuLink[] = [];
  const seen = new Set<string>();
  const add = (item: NavItem, depth: 0 | 1) => {
    if (seen.has(item.href)) return;
    seen.add(item.href);
    out.push({ item, depth });
  };
  for (const child of entry.children) {
    add(child, 0);
    for (const grand of child.children ?? []) add(grand, 1);
  }
  return out;
}

/** One block of an area as "All apps" lists it: its loose pages first, then each group, then the folded pages. */
export interface MenuBlock {
  key: string;
  /** The group's name; null for the area's loose pages. */
  title: string | null;
  links: MenuLink[];
}

export function blocksOf(area: MenuArea): MenuBlock[] {
  const out: MenuBlock[] = [];
  const loose = area.items.filter((e) => !e.children?.length);
  if (loose.length > 0) out.push({ key: `${area.key}:pages`, title: null, links: loose.map((item) => ({ item, depth: 0 })) });
  for (const group of area.items.filter((e) => e.children?.length)) out.push({ key: group.href, title: group.title, links: linksOf(group) });
  if (area.more.length > 0) out.push({ key: `${area.key}:more`, title: "More", links: area.more.flatMap(linksOf) });
  return out;
}

/** Every page of an area, folded ones included. */
export function pagesOf(area: MenuArea): NavItem[] {
  return [...area.items.flatMap(linksOf), ...area.more.flatMap(linksOf)].map((l) => l.item);
}

/**
 * Group an already-filtered menu into areas. Areas with no page are left out.
 *
 * The Sales sprint's six pages become the "Sales team" area whenever the
 * filtered menu offers the sprint at all, and its row leaves the other areas,
 * so it is not listed twice.
 *
 * `hidden` pages are left out. Search passes HIDE_NOTHING so it still finds them.
 */
export function buildMenuAreas(filtered: NavItem[], hidden: ReadonlySet<string> = HIDDEN_MENU_HREFS): MenuArea[] {
  const sprint = filtered.some((t) => t.href === SPRINT_HREF || t.children?.some((c) => c.href === SPRINT_HREF));
  const withoutSprint = sprint
    ? filtered
        .filter((t) => t.href !== SPRINT_HREF)
        .map((t) => (t.children?.some((c) => c.href === SPRINT_HREF) ? { ...t, children: t.children.filter((c) => c.href !== SPRINT_HREF) } : t))
        .filter((t) => !t.children || t.children.length > 0)
    : filtered;

  // Which area each top-level entry belongs to, worked out on the unfolded menu
  // so an entry keeps its area when the entry before it is folded away.
  const areaOfTitle = new Map<string, MenuAreaKey>();
  let last: MenuAreaKey = "home";
  for (const top of withoutSprint) {
    last = AREA_OF_TOP[top.href] ?? last;
    areaOfTitle.set(top.title, last);
  }

  const byKey = new Map<MenuAreaKey, MenuArea>(MENU_AREAS.map((a) => [a.key, { ...a, items: [], more: [] }]));
  const { main, more } = foldRarelyUsed(withoutSprint, undefined, undefined, hidden);
  for (const top of main) byKey.get(areaOfTitle.get(top.title) ?? "home")!.items.push(top);
  for (const section of more) byKey.get(areaOfTitle.get(section.section) ?? "home")!.more.push(...section.items);
  if (sprint) {
    byKey.get("team")!.items = SPRINT_TABS.map((t) => ({ title: t.title, href: t.href, icon: t.icon, permissions: [] }));
  }
  return MENU_AREAS.map((a) => byKey.get(a.key)!).filter((a) => a.items.length > 0 || a.more.length > 0);
}

export interface MenuPlace {
  area: MenuAreaKey;
  /** The address of the one row to highlight. */
  href: string;
}

/**
 * Where `pathname` sits in the menu: the page whose address is the longest
 * match, so `/sales/sprint/coach` lights "Sales coach" and not "Sales sprint",
 * and exactly one row is highlighted. null when no page of the menu matches.
 */
export function placeOf(areas: MenuArea[], pathname: string): MenuPlace | null {
  let best: MenuPlace | null = null;
  for (const area of areas) {
    for (const page of pagesOf(area)) {
      const hit = pathname === page.href || pathname.startsWith(page.href + "/");
      if (hit && (!best || page.href.length > best.href.length)) best = { area: area.key, href: page.href };
    }
  }
  return best;
}

/** How many areas the strip shows besides Dashboard and My work. The rest are in "All apps". */
export const RAIL_AREAS = 5;

const SALES_FIRST: MenuAreaKey[] = ["sales", "bookings", "team", "insights", "catalog"];
const FINANCE_FIRST: MenuAreaKey[] = ["finance", "sales", "bookings", "team"];
const OPS_FIRST: MenuAreaKey[] = ["ops", "bookings", "team", "sales", "catalog"];
const PEOPLE_FIRST: MenuAreaKey[] = ["people", "team"];
/** The owner's design: Sales & leads, Bookings, Finance, Sales team. */
const DEFAULT_FIRST: MenuAreaKey[] = ["sales", "bookings", "finance", "team", "ops", "people"];

function firstFor(role: string | null | undefined): MenuAreaKey[] {
  const r = role ?? "";
  if (r.startsWith("SALES_") || r.startsWith("BD_") || r === "CUSTOMER_RELATIONSHIP_MANAGER" || r === "MARKETING") return SALES_FIRST;
  if (r === "FINANCE" || r === "AUDITOR") return FINANCE_FIRST;
  if (r.startsWith("OPERATIONS") || r === "EVENT_COORDINATOR" || r === "PROPERTY_MANAGER" || r.startsWith("PROJECTS_") || r.startsWith("DESIGN_")) return OPS_FIRST;
  if (r.startsWith("HR_")) return PEOPLE_FIRST;
  return DEFAULT_FIRST;
}

/**
 * The areas on the strip for this person: the ones their work starts in first,
 * then the rest in menu order, cut to `max`. The area of the page they are on
 * is always there (it takes the last place when it would have been cut), so
 * the strip always shows where you are.
 */
export function railAreas(areas: MenuArea[], role: string | null | undefined, current: MenuAreaKey | null, max = RAIL_AREAS): MenuArea[] {
  const rest = areas.filter((a) => a.key !== "home");
  const first = firstFor(role);
  const rank = (a: MenuArea) => {
    const i = first.indexOf(a.key);
    return i === -1 ? first.length + rest.indexOf(a) : i;
  };
  const ordered = [...rest].sort((a, b) => rank(a) - rank(b));
  const shown = ordered.slice(0, max);
  const here = current && current !== "home" ? ordered.find((a) => a.key === current) : undefined;
  if (here && !shown.includes(here)) shown[shown.length - 1] = here;
  return shown;
}

/** Pages whose title or group contains every word typed, for the "All apps" search. */
export function searchPages(areas: MenuArea[], query: string): { area: MenuArea; group: string | null; item: NavItem }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: { area: MenuArea; group: string | null; item: NavItem }[] = [];
  const seen = new Set<string>();
  for (const area of areas) {
    const rows: { group: string | null; item: NavItem }[] = [
      ...area.items.flatMap((entry) => linksOf(entry).map((l) => ({ group: entry.children?.length ? entry.title : null, item: l.item }))),
      ...area.more.flatMap((entry) => linksOf(entry).map((l) => ({ group: entry.children?.length ? entry.title : null, item: l.item }))),
    ];
    for (const row of rows) {
      if (seen.has(row.item.href)) continue;
      const hay = `${row.item.title} ${row.group ?? ""} ${area.label}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) {
        seen.add(row.item.href);
        out.push({ area, ...row });
      }
    }
  }
  return out;
}
