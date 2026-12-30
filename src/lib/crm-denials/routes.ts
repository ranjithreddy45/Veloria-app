// ============================================================
// Company-wide pages a venue-scoped role (the Customer Relationship Manager)
// must not open, even though it holds the permission the route is gated on
// (dashboard:read, leads:read, bookings:read, pricing:read).
// ------------------------------------------------------------
// Every page here shows figures or customer rows for ALL venues (company
// revenue, every rep's pipeline, every venue's bookings), so it is refused
// outright instead of being filtered. The CRM's own venue home is /dashboard.
//
// Edge-safe (no Prisma, no Node APIs): middleware imports it. A no-op for
// every role that is not venue-scoped. The server actions behind these pages
// refuse the CRM as well; this list only keeps the pages from opening.
// ============================================================

import { isVenueScopedRole } from "@/lib/roles";

/** Denied with every sub-path ("/analytics" also denies "/analytics/budget"). */
const DENIED_PREFIXES = [
  "/sales/dashboard", // company sales dashboard: revenue, advance, per-rep figures
  "/sales/reports", // same engine, report form
  "/sales/sprint", // the month's race and every salesperson's figures (its pages refuse the CRM too)
  "/sales/teams", // every sales team's pipeline
  "/analytics", // BI, budgets and forecasts (/analytics/budget, /analytics/forecast, ...)
  "/reports", // company reports, GST report, any client's ledger
  "/quality", // company quality cockpit
  "/marketing", // spend and attribution
  "/pricing/demand", // demand calendar + hot dates (bookings per day, all venues)
  "/concierge", // customer-app inbox for every booking
  "/admin/draw", // Guest Draw register (every entrant's contact details)
  "/approvals", // company approval queue and history
  "/collections", // money owed and collected across every venue and salesperson
  "/settings", // company configuration (personal pages allowed below)
] as const;

/**
 * Denied only at this exact path; sub-paths stay open. Empty today: /performance
 * stays open because its loaders (performance.actions) scope or refuse the CRM
 * themselves, and the page carries the CRM's own target wallet.
 */
const DENIED_EXACT: readonly string[] = [];

/**
 * Personal pages under a denied prefix: they only read and write the signed-in
 * user's own settings.
 */
const ALLOWED_PREFIXES = [
  "/settings/notifications", // own notification switches
  "/settings/security", // own two-factor sign-in
  "/settings/rep-availability", // own away/available status for lead routing
] as const;

function underPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

/** Is this page path refused for a venue-scoped role? Pure; role-independent. */
export function isCompanyWidePath(pathname: string): boolean {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (ALLOWED_PREFIXES.some((p) => underPrefix(path, p))) return false;
  if (DENIED_EXACT.includes(path)) return true;
  return DENIED_PREFIXES.some((p) => underPrefix(path, p));
}

/**
 * True when this user must be sent back to their home instead of opening the
 * page. Always false for roles that are not venue-scoped.
 */
export function isDeniedForVenueScopedRole(role: string | null | undefined, pathname: string): boolean {
  return isVenueScopedRole(role) && isCompanyWidePath(pathname);
}
