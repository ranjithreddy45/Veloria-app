// ============================================================
// Small pure helpers the Sales back half (quotes, bookings, invoices,
// payments, contracts) uses to apply the CRM venue scope from
// src/lib/crm-venue. Every helper is a strict no-op for an UNSCOPED scope
// (every role except CUSTOMER_RELATIONSHIP_MANAGER), so other roles' queries
// and writes are byte-for-byte what they were.
//
// A plain module, NOT "use server": it exports synchronous helpers.
// ============================================================

import type { Prisma } from "@prisma/client";
import type { VenueScope } from "@/lib/crm-venue/where";

/** The refusal a CRM sees when it names a venue it does not own. */
export const OUT_OF_SCOPE_VENUE = "You can only work on your own venues.";

/** The refusal when a CRM owning several venues did not pick one. */
export const PICK_A_VENUE = "Choose one of your venues.";

function isEmptyWhere(w: object | undefined | null): boolean {
  return !w || Object.keys(w).length === 0;
}

/**
 * AND a scope fragment into an existing where. When the fragment is empty
 * (unscoped user) the ORIGINAL object is returned untouched, so the query
 * other roles run does not change at all.
 */
export function withScope<T extends object>(where: T, scopeWhere: T | undefined | null): T {
  if (isEmptyWhere(scopeWhere)) return where;
  if (isEmptyWhere(where)) return scopeWhere as T;
  return { AND: [where, scopeWhere] } as unknown as T;
}

export type ScopedVenueResult =
  | { ok: true; venueId: string | null | undefined }
  | { ok: false; error: string };

/**
 * The venue a write may use. Unscoped: the given venue, untouched (may be
 * empty). Scoped: the given venue must be one of theirs; when none is given
 * and they own exactly one, it is defaulted; otherwise refused when
 * `required`, or passed through empty when not.
 */
export function resolveScopedVenue(
  scope: VenueScope,
  venueId: string | null | undefined,
  opts: { required?: boolean } = {},
): ScopedVenueResult {
  if (!scope.scoped) return { ok: true, venueId };
  if (venueId) {
    return scope.venueIds.includes(venueId) ? { ok: true, venueId } : { ok: false, error: OUT_OF_SCOPE_VENUE };
  }
  if (scope.venueIds.length === 1) return { ok: true, venueId: scope.venueIds[0] };
  if (opts.required) {
    return { ok: false, error: scope.venueIds.length === 0 ? OUT_OF_SCOPE_VENUE : PICK_A_VENUE };
  }
  return { ok: true, venueId };
}

/**
 * Narrow a caller-supplied venue filter to the scope. Unscoped: unchanged.
 * Scoped: a venue outside the scope matches nothing; no venue means "all of
 * mine". Returns a value for a `venueId` where field.
 */
export function scopedVenueFilter(
  scope: VenueScope,
  venueId: string | null | undefined,
): string | { in: string[] } | undefined {
  if (!scope.scoped) return venueId || undefined;
  if (venueId) return scope.venueIds.includes(venueId) ? venueId : { in: [] };
  return { in: scope.venueIds };
}

/**
 * Contracts reach a venue only through their booking (Contract has no lead
 * link), so a scoped user never sees a booking-less contract. `{}` unscoped.
 */
export function contractScopeWhere(scope: VenueScope): Prisma.ContractWhereInput {
  if (!scope.scoped) return {};
  return { booking: { is: { venueId: { in: scope.venueIds } } } };
}
