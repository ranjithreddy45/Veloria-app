// ============================================================
// Lists whose filters live in the address bar (?status=…&venue=…).
// ------------------------------------------------------------
// Only the keys named here are remembered and put back. That matters: a
// query string is also how a form is pre-filled (?leadId=…, ?contactId=…) or
// a dialog opened (?new=1), and putting one of THOSE back on the next visit
// would be a bug, not a convenience. So a page is listed explicitly, with
// exactly the keys that are filters on it. Paging keys are left out on
// purpose: coming back to "page 7" of a list that has since changed is worse
// than starting at the top with the same filters.
// ============================================================

import { savedToday } from "./store";

export interface UrlFilterPage {
  /** Exact pathname of the list. */
  path: string;
  /** Query keys that are filters / view choices: remembered until cleared. */
  keys: readonly string[];
  /**
   * Query keys that are a date or a period (a created-date range, the month
   * being viewed): remembered for the rest of the day only. See savedToday().
   */
  dayKeys?: readonly string[];
}

const BD_BAR = { keys: ["emp"], dayKeys: ["range", "from", "to"] } as const;
const HR_REPORT_BAR = { keys: ["entity", "dept", "desig", "status"], dayKeys: ["from", "to"] } as const;
const YEAR_ONLY = { keys: [], dayKeys: ["year"] } as const;

export const URL_FILTER_PAGES: readonly UrlFilterPage[] = [
  // ---- Sales ---------------------------------------------------------------
  {
    path: "/leads",
    keys: [
      "scope", "team", "status", "venue", "area", "quality", "channel", "occasion", "sort", "due", "eventFrom", "eventTo",
      "q", "show", "source", "owner", "campaign", "click", "rows", "layout", "by",
    ],
    dayKeys: ["createdFrom", "createdTo", "wonFrom", "wonTo", "soldFrom", "soldTo"],
  },
  { path: "/contacts", keys: ["status", "venue", "source", "repeat"], dayKeys: ["from", "to"] },
  { path: "/calendar", keys: ["view"], dayKeys: ["month", "year"] },
  { path: "/pipeline", keys: ["team"] },
  { path: "/crm/calls", keys: ["direction", "disposition"] },
  { path: "/crm/inbox", keys: ["channel"] },
  { path: "/concierge", keys: ["view", "status"] },
  { path: "/sales/dashboard", ...BD_BAR },
  { path: "/sales/reports", ...BD_BAR },
  { path: "/sales/teams", keys: ["team", "days"] },
  // ---- Business development ------------------------------------------------
  {
    path: "/bd/leads",
    // Not "city": that dropdown writes ?city= but the list never reads it, so
    // remembering it would bring back a selected city over an unfiltered list.
    keys: ["stage", "view", "due", "exec", "status", "stMin", "stMax", "sfMin", "sfMax", "ptype", "parking", "sort"],
  },
  { path: "/bd/dashboard", ...BD_BAR },
  { path: "/bd/reports", ...BD_BAR },
  // ---- Finance ---------------------------------------------------------------
  { path: "/invoices", keys: ["q"] },
  // from/to: the dashboard's "Cash collected" links; a remembered search
  // must not narrow a list whose total is meant to equal the tile.
  { path: "/payments", keys: ["q"], dayKeys: ["from", "to"] },
  { path: "/payouts/vendor-payments", keys: ["status", "vendor", "q"], dayKeys: ["month"] },
  { path: "/finance/reports/event-profitability", keys: ["venue", "status"], dayKeys: ["from", "to"] },
  { path: "/finance/anomalies", keys: ["status"] },
  { path: "/finance/bank", keys: ["account"] },
  { path: "/finance/budgets", keys: ["budget"] },
  { path: "/finance/cash-flow", keys: ["stress"] },
  { path: "/finance/monthly", keys: [], dayKeys: ["m"] },
  { path: "/finance/reports", keys: [], dayKeys: ["fy"] },
  { path: "/finance/tax", keys: [], dayKeys: ["fy"] },
  { path: "/analytics/budget", ...YEAR_ONLY },
  // ---- People ----------------------------------------------------------------
  { path: "/people", keys: ["q", "entity", "vertical", "dept", "desig", "status", "sort", "dir"] },
  { path: "/people/analytics", keys: ["entity", "vertical"] },
  { path: "/people/org", keys: ["entity", "vertical"] },
  { path: "/people/okr", keys: ["owner"] },
  { path: "/people/leave/balances", ...YEAR_ONLY },
  { path: "/people/leave/holidays", ...YEAR_ONLY },
  { path: "/people/leave/calendar", keys: [], dayKeys: ["year", "month"] },
  { path: "/people/shifts", keys: [], dayKeys: ["week"] },
  { path: "/people/payroll/disbursement", keys: [], dayKeys: ["fy", "month"] },
  { path: "/people/reports/employee/master", ...HR_REPORT_BAR },
  { path: "/people/reports/employee/classification", ...HR_REPORT_BAR },
  { path: "/people/reports/employee/dob", ...HR_REPORT_BAR },
  { path: "/people/reports/employee/doj", ...HR_REPORT_BAR },
  { path: "/people/reports/employee/exits", ...HR_REPORT_BAR },
  { path: "/people/reports/employee/reporting", ...HR_REPORT_BAR },
  { path: "/people/reports/leave/availed", keys: [], dayKeys: ["from", "to"] },
  { path: "/people/reports/leave/allotment", ...YEAR_ONLY },
  { path: "/people/reports/leave/balance", ...YEAR_ONLY },
  { path: "/people/reports/leave/lapsed", ...YEAR_ONLY },
  { path: "/people/reports/leave/summary", ...YEAR_ONLY },
  { path: "/me/kra", keys: ["employee"] },
  { path: "/performance/kra", keys: ["employee"] },
  { path: "/staff/payroll", keys: [], dayKeys: ["month"] },
  // ---- Settings ----------------------------------------------------------------
  { path: "/settings/venue-crm", keys: [], dayKeys: ["month"] },
  { path: "/settings/integrations/whatsapp-inbound", keys: ["problems"] },
  // Deliberately NOT listed:
  //  /bookings, /bd/properties  ?status= arrives from a drill-down link and
  //    nothing on the page shows or clears it; putting it back later would be
  //    a filter the person cannot see or remove.
  //  /procurement ?bookingId, /settings/customer-content ?tab  pre-fill and
  //    section links, not filters.
];

/** Every key the page remembers, permanent and same-day together. */
export function allFilterKeys(page: UrlFilterPage): string[] {
  return [...page.keys, ...(page.dayKeys ?? [])];
}

export function urlFilterPage(pathname: string): UrlFilterPage | undefined {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  return URL_FILTER_PAGES.find((p) => p.path === clean);
}

/**
 * The filter part of a query string, as a stable string ("" when none).
 * Empty values are dropped (a bar that writes ?status= means "no status
 * filter") and keys are sorted so two orders of the same filters compare equal.
 */
export function pickFilterQuery(search: string | URLSearchParams, keys: readonly string[]): string {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const out: [string, string][] = [];
  for (const key of keys) {
    for (const value of params.getAll(key)) {
      if (value !== "") out.push([key, value]);
    }
  }
  out.sort((a, b) => (a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1));
  return new URLSearchParams(out).toString();
}

/**
 * The address to open instead of a bare list address, or null when there is
 * nothing to put back. `search` is whatever the link already carried (it may
 * hold non-filter keys, which are kept). `savedAt` is when the filters were
 * saved: dates and periods saved before today are left out.
 */
export function restoredUrl(
  pathname: string,
  search: string | URLSearchParams,
  saved: unknown,
  hash = "",
  savedAt: number = Date.now(),
  now: number = Date.now()
): string | null {
  const page = urlFilterPage(pathname);
  if (!page || typeof saved !== "string" || !saved) return null;
  const current = typeof search === "string" ? new URLSearchParams(search) : new URLSearchParams(search.toString());
  const everyKey = allFilterKeys(page);
  // An address that names any of the page's filters is the person's own
  // choice, not a bare visit. That includes a filter named with an EMPTY value
  // ("?q=" is what a search box sends when it is emptied and submitted):
  // putting the old value back there would undo a clear, and would also put
  // the same key in the address twice.
  if (namesAnyFilter(current, everyKey)) return null;
  // Only ever put back keys this page still lists; anything else in storage
  // (an older version's key, something hand-edited) is ignored.
  const wanted = savedToday(savedAt, now) ? everyKey : page.keys;
  const filters = pickFilterQuery(saved, wanted);
  if (!filters) return null;
  for (const [k, v] of new URLSearchParams(filters)) current.set(k, v);
  return `${page.path}?${current.toString()}${hash}`;
}

/** True when the address carries any of these keys, even with an empty value. */
export function namesAnyFilter(search: string | URLSearchParams, keys: readonly string[]): boolean {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  return keys.some((k) => params.has(k));
}
