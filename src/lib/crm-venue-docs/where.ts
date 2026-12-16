// ============================================================
// Venue scope for the polymorphic Document table (CRM role).
// ------------------------------------------------------------
// Document carries plain id columns (bookingId / contactId / venueId) and no
// relations, so the list filter is built from id lists. It mirrors
// documentInVenueScope (src/lib/crm-denials/entity-scope.ts) exactly: the
// uploader always sees their own; otherwise the MOST SPECIFIC link decides —
// the booking when there is one, else the venue, else the contact. A document
// with no link at all is hidden from a CRM (fail closed).
//
// Unscoped users (every other role): `{}` / no checks, so their queries and
// writes are exactly what they were.
// ============================================================

import type { Prisma } from "@prisma/client";
import { type VenueScope, bookingInScope, contactInScope, venueInScope } from "@/lib/crm-venue/scope";
import { scopedBookingIds, scopedContactIds } from "@/lib/crm/venue-scope";

/** Pure builder, given the scope's booking and contact ids. `{}` when unscoped. */
export function documentScopeWhereFromIds(
  scope: VenueScope,
  bookingIds: string[],
  contactIds: string[],
): Prisma.DocumentWhereInput {
  if (!scope.scoped) return {};
  return {
    OR: [
      ...(scope.userId ? [{ uploadedById: scope.userId }] : []),
      { bookingId: { in: bookingIds } },
      { AND: [{ bookingId: null }, { venueId: { in: scope.venueIds } }] },
      { AND: [{ bookingId: null }, { venueId: null }, { contactId: { in: contactIds } }] },
    ],
  };
}

/** Documents a scoped user may list. `{}` when unscoped (no query is made). */
export async function documentScopeWhere(scope: VenueScope): Promise<Prisma.DocumentWhereInput> {
  if (!scope.scoped) return {};
  const [bookingIds, contactIds] = await Promise.all([scopedBookingIds(scope), scopedContactIds(scope)]);
  return documentScopeWhereFromIds(scope, bookingIds ?? [], contactIds ?? []);
}

/**
 * May a scoped user attach a NEW document to these links? Every link given
 * must be in scope (a CRM cannot file a document on another venue's booking,
 * contact or venue). Always null (allowed) when unscoped.
 */
export async function documentLinksError(
  scope: VenueScope,
  links: { bookingId?: string | null; contactId?: string | null; venueId?: string | null },
): Promise<string | null> {
  if (!scope.scoped) return null;
  if (links.bookingId && !(await bookingInScope(scope, links.bookingId))) return "Booking not found";
  if (links.contactId && !(await contactInScope(scope, links.contactId))) return "Contact not found";
  if (links.venueId && !venueInScope(scope, links.venueId)) return "You can only work on your own venues.";
  return null;
}
