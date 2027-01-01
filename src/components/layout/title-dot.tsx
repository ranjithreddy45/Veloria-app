// ============================================================
// Page paths: is this a landing or list page, or one record?
// ------------------------------------------------------------
// This file used to draw the small gold full stop after a page title
// ("Leads."). The owner's design of 1 Jan 2027 has no dot, so TitleDot now
// draws nothing; it stays as an export so an older import does not break.
//
// The path rules are still used: the "Related work" line under a page
// (src/components/layout/related-work.tsx) is for landing and list pages only.
//
// Not a landing page when:
//   - a part of the path is a record id (a cuid such as "cmyag6qpy000t0eki…",
//     a number, or a uuid);
//   - the path ends in /new, /edit or /import;
//   - the page is outside the staff app (the customer, vendor and venue-owner
//     portals).
// ============================================================

/** A long run of lowercase letters and digits with both in it: a cuid ("c" + 24) or a cuid2. */
const CUID = /^(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{20,}$/;
const NUMBER = /^\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Screens where one record is being made, changed or brought in. */
const TASK_ENDINGS = new Set(["new", "edit", "import"]);
/** The portals people outside the company sign in to. */
const OUTSIDE_PREFIXES = ["/portal", "/vendor-portal", "/venue-portal"];

/** True when a path segment is a record id rather than a word. */
export function isRecordId(segment: string): boolean {
  return CUID.test(segment) || NUMBER.test(segment) || UUID.test(segment);
}

/** True for a landing or list page of the staff app: the pages that take the "Related work" line. */
export function isLandingPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.split(/[?#]/)[0];
  if (OUTSIDE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return false;
  const segments = path.split("/").filter(Boolean);
  if (segments.some(isRecordId)) return false;
  const last = segments[segments.length - 1];
  return !(last && TASK_ENDINGS.has(last));
}

/**
 * @deprecated No page title ends in a full stop any more. Always false; kept
 * so older callers still compile.
 */
export function titleTakesDot(_title: string, _pathname: string | null | undefined): boolean {
  void [_title, _pathname];
  return false;
}

/** @deprecated Draws nothing: the design has no dot after a page title. */
export function TitleDot(_props: { title: string }): null {
  void _props;
  return null;
}
