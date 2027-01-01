// ============================================================
// Design shell — the top bar's breadcrumb (pure logic)
// ============================================================
//
// Owner's design, 1 Jan 2027: the top bar says where you are as
// "Area > Page" ("People > Directory", "Sales & leads > Leads"). The area is
// the one "All apps" files the page under and the page's name is the one the
// menu gives it, so the bar, the menu and "All apps" always agree.
//
// The design draws only pages that are in the menu. The real app also has
// pages under them (one lead, "new", "edit") and pages in no menu at all
// (notifications, a person's profile), so:
//   - a page under a menu page reads "Area > Page > Lead";
//   - a page in no menu is named from its address, the way today's bar does.
//
// Nothing here decides who may open a page. `mine` is the menu ALREADY
// filtered for the signed-in person; `everyone` (optional) is the whole menu,
// used only to NAME a page the person reached by a link. A crumb is a link
// only when the person's own menu holds that page.

import { pagesOf, type MenuArea, type MenuAreaKey } from "@/config/menu-areas";

export interface Crumb {
  label: string;
  /** Where the crumb leads; null when it is only a name (no page the person's menu holds). */
  href: string | null;
}

export interface Trail {
  /** The area "All apps" files this page under; null when the page is in no menu. */
  area: { key: MenuAreaKey; label: string; /** False when the person's own menu has no page in this area. */ mine: boolean } | null;
  /** The pages above this one, nearest last. */
  parents: Crumb[];
  /** This page's name: the last crumb, and the whole title on a phone. */
  title: string;
}

/** Names for parts of an address that do not read well when simply capitalised. */
const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  kra: "KRA",
  contacts: "Enquiry",
  pipeline: "Sales pipeline",
  "activity-log": "Activity log",
  bd: "BD CRM",
  crm: "Engagement",
  owners: "Hall owners",
  followups: "Follow-ups",
  inquiries: "Web inquiries",
  availability: "Slot availability",
  signals: "Sales signals",
  calls: "Call log",
  "email-tracking": "Email insights",
  whatsapp: "WhatsApp",
  beo: "Function sheets",
  "hr-ops": "HR",
  me: "My HR",
  fnf: "Full & final",
  sop: "SOP",
  "sop-templates": "SOP templates",
  "two-factor": "Two-step sign-in",
  "get-app": "Get the app",
  eod: "End-of-day report",
  new: "New",
  edit: "Edit",
};

/** What one record of a list is called: the crumb for an id in the address. */
const RECORD_SINGULAR: Record<string, string> = {
  leads: "Lead",
  deals: "Deal",
  owners: "Owner",
  contacts: "Contact",
  quotations: "Quotation",
  contracts: "Contract",
  properties: "Property",
  inquiries: "Inquiry",
  bookings: "Booking",
  invoices: "Invoice",
  projects: "Project",
  quotes: "Quote",
  vendors: "Vendor",
  tasks: "Task",
  payments: "Payment",
  people: "Employee",
  users: "User",
  candidates: "Candidate",
  jobs: "Job opening",
  tickets: "Ticket",
  beo: "Function sheet",
  packages: "Package",
  campaigns: "Campaign",
  accounts: "Account",
  documents: "Document",
  venues: "Venue",
};

/** A database id in an address: long, letters and digits, with at least one digit; or a plain number. */
export function isRecordId(segment: string): boolean {
  return (/^[a-z0-9_-]{16,}$/i.test(segment) && /\d/.test(segment)) || /^\d+$/.test(segment);
}

/** "site-visits" -> "Site visits". */
function humanise(segment: string): string {
  let words = segment;
  try {
    words = decodeURIComponent(segment);
  } catch {
    // A broken escape in the address: show it as typed.
  }
  words = words.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : segment;
}

/** The name of one part of an address; `before` is the part in front of it. */
export function segmentLabel(segment: string, before: string | undefined): string {
  if (isRecordId(segment)) return (before && RECORD_SINGULAR[before]) || "Details";
  if (segment === "new" && before && RECORD_SINGULAR[before]) return `New ${RECORD_SINGULAR[before]!.toLowerCase()}`;
  return SEGMENT_LABELS[segment] ?? humanise(segment);
}

interface Hit {
  area: MenuArea;
  title: string;
  href: string;
}

/** The menu page whose address is the longest match for `pathname`. */
function longestHit(areas: MenuArea[], pathname: string): Hit | null {
  let best: Hit | null = null;
  for (const area of areas) {
    for (const page of pagesOf(area)) {
      const hit = pathname === page.href || pathname.startsWith(page.href + "/");
      if (hit && (!best || page.href.length > best.href.length)) best = { area, title: page.title, href: page.href };
    }
  }
  return best;
}

/** Every page address of a menu, for "is this a real page the person can open?". */
function hrefsOf(areas: MenuArea[]): Set<string> {
  return new Set(areas.flatMap((a) => pagesOf(a).map((p) => p.href)));
}

/**
 * Where `pathname` is, as the top bar shows it.
 *
 * @param mine     the person's own menu, grouped into areas (hidden pages included, so they still have a name)
 * @param everyone the whole menu, only to name a page that is not in `mine`
 */
export function buildTrail(pathname: string, mine: MenuArea[], everyone: MenuArea[] = mine): Trail {
  const path = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return { area: null, parents: [], title: "Dashboard" };

  const myHrefs = hrefsOf(mine);
  const own = longestHit(mine, path);
  const named = longestHit(everyone, path);
  // The person's own menu wins unless the whole menu knows a closer page.
  const hit = own && (!named || own.href.length >= named.href.length) ? own : named;

  const parents: Crumb[] = [];
  let from = 0; // the first part of the address that the menu page does not cover
  let area: Trail["area"] = null;
  let title: string | null = null;

  if (hit) {
    area = { key: hit.area.key, label: hit.area.label, mine: mine.some((a) => a.key === hit.area.key) };
    from = hit.href.split("/").filter(Boolean).length;
    if (path === hit.href) title = hit.title;
    else parents.push({ label: hit.title, href: myHrefs.has(hit.href) ? hit.href : null });
  }

  if (title === null) {
    for (let i = from; i < segments.length; i++) {
      const label = segmentLabel(segments[i]!, segments[i - 1]);
      if (i === segments.length - 1) {
        title = label;
        break;
      }
      const href = "/" + segments.slice(0, i + 1).join("/");
      // A record's own page is a real page (it is the page above "edit"); any
      // other step is a link only when the person's menu holds it.
      const real = myHrefs.has(href) || (isRecordId(segments[i]!) && parents.length > 0 && parents[parents.length - 1]!.href !== null);
      parents.push({ label, href: real ? href : null });
    }
  }

  return { area, parents, title: title ?? "Dashboard" };
}

/**
 * The parents the bar has room for: the nearest `max`. The steps dropped are
 * the ones furthest from the page, which the area name already stands for.
 */
export function nearestParents(parents: Crumb[], max: number): Crumb[] {
  return max <= 0 ? [] : parents.slice(-max);
}
