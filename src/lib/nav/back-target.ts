import { sidebarNavigation, type NavItem } from "@/config/navigation";

// ============================================================
// Where the header's Back arrow goes.
//
// The CRM had no Back control of its own: it leaned on the browser's button and
// a tiny breadcrumb that is hidden below tablet width. In the phone app (the
// site full-screen, no browser bar) and from a home-screen shortcut, a person
// who opened a lead had no way back except the side menu, which also lost the
// list's filters.
//
// Rules (owner, 30 Nov 2026):
//   - Sidebar pages (Dashboard, Leads, Bookings, …) are starting points: no
//     arrow there, the sidebar already gets you between them.
//   - Anywhere deeper, the arrow goes back to exactly where you came from
//     inside the app (same filters, same scroll), via the browser history.
//   - Arrived from outside (a link in an email, WhatsApp or a notification,
//     or after a reload), there is no in-app page to go back to: it goes to
//     the parent page instead (a lead → Leads).
//
// Plain module (no "use client"): pure functions, unit-tested.
// ============================================================

function collectHrefs(items: NavItem[], out: Set<string>): Set<string> {
  for (const i of items) {
    if (i.href) out.add(stripQuery(i.href));
    if (i.children) collectHrefs(i.children, out);
  }
  return out;
}

function stripQuery(href: string): string {
  const q = href.search(/[?#]/);
  const path = q === -1 ? href : href.slice(0, q);
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** Every page the sidebar links to (permissions ignored: this is about shape, not access). */
export const SIDEBAR_HREFS: ReadonlySet<string> = collectHrefs(sidebarNavigation, new Set());

/** A sidebar page, or a single-segment page: a starting point with no Back arrow. */
export function isStartingPage(pathname: string, sidebar: ReadonlySet<string> = SIDEBAR_HREFS): boolean {
  const path = stripQuery(pathname);
  if (sidebar.has(path)) return true;
  return path.split("/").filter(Boolean).length <= 1;
}

/**
 * The page "up" from here: the nearest sidebar page this path sits under
 * (/leads/abc → /leads, /people/payroll/runs/7 → /people/payroll), else the
 * first segment, else the dashboard.
 */
export function parentHref(pathname: string, sidebar: ReadonlySet<string> = SIDEBAR_HREFS): string {
  const path = stripQuery(pathname);
  let best: string | null = null;
  for (const href of sidebar) {
    if (href !== "/" && path !== href && path.startsWith(href + "/") && (!best || href.length > best.length)) {
      best = href;
    }
  }
  if (best) return best;
  const first = path.split("/").filter(Boolean)[0];
  return first && `/${first}` !== path ? `/${first}` : "/dashboard";
}

// ---- In-app history -------------------------------------------------------
//
// Kept in memory, not in sessionStorage: a tab opened from a link (Chrome
// copies sessionStorage into it) or a reload must NOT believe it has in-app
// history, or "Back" would leave the app or do nothing. Client-side navigation
// keeps this module alive; a full reload starts it empty, which is exactly
// "arrived from outside".

const stack: string[] = [];

/** Record the page the user is now on. Call on every route change. */
export function recordVisit(pathname: string): void {
  const path = stripQuery(pathname);
  if (stack.length >= 2 && stack[stack.length - 2] === path) {
    stack.pop(); // went back one step (our arrow or the browser's)
  } else if (stack[stack.length - 1] !== path) {
    stack.push(path);
    if (stack.length > 50) stack.shift();
  }
}

/** Is there an earlier page in this tab, inside the app, to go back to? */
export function hasInAppPrevious(): boolean {
  return stack.length >= 2;
}

/** Test hook. */
export function resetVisits(): void {
  stack.length = 0;
}
