// ============================================================
// Pure helpers the Sales FRONT half (leads, contacts, pipeline, tasks, notes,
// calls, site visits, communications, search) uses to apply the Customer
// Relationship Manager venue scope from src/lib/crm-venue.
//
// Every helper is a strict no-op for an UNSCOPED scope (every role except a
// venue-scoped one), so other roles' queries and writes are unchanged.
//
// A plain module, NOT "use server": it exports synchronous helpers.
// ============================================================

import type { VenueScope } from "@/lib/crm-venue/where";

/** The refusal a CRM sees when it names a venue it does not own. */
export const CRM_OUT_OF_SCOPE_VENUE = "You can only work on your own venues.";

/** The refusal when a CRM owning several (or no) venues did not pick one. */
export const CRM_PICK_A_VENUE = "Choose one of your venues.";

export type CrmVenueChoice = { ok: true; venueId: string | null } | { ok: false; error: string };

/**
 * The venue a NEW record may carry. Unscoped: whatever was given (or null),
 * untouched. Scoped: a given venue must be one of theirs; none given and they
 * own exactly one → that one; otherwise refused when `required`, else null.
 */
export function chooseCrmVenue(
  scope: VenueScope,
  requested: string | null | undefined,
  opts: { required?: boolean } = {},
): CrmVenueChoice {
  if (!scope.scoped) return { ok: true, venueId: requested || null };
  if (requested) {
    return scope.venueIds.includes(requested)
      ? { ok: true, venueId: requested }
      : { ok: false, error: CRM_OUT_OF_SCOPE_VENUE };
  }
  if (scope.venueIds.length === 1) return { ok: true, venueId: scope.venueIds[0] };
  return opts.required ? { ok: false, error: CRM_PICK_A_VENUE } : { ok: true, venueId: null };
}

/**
 * The venue a NEW LEAD may carry. Leads are open to a CRM (full lead access,
 * 16 Dec 2026), so any venue — or none — is accepted; a CRM who gives none and
 * owns exactly one venue gets that one, so their own enquiries land on their
 * "My venue leads" view. Unscoped: whatever was given (or null).
 */
export function chooseLeadVenue(scope: VenueScope, requested: string | null | undefined): string | null {
  if (requested) return requested;
  if (scope.scoped && scope.venueIds.length === 1) return scope.venueIds[0];
  return null;
}

/**
 * May this user move a record's venue from `current` to `next`? Unscoped:
 * always (null). Scoped: an unchanged value is always fine (edit forms re-send
 * every field); a change must land on one of their own venues — clearing it,
 * or moving it to someone else's venue, is refused.
 */
export function crmVenueChangeError(
  scope: VenueScope,
  current: string | null | undefined,
  next: string | null | undefined,
): string | null {
  if (!scope.scoped) return null;
  if ((current || null) === (next || null)) return null;
  if (next && scope.venueIds.includes(next)) return null;
  return CRM_OUT_OF_SCOPE_VENUE;
}

/**
 * Clamp a list filter's venue to the scope. Unscoped: unchanged. Scoped: a
 * venue outside the scope (or the "UNASSIGNED" no-venue bucket) becomes a
 * venue id that matches nothing, so the filter can only ever narrow.
 */
export function clampVenueFilter(scope: VenueScope, venueId: string | null | undefined): string | undefined {
  const v = venueId?.trim() || undefined;
  if (!scope.scoped || !v) return v;
  return scope.venueIds.includes(v) ? v : "__no_venue__";
}

/**
 * A where on a plain id column (`leadId`, `contactId`) for a scoped user,
 * given the in-scope ids; `undefined` when unscoped so callers spread it only
 * for a CRM. An empty list still yields a filter that matches nothing.
 */
export function idsIn(ids: string[] | null): { in: string[] } | undefined {
  if (ids === null) return undefined;
  return { in: ids };
}

/**
 * AND a scope fragment into a where. An empty fragment (unscoped user)
 * returns the ORIGINAL object untouched, so other roles' queries are exactly
 * what they were; a non-empty one is AND-ed (never spread, which could
 * overwrite an existing AND / OR key).
 */
export function andScope<T extends object>(where: T, scopeWhere: T | null | undefined): T {
  if (!scopeWhere || Object.keys(scopeWhere).length === 0) return where;
  return { AND: [where, scopeWhere] } as unknown as T;
}
