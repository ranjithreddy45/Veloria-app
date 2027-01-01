// ============================================================
// Design shell — what the new sidebar and "All apps" show (pure logic)
// ============================================================
//
// Owner's design of the whole staff app (1 Jan 2027): ONE plum sidebar with
// fixed rows (WORKSPACE / SALES & BOOKINGS / MANAGE, then Playbook and
// Settings) and an "All apps" dialog that lists every page by area.
//
// Nothing here decides who may open a page. Every function takes the menu that
// has ALREADY been filtered for the signed-in person (switches, permissions,
// venue scope: the same data today's menus draw) and only picks from it, so the
// new sidebar can never offer a page the old menu would not.
//
// Better than the drawing, so nobody is left with an almost empty menu:
//   - PINNED: the pages the person pinned in "All apps" (same store as before);
//   - when fewer than MIN_WORK_ROWS of the design's nine work rows are open to
//     a person (HR, finance, operations roles), sections with the first pages
//     of the areas they DO have are added, under each area's own name.

import type { NavItem } from "@/config/navigation";
import { blocksOf, linksOf, pagesOf, placeOf, railAreas, type MenuArea, type MenuAreaKey } from "@/config/menu-areas";

/** One row of the sidebar. */
export interface ShellRow {
  /** Stable, unique among the rows. */
  key: string;
  href: string;
  title: string;
  /** An icon name: one of the design's (design-menu.tsx) or the menu's own. */
  icon: string;
  /**
   * Pages that light this row when no row's own address matches: an
   * area-level row ("Finance", "People") stays lit on every page of its area.
   */
  scope?: ReadonlySet<string>;
  /** A live count shown on the row (Approvals). */
  badge?: number;
}

export interface ShellSection {
  key: string;
  label: string;
  rows: ShellRow[];
}

export interface ShellMenu {
  /** WORKSPACE, PINNED, SALES & BOOKINGS, MANAGE, then any filled-in areas. Empty sections are left out. */
  sections: ShellSection[];
  /** The rows pinned to the foot: Playbook and Settings. */
  base: ShellRow[];
}

/** What the Approvals row needs from the live count (the same count as today's top-bar chip). */
export interface ApprovalsInfo {
  total: number;
  /** Where the counted items are (the chip's own target). */
  href: string;
}

/**
 * Where the counted items are: the same choice today's top-bar chip makes
 * (pending-approvals-chip.tsx). A manager outside HR cannot open /people, so
 * their team's requests are on /me/team-requests.
 */
export function approvalsHref(breakdown: { leave: number; regularizations: number; flagged: number }, canOpenHr: boolean): string {
  if (!canOpenHr) return "/me/team-requests";
  if (breakdown.leave > 0) return "/people/leave/approvals";
  if (breakdown.regularizations > 0) return "/people/attendance/regularizations";
  if (breakdown.flagged > 0) return "/people/attendance/flagged";
  return "/people/leave/approvals";
}

/** Fewer open work rows than this and the person's own areas are filled in. */
export const MIN_WORK_ROWS = 5;
/**
 * How many pages one filled-in area shows, and how many areas: three, and
 * further areas only while fewer than FILL_ROWS pages were filled in (a BD
 * executive's first three areas hold one page each).
 */
export const FILL_PER_AREA = 6;
export const FILL_AREAS = 3;
export const FILL_ROWS = 8;
/** The Sales team area is six pages of one thing (the sprint): its first page is enough in the sidebar. */
const FILL_CAP: Partial<Record<MenuAreaKey, number>> = { team: 1 };

interface Candidate {
  href: string;
  /** The row's name when this page is the one used (default: the row's own). */
  title?: string;
}

interface FixedRow {
  key: string;
  title: string;
  icon: string;
  /** The first of these the person's menu holds is the row's page. */
  candidates: Candidate[];
  /** Then, the first page of this top-level group (by its address in the menu)… */
  group?: string;
  /** `group` only lights the row (scope); its other pages are never the row's page. A "Reports" row must open a reports page. */
  groupScopeOnly?: boolean;
  /** …or of this area. */
  area?: MenuAreaKey;
  /**
   * For `area`: only a page that asks for a permission counts, and never a
   * page of this top-level group. The People row must not open a page every
   * employee has (their own attendance, the HR "Today" page) under the name
   * "People".
   */
  staffPagesOnly?: { notGroup: string };
  /** Used when nothing above is open. */
  fallback?: Candidate;
  /** What lights the row beyond its own address. */
  scope?: "group" | "area";
}

const WORKSPACE: FixedRow[] = [
  { key: "dashboard", title: "Dashboard", icon: "LayoutDashboard", candidates: [{ href: "/dashboard" }] },
  { key: "my-work", title: "My work", icon: "BriefcaseBusiness", candidates: [{ href: "/my-work" }] },
  { key: "fix-list", title: "Fix list", icon: "ListChecks", candidates: [{ href: "/fix-list" }] },
  // With nothing waiting: the quotation approvals page, else the person's own requests.
  { key: "approvals", title: "Approvals", icon: "FileCheckCorner", candidates: [{ href: "/approvals" }, { href: "/me/approvals" }, { href: "/me/team-requests" }] },
];

const SALES: FixedRow[] = [
  { key: "leads", title: "Leads", icon: "ContactRound", candidates: [{ href: "/leads" }] },
  { key: "pipeline", title: "Pipeline", icon: "Kanban", candidates: [{ href: "/pipeline" }] },
  { key: "bookings", title: "All bookings", icon: "CalendarCheck", candidates: [{ href: "/bookings" }] },
  { key: "calendar", title: "Booking calendar", icon: "CalendarDays", candidates: [{ href: "/bookings/calendar" }] },
  { key: "availability", title: "Slot availability", icon: "CalendarRange", candidates: [{ href: "/availability" }] },
];

const MANAGE: FixedRow[] = [
  { key: "event-ops", title: "Event operations", icon: "ScrollText", candidates: [{ href: "/beo" }], group: "/beo", scope: "group" },
  {
    key: "finance",
    title: "Finance",
    icon: "Landmark",
    candidates: [{ href: "/finance/today" }, { href: "/finance/accountability" }, { href: "/finance/money" }, { href: "/finance" }, { href: "/finance/command-center" }, { href: "/invoices" }, { href: "/payouts" }],
    area: "finance",
    scope: "area",
  },
  {
    key: "people",
    title: "People",
    icon: "UsersRound",
    candidates: [{ href: "/people" }, { href: "/people/attendance" }, { href: "/hr-ops" }],
    area: "people",
    staffPagesOnly: { notGroup: "/me/attendance" },
    // Everyone has their own HR pages (attendance, leave, payslips): name the row for what it opens.
    fallback: { href: "/me/attendance", title: "My HR" },
    scope: "area",
  },
  {
    key: "reports",
    title: "Reports",
    icon: "ChartNoAxesCombined",
    candidates: [{ href: "/reports" }, { href: "/sales/reports" }, { href: "/finance/reports" }, { href: "/people/reports" }, { href: "/hr-ops/reports" }],
    group: "/reports",
    groupScopeOnly: true,
    scope: "group",
  },
];

const BASE: FixedRow[] = [
  { key: "playbook", title: "Playbook", icon: "BookOpen", candidates: [{ href: "/playbook" }] },
  { key: "settings", title: "Settings", icon: "Settings", candidates: [{ href: "/settings/venues" }], area: "settings", scope: "area" },
];

/** The design's nine work rows: the ones MIN_WORK_ROWS counts. */
const WORK_ROWS = [...SALES, ...MANAGE];

export interface ShellMenuInput {
  /** The menu after switches and permissions (what AppSidebar and SplitMenu draw). */
  filtered: NavItem[];
  /** `buildMenuAreas(filtered)`: the pages the menu shows. */
  areas: MenuArea[];
  /** `buildMenuAreas(filtered, HIDE_NOTHING)`: every page the person may open, hidden ones included. */
  allAreas: MenuArea[];
  role: string | null | undefined;
  /** The person's pins, already resolved against the filtered menu (resolvePins). */
  pinned: NavItem[];
  approvals?: ApprovalsInfo | null;
}

/** Every page the person may open, by address. */
export function openPages(allAreas: MenuArea[]): Map<string, NavItem> {
  const out = new Map<string, NavItem>();
  for (const area of allAreas) for (const page of pagesOf(area)) if (!out.has(page.href)) out.set(page.href, page);
  return out;
}

function pagesOfGroup(filtered: NavItem[], groupHref: string): NavItem[] {
  const group = filtered.find((t) => t.href === groupHref && t.children?.length);
  return group ? linksOf(group).map((l) => l.item) : [];
}

function resolveFixed(def: FixedRow, input: ShellMenuInput, open: Map<string, NavItem>): ShellRow | null {
  const area = def.area ? input.allAreas.find((a) => a.key === def.area) : undefined;
  const areaPages = area ? pagesOf(area) : [];
  const groupPages = def.group ? pagesOfGroup(input.filtered, def.group).filter((p) => open.has(p.href)) : [];

  let pick: Candidate | undefined = def.candidates.find((c) => open.has(c.href));
  if (!pick && groupPages.length > 0 && !def.groupScopeOnly) pick = { href: groupPages[0]!.href };
  if (!pick && area) {
    const own = new Set(def.staffPagesOnly ? pagesOfGroup(input.filtered, def.staffPagesOnly.notGroup).map((p) => p.href) : []);
    const first = areaPages.find((p) => !def.staffPagesOnly || (p.permissions.length > 0 && !own.has(p.href)));
    if (first) pick = { href: first.href };
  }
  if (!pick && def.fallback && open.has(def.fallback.href)) pick = def.fallback;
  if (!pick) return null;

  const scopePages = def.scope === "area" ? areaPages : def.scope === "group" && groupPages.some((p) => p.href === pick!.href) ? groupPages : [];
  return {
    key: def.key,
    href: pick.href,
    title: pick.title ?? def.title,
    icon: def.icon,
    scope: scopePages.length > 0 ? new Set(scopePages.map((p) => p.href)) : undefined,
  };
}

/**
 * The first pages of an area, one from each of its groups in turn, so a long
 * first group does not crowd out the others. Folded ("More") and hidden pages
 * are not offered here; they are in "All apps".
 */
export function topPagesOf(area: MenuArea, skip: ReadonlySet<string>, max = FILL_PER_AREA): NavItem[] {
  const queues = area.items.map((entry) => linksOf(entry).filter((l) => l.depth === 0).map((l) => l.item));
  const out: NavItem[] = [];
  const seen = new Set<string>(skip);
  for (let turn = 0; out.length < max && queues.some((q) => q.length > turn); turn++) {
    for (const q of queues) {
      const page = q[turn];
      if (!page || seen.has(page.href)) continue;
      seen.add(page.href);
      out.push(page);
      if (out.length >= max) break;
    }
  }
  return out;
}

export function buildShellMenu(input: ShellMenuInput): ShellMenu {
  const open = openPages(input.allAreas);
  const entries = pageEntries(input.allAreas);
  const nameOf = (p: NavItem) => entries.get(p.href)?.name ?? p.title;
  const pinnedHrefs = new Set(input.pinned.map((p) => p.href));
  const resolve = (defs: FixedRow[]) => defs.map((d) => resolveFixed(d, input, open)).filter((r): r is ShellRow => r !== null);

  const workspace = resolve(WORKSPACE);
  // The Approvals row carries today's chip: its count, and (while something waits) the chip's own target.
  const approvals = input.approvals && input.approvals.total > 0 ? input.approvals : null;
  const approvalsRow = workspace.find((r) => r.key === "approvals");
  if (approvals) {
    if (approvalsRow) {
      approvalsRow.href = approvals.href;
      approvalsRow.badge = approvals.total;
    } else {
      workspace.push({ key: "approvals", href: approvals.href, title: "Approvals", icon: "FileCheckCorner", badge: approvals.total });
    }
  }

  const sales = resolve(SALES);
  const manage = resolve(MANAGE);
  const base = resolve(BASE);
  const workRowsOpen = resolve(WORK_ROWS).length;

  // A pinned page is listed once, under PINNED (as the design does). The
  // Approvals row stays where it is: it carries the count.
  const unpinned = (rows: ShellRow[]) => rows.filter((r) => r.key === "approvals" || !pinnedHrefs.has(r.href));
  const sections: ShellSection[] = [
    { key: "workspace", label: "Workspace", rows: unpinned(workspace) },
    { key: "pinned", label: "Pinned", rows: input.pinned.map((p) => ({ key: `pin:${p.href}`, href: p.href, title: nameOf(p), icon: p.icon })) },
    { key: "sales", label: "Sales & bookings", rows: unpinned(sales) },
    { key: "manage", label: "Manage", rows: unpinned(manage) },
  ];
  const baseRows = unpinned(base);

  if (workRowsOpen < MIN_WORK_ROWS) {
    const shown = new Set<string>([...sections.flatMap((s) => s.rows), ...baseRows].map((r) => r.href));
    for (const p of pinnedHrefs) shown.add(p);
    // The person's own areas first (the same order the split menu's strip uses).
    const mine = railAreas(input.areas, input.role, null, Number.MAX_SAFE_INTEGER).filter((a) => a.key !== "settings");
    let added = 0;
    let filledIn = 0;
    for (const area of mine) {
      if (added >= FILL_AREAS && filledIn >= FILL_ROWS) break;
      const rows = topPagesOf(area, shown, FILL_CAP[area.key] ?? FILL_PER_AREA).map((p) => ({ key: `fill:${p.href}`, href: p.href, title: nameOf(p), icon: p.icon }));
      if (rows.length === 0) continue;
      for (const r of rows) shown.add(r.href);
      sections.push({ key: `area:${area.key}`, label: area.label, rows });
      added++;
      filledIn += rows.length;
    }
  }

  // Two rows must not read the same: the menu has two pages called "Leads"
  // (Sales CRM and BD CRM). A pinned or filled-in page whose name another row
  // already has says where it is from: "Leads (BD CRM)". The design's own rows
  // keep the design's names.
  const all = [...sections.flatMap((s) => s.rows), ...baseRows];
  const count = new Map<string, number>();
  for (const r of all) count.set(r.title, (count.get(r.title) ?? 0) + 1);
  for (const r of all) {
    if ((count.get(r.title) ?? 0) < 2 || !(r.key.startsWith("pin:") || r.key.startsWith("fill:"))) continue;
    const sub = entries.get(r.href)?.sub;
    if (sub && sub !== r.title) r.title = `${r.title} (${sub})`;
  }

  return { sections: sections.filter((s) => s.rows.length > 0), base: baseRows };
}

export function rowsOf(menu: ShellMenu): ShellRow[] {
  return [...menu.sections.flatMap((s) => s.rows), ...menu.base];
}

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");

/**
 * The one row to light for `pathname`: the row whose own address is the
 * longest match (so "/bookings/calendar" lights "Booking calendar", not "All
 * bookings", and a sub-page lights its page); failing that, the area-level row
 * whose area holds the page. null when the page belongs to no row.
 */
export function activeRowKey(menu: ShellMenu, pathname: string, allAreas: MenuArea[]): string | null {
  const rows = rowsOf(menu);
  let best: ShellRow | null = null;
  for (const row of rows) {
    if (under(pathname, row.href) && (!best || row.href.length > best.href.length)) best = row;
  }
  if (best) return best.key;
  const place = placeOf(allAreas, pathname);
  if (!place) return null;
  return rows.find((r) => r.scope?.has(place.href))?.key ?? null;
}

// ---- All apps ---------------------------------------------------------------

/** One page in "All apps": its name, and the small line under it (its group, or its area). */
export interface AppEntry {
  item: NavItem;
  /** The name shown: the page's own, except a group's "Dashboard" (see pageName). */
  name: string;
  sub: string;
}

/**
 * A page's name where it stands away from its group ("All apps", a pinned row,
 * a filled-in section). The menu has three pages called "Dashboard"; outside
 * their group two of them say whose they are, as the owner's design names
 * them: "BD CRM dashboard", "Sales CRM dashboard".
 */
export function pageName(title: string, group: string | null | undefined): string {
  return title === "Dashboard" && group ? `${group} dashboard` : title;
}

/** The "All apps" entry of every page the person may open, by address (its shown name and the line under it). */
export function pageEntries(allAreas: MenuArea[]): Map<string, AppEntry> {
  const out = new Map<string, AppEntry>();
  for (const group of appGroups(allAreas)) for (const e of group.entries) if (!out.has(e.item.href)) out.set(e.item.href, e);
  return out;
}

/** The shown name of every page the person may open, by address. */
export function pageNames(allAreas: MenuArea[]): Map<string, string> {
  return new Map([...pageEntries(allAreas)].map(([href, e]) => [href, e.name]));
}

export interface AppGroup {
  key: MenuAreaKey;
  label: string;
  icon: string;
  entries: AppEntry[];
}

/** Every page the menu shows for this person, by area, each listed once per area. */
export function appGroups(areas: MenuArea[]): AppGroup[] {
  return areas.map((area) => {
    const seen = new Set<string>();
    const entries: AppEntry[] = [];
    for (const block of blocksOf(area)) {
      for (const { item } of block.links) {
        if (seen.has(item.href)) continue;
        seen.add(item.href);
        // "More" is the fold's own heading, not a group's name.
        const group = block.title && block.key !== `${area.key}:more` ? block.title : null;
        entries.push({ item, name: pageName(item.title, group), sub: block.title && block.title !== area.label ? block.title : area.label });
      }
    }
    return { key: area.key, label: area.label, icon: area.icon, entries };
  });
}

/** How many pages "All apps" lists in all (a page in two areas counts once). */
export function appCount(groups: AppGroup[]): number {
  return new Set(groups.flatMap((g) => g.entries.map((e) => e.item.href))).size;
}
