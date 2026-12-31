// ============================================================
// "More tools" — fold rarely-opened menu entries out of the main menu
// ============================================================
//
// Owner decision 17 Dec 2026: menu entries nobody on the team opened in the
// 17 days of server logs (30 Nov – 16 Dec 2026) move from the main sidebar
// into one folded "More tools" group at the bottom. Menu-only:
//   - nothing is deleted and no permission changes — the folded list is built
//     from the SAME permission-filtered menu, so nobody gains or loses a page;
//   - every page still opens from links, bookmarks, pins and "More tools";
//   - undo = empty RARELY_USED_HREFS.
//
// Sections that are monthly/periodic work (a 17-day window under-counts them),
// Settings (already folded) and personal pages are never folded.
//
// The list was generated from the access logs: an entry was listed only if
// neither it nor any page under it was opened by anyone. Re-run the usage
// count before adding to it.

import type { NavItem } from "@/config/navigation";
import { FRANCHISE_MODULE_ENABLED } from "@/config/feature-flags";

/** Top-level menu groups that are never folded, by their href. */
export const NEVER_FOLD_TOP_LEVEL = new Set<string>([
  "/dashboard", // Dashboard
  "/me/attendance", // My HR
  "/people/payroll", // Payroll
  "/finance/accountability", // Finance controls
  "/finance", // Accounting
  "/finance/command-center", // Treasury & Planning
  "/invoices", // Billing
  "/payouts", // Payables & Assets
  "/settings", // Settings
]);

/** Menu entries (by href) that live under "More tools". */
export const RARELY_USED_HREFS = new Set<string>([
  // BD CRM
  "/bd/deals",
  "/bd/contracts",
  "/bd/properties",
  "/owners",
  // Engagement
  "/crm/cadences",
  "/crm/signals",
  "/crm/email-tracking",
  "/whatsapp",
  "/whatsapp/console",
  "/whatsapp/catalog",
  "/crm/sms",
  // Bookings
  "/availability/sell-down",
  // Supply Chain
  "/procurement",
  "/logistics",
  // Recruitment
  "/recruitment",
  "/recruitment/jobs",
  "/recruitment/candidates",
  "/recruitment/applications",
  "/recruitment/offers",
  "/recruitment/bgv",
  // People
  "/people/org",
  "/people/lifecycle",
  "/people/documents",
  // Time & Attendance
  "/people/leave/comp-off",
  "/people/leave/holidays",
  "/people/shifts",
  "/people/timesheets",
  "/people/attendance/policy",
  // Performance
  "/people/performance",
  "/people/okr",
  "/people/engagement",
  "/people/lms",
  // HR Admin
  "/people/analytics",
  "/people/reports",
  "/people/helpdesk",
  "/people/requests",
  "/people/compensation",
  "/people/settings/grades",
  "/people/settings/required-docs",
  "/people/settings/reminders",
  "/people/settings",
  // Catalog
  "/menu",
  "/pricing/yield",
  "/pricing/demand",
  "/inventory",
  "/rentals",
  // Marketing
  "/campaigns",
  "/marketing/winback",
  "/accounts",
  "/loyalty",
  "/referrals",
  // Analytics
  "/reports",
  "/marketing",
  "/marketing/campaigns",
  "/reports/marketing-attribution",
  "/marketing/brochures",
  "/analytics",
  "/quality",
  "/analytics/agents",
  "/analytics/anomalies",
  "/analytics/forecast",
  "/analytics/budget",
  "/competitors",
  "/surveys",
  "/reviews",
  "/feedback",
  // Franchise — only while the module is in the menu (src/config/feature-flags.ts).
  ...(FRANCHISE_MODULE_ENABLED ? ["/franchise/new"] : []),
]);

/**
 * Menu entries (by href) that are in no menu at all: not in the main list, not
 * in "More tools", not in the split menu's panel or "All apps".
 *
 * Owner decisions 31 Dec 2026: nobody opened the first batch in December's
 * server logs; the second batch ("opened 0-2 times") is marked below.
 * Menu-only, like the list above: the pages, their data, their permissions and
 * direct links are unchanged, a page someone pinned stays pinned, and search
 * still finds them. Undo = empty this list; every entry then goes back to
 * where it was, so leave the ones that are also in RARELY_USED_HREFS there.
 *
 * Not on it, though also unopened: /reviews (customer reviews wait there for
 * approval) and /feedback (private low ratings). Neither alerts anyone. Nor
 * are job applications, the HR help desk, change requests and support tickets:
 * hardly opened, but someone may be waiting in them.
 */
export const HIDDEN_MENU_HREFS: ReadonlySet<string> = new Set<string>([
  // Engagement
  "/crm/cadences",
  "/crm/signals",
  "/crm/sms",
  "/whatsapp/catalog",
  // Bookings
  "/availability/sell-down",
  // Supply Chain (the whole group)
  "/procurement",
  "/logistics",
  // People performance (the whole group)
  "/people/performance",
  "/people/okr",
  "/people/engagement",
  "/people/lms",
  // Marketing › Referrals
  "/referrals/dashboard",
  "/referrals/leaderboard",
  "/referrals/partners",
  "/referrals/rewards",
  "/referrals/assets",
  // Analytics
  "/quality",
  "/analytics/agents",
  "/analytics/anomalies",
  "/analytics/forecast",
  "/competitors",
  "/surveys",
  // Analytics › Performance
  "/performance/scores",
  "/performance/badges",
  "/performance/vendors",
  "/performance/incentives",

  // ---- Second batch, 31 Dec 2026: opened 0-2 times in a month ----
  // Recruitment
  "/recruitment",
  "/recruitment/offers",
  "/recruitment/bgv",
  // People, Time & Attendance, HR Admin
  "/people/org",
  "/people/timesheets",
  "/people/analytics",
  // Catalog
  "/pricing/yield",
  "/pricing/demand",
  "/inventory",
  "/rentals",
  // Marketing
  "/campaigns",
  "/marketing/winback",
  "/loyalty",
  "/referrals",
  // Analytics
  "/marketing/campaigns",
  "/reports/marketing-attribution",
  "/marketing/brochures",
  "/analytics",
  "/analytics/budget",
  // Settings (the Settings page still has a tile for those it lists)
  "/settings/integrations/ota",
  "/settings/referral-rules",
  "/settings/whatsapp-catalog",
  "/settings/macros",
  "/settings/scoring-rules",
  "/settings/webforms",
]);

/** For the callers that need the whole menu (search): hide nothing. */
export const HIDE_NOTHING: ReadonlySet<string> = new Set();

/**
 * The menu without the hidden pages. A top-level group's own href is only its
 * key (its heading is not a link), so the group stays, href and all, while any
 * of its pages is left, and goes when none is. A hidden page that has pages
 * under it gives its place to the ones that are not hidden.
 */
export function withoutHidden(items: NavItem[], hidden: ReadonlySet<string> = HIDDEN_MENU_HREFS): NavItem[] {
  if (hidden.size === 0) return items;
  const visible = (item: NavItem): NavItem[] => {
    if (!item.children?.length) return hidden.has(item.href) ? [] : [item];
    const left = item.children.flatMap(visible);
    if (hidden.has(item.href)) return left;
    if (left.length === 0) return [{ ...item, children: undefined }];
    return [sameItems(left, item.children) ? item : { ...item, children: left }];
  };
  return items.flatMap((top) => {
    if (!top.children?.length) return visible(top);
    const left = top.children.flatMap(visible);
    if (left.length === 0) return [];
    return [sameItems(left, top.children) ? top : { ...top, children: left }];
  });
}

function sameItems(a: NavItem[], b: NavItem[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

export interface MoreToolsSection {
  /** The main-menu group the entries came from, e.g. "Marketing". */
  section: string;
  items: NavItem[];
}

export interface FoldedNavigation {
  /** The main menu, without the folded entries (groups left empty are dropped). */
  main: NavItem[];
  /** The folded entries, grouped by the section they came from, in menu order. */
  more: MoreToolsSection[];
}

/**
 * Split an ALREADY permission-filtered menu into the main menu and the
 * "More tools" list, leaving out HIDDEN_MENU_HREFS. Both menus are built from
 * this. Pure; never adds an entry that is not in `items`.
 *
 * Only the rows the sidebar actually draws are considered: a top-level link,
 * or a direct child of a top-level group. A child that has its own children
 * (e.g. Referrals) moves as one row, keeping its children with it.
 */
export function foldRarelyUsed(
  items: NavItem[],
  rarelyUsed: ReadonlySet<string> = RARELY_USED_HREFS,
  neverFold: ReadonlySet<string> = NEVER_FOLD_TOP_LEVEL,
  hidden: ReadonlySet<string> = HIDDEN_MENU_HREFS,
): FoldedNavigation {
  const main: NavItem[] = [];
  const more: MoreToolsSection[] = [];

  for (const top of withoutHidden(items, hidden)) {
    if (neverFold.has(top.href)) {
      main.push(top);
      continue;
    }
    const isGroup = !!top.children && top.children.length > 0;
    if (!isGroup) {
      if (rarelyUsed.has(top.href)) more.push({ section: top.title, items: [top] });
      else main.push(top);
      continue;
    }
    const kept: NavItem[] = [];
    const moved: NavItem[] = [];
    for (const child of top.children!) {
      (rarelyUsed.has(child.href) ? moved : kept).push(child);
    }
    if (kept.length > 0) main.push(moved.length > 0 ? { ...top, children: kept } : top);
    if (moved.length > 0) more.push({ section: top.title, items: moved });
  }

  return { main, more };
}

/** Pages with their own row in the main menu although a folded page's address is above theirs. */
const OWN_ROW = new Set(["/whatsapp/chats"]);

/** Whether `pathname` is one of the folded pages (or a page under one). */
export function isInMoreTools(more: MoreToolsSection[], pathname: string): boolean {
  if (OWN_ROW.has(pathname)) return false;
  return more.some((s) =>
    s.items.some((i) => pathname === i.href || pathname.startsWith(i.href + "/")),
  );
}
