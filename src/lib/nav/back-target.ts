import { sidebarNavigation, type NavItem } from "@/config/navigation";
import { APP_ROUTES } from "@/lib/nav/app-routes";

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

/** A record id in a URL (cuid / uuid / long id with a digit), as the breadcrumb treats it. */
export function isRecordId(segment: string): boolean {
  return /^[a-z0-9-]{16,}$/i.test(segment) && /\d/.test(segment);
}

/** A form page: a "new" or "edit" leaf. Back skips these once they are behind you. */
export function isFormPage(pathname: string): boolean {
  return /\/(new|edit)$/.test(stripQuery(pathname));
}

const ROUTE_RES: RegExp[] = APP_ROUTES.map(
  (r) => new RegExp("^" + r.replace(/\[\[?\.\.\.[^\]]+\]?\]/g, ".+").replace(/\[[^\]]+\]/g, "[^/]+") + "$")
);

/** Is there a page at this path (static or dynamic route)? */
export function pageExists(path: string): boolean {
  return ROUTE_RES.some((re) => re.test(path));
}

/**
 * The page "up" from here, for someone who arrived from outside: the nearest
 * page above this one that exists and isn't a form.
 *   /leads/X → /leads · /bookings/X/day-of → /bookings/X · /leads/X/edit → /leads/X
 *   /pricing/X/edit → /pricing (there is no /pricing/X page) · nothing → /dashboard
 */
export function parentHref(pathname: string, exists: (p: string) => boolean = pageExists): string {
  const segs = stripQuery(pathname).split("/").filter(Boolean);
  for (let n = segs.length - 1; n >= 1; n--) {
    const cand = "/" + segs.slice(0, n).join("/");
    if (!isFormPage(cand) && exists(cand)) return cand;
  }
  return "/dashboard";
}

// ---- In-app history -------------------------------------------------------
//
// A copy of this tab's history inside the app: the pages (by path) and where
// we are in them. A normal navigation drops anything "ahead" and adds a page;
// a browser back/forward (popstate) moves the pointer to the matching
// neighbour. Query-only changes (filters) aren't tracked: they never change
// which PAGE is behind you, and router.back() still restores them.
//
// Kept in memory, not in sessionStorage: a tab opened from a link (Chrome
// copies sessionStorage into it) or a reload must NOT believe it has in-app
// history. A full reload starts empty, which is exactly "arrived from outside".

let entries: string[] = [];
let ptr = -1;
let popPending = false;

/** Call from a window "popstate" listener (browser back/forward). */
export function notePopState(locationPathname: string): void {
  // A popstate that stays on the same page (a filter step) moves nothing here.
  if (stripQuery(locationPathname) !== entries[ptr]) popPending = true;
}

/** Record the page the user is now on. Call on every route (pathname) change. */
export function recordVisit(pathname: string): void {
  const path = stripQuery(pathname);
  if (entries[ptr] === path) {
    popPending = false;
    return;
  }
  if (popPending) {
    popPending = false;
    // Back usually; a multi-step jump (history.go(-n)) or forward is possible.
    for (let j = ptr - 1; j >= 0; j--) {
      if (entries[j] === path) {
        ptr = j;
        return;
      }
    }
    for (let j = ptr + 1; j < entries.length; j++) {
      if (entries[j] === path) {
        ptr = j;
        return;
      }
    }
    // Jumped somewhere we can't place: start over from here.
    entries = [path];
    ptr = 0;
    return;
  }
  entries = entries.slice(0, ptr + 1);
  entries.push(path);
  ptr = entries.length - 1;
  if (entries.length > 50) {
    entries.shift();
    ptr--;
  }
}

/**
 * How many steps back to the page Back should land on: the nearest earlier
 * page that is neither this same page nor a form you already left (Save after
 * Edit returns to the record, so the edit form sits behind it). 0 = nothing
 * in-app to go back to.
 */
export function stepsBack(): number {
  const here = entries[ptr];
  for (let j = ptr - 1; j >= 0; j--) {
    if (entries[j] !== here && !isFormPage(entries[j])) return ptr - j;
  }
  return 0;
}

/** Is there an earlier page in this tab, inside the app, to go back to? */
export function hasInAppPrevious(): boolean {
  return stepsBack() > 0;
}

/** Test hook. */
export function resetVisits(): void {
  entries = [];
  ptr = -1;
  popPending = false;
}
