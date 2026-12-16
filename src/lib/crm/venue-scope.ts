// ============================================================
// Operations-side helpers for the CRM venue scope.
// ------------------------------------------------------------
// The rules live in src/lib/crm-venue/scope.ts. This module adds the few
// shapes the operations actions need on top of it:
//
//  - Many ops models (BEO, kitchen plan, dispatch, work order, tasting,
//    support ticket, concierge thread, emergency incident, gallery item) carry
//    a PLAIN-STRING bookingId with no Prisma relation, so a list can only be
//    narrowed by an id list: `bookingId: { in: [...] }`.
//  - Single-record checks by the signed-in user, which cost nothing (no DB
//    query) for every role that is not venue-scoped.
//  - Venue-targeted notification recipients (the venue's CRM), deduped.
//
// Every helper is a no-op for unscoped users. A plain module, not "use server".
// ============================================================

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isVenueScopedRole } from "@/lib/roles";
import {
  venueScopeFor,
  bookingInScope,
  contactInScope,
  contactScopeWhere,
  crmUserIdsForVenue,
  type VenueScope,
} from "@/lib/crm-venue/scope";

export const VENUE_SCOPE_REFUSAL = "You can only work on your own venues.";

type SessionUserLike = { id?: string | null; role?: string | null } | null | undefined;

/** Is this session user limited to their allocated venues? Sync, no DB. */
export function isVenueScopedUser(user: SessionUserLike): boolean {
  return !!user && isVenueScopedRole(user.role);
}

/**
 * True when a venue-scoped user may NOT touch this booking. Always false for
 * every other role (and then no query is made).
 */
export async function bookingOutOfScope(user: SessionUserLike, bookingId: string | null | undefined): Promise<boolean> {
  if (!isVenueScopedUser(user)) return false;
  const scope = await venueScopeFor(user);
  return !(await bookingInScope(scope, bookingId));
}

/**
 * True when a venue-scoped user may NOT see a row tied to a booking and/or a
 * contact (support tickets, concierge threads). A row tied to a booking is
 * judged by that booking ONLY: a customer who enquired at the CRM's venue but
 * booked at another stays out of reach for that other venue's event. Only a
 * row with no booking falls back to its contact; a row with neither link is
 * hidden. False for every other role.
 */
export async function bookingOrContactOutOfScope(
  user: SessionUserLike,
  bookingId: string | null | undefined,
  contactId: string | null | undefined,
): Promise<boolean> {
  if (!isVenueScopedUser(user)) return false;
  const scope = await venueScopeFor(user);
  if (bookingId) return !(await bookingInScope(scope, bookingId));
  if (contactId && (await contactInScope(scope, contactId))) return false;
  return true;
}

/** Ids of every booking at the scope's venues; null when unscoped (no filter). */
export async function scopedBookingIds(scope: VenueScope): Promise<string[] | null> {
  if (!scope.scoped) return null;
  if (scope.venueIds.length === 0) return [];
  const rows = await prisma.booking.findMany({
    where: { venueId: { in: scope.venueIds } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Ids of every contact tied to the scope's venues; null when unscoped. */
export async function scopedContactIds(scope: VenueScope): Promise<string[] | null> {
  if (!scope.scoped) return null;
  const rows = await prisma.contact.findMany({ where: contactScopeWhere(scope), select: { id: true } });
  return rows.map((r) => r.id);
}

/**
 * Where-fragment for a model with a plain-string `bookingId`. `{}` when
 * unscoped. When scoped, rows with no booking (null / "") are excluded: they
 * cannot be tied to a venue, so a CRM does not see them (fail closed).
 */
export function bookingIdInWhere(ids: string[] | null): { bookingId?: { in: string[] } } {
  if (ids === null) return {};
  return { bookingId: { in: ids } };
}

/**
 * Where-fragment for a model reachable by a plain-string bookingId and/or a
 * plain-string contactId (support tickets, concierge threads). `{}` when
 * unscoped. Same rule as bookingOrContactOutOfScope: a row with a booking is
 * in scope only through that booking; the contact counts only for rows with
 * no booking (null or "").
 */
export function bookingOrContactInWhere(
  bookingIds: string[] | null,
  contactIds: string[] | null,
): {
  OR?: Array<
    | { bookingId: { in: string[] } }
    | { bookingId: null; contactId: { in: string[] } }
    | { bookingId: ""; contactId: { in: string[] } }
  >;
} {
  if (bookingIds === null && contactIds === null) return {};
  const contacts = { in: contactIds ?? [] };
  return {
    OR: [
      { bookingId: { in: bookingIds ?? [] } },
      { bookingId: null, contactId: contacts },
      { bookingId: "", contactId: contacts },
    ],
  };
}

/** Merge recipient id lists, dropping blanks and duplicates (order kept). */
export function mergeRecipientIds(...lists: Array<ReadonlyArray<string | null | undefined>>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const id of list) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * The venue's CRM user ids that are NOT already in `alreadyNotified`, so a
 * caller can append them to an existing fan-out without double notifications.
 * Never role-wide: only the CRM allocated to this venue.
 */
export async function extraCrmRecipients(
  venueId: string | null | undefined,
  alreadyNotified: ReadonlyArray<string | null | undefined>,
): Promise<string[]> {
  const crm = await crmUserIdsForVenue(venueId);
  if (crm.length === 0) return [];
  const have = new Set(alreadyNotified.filter((x): x is string => !!x));
  return mergeRecipientIds(crm).filter((id) => !have.has(id));
}

/**
 * Split a role list (e.g. an escalation rule's notifyRoles) into the
 * company-wide roles and whether a venue-scoped role was named. Pure.
 */
export function splitVenueScopedRoles(roles: ReadonlyArray<string>): { companyRoles: string[]; wantsVenueCrm: boolean } {
  const companyRoles = roles.filter((r) => !isVenueScopedRole(r));
  return { companyRoles, wantsVenueCrm: companyRoles.length !== roles.length };
}

/**
 * Recipients for a role-based fan-out about one venue's event. Company-wide
 * roles resolve exactly as a plain `role in [...]` query always did; a
 * venue-scoped role (CRM) resolves to THIS venue's CRM only, never every CRM.
 */
export async function roleRecipientIdsForVenue(
  roles: ReadonlyArray<string>,
  venueId: string | null | undefined,
): Promise<string[]> {
  if (roles.length === 0) return [];
  const { companyRoles, wantsVenueCrm } = splitVenueScopedRoles(roles);
  const [users, crm] = await Promise.all([
    companyRoles.length
      ? prisma.user.findMany({
          where: { role: { in: companyRoles as UserRole[] }, isActive: true },
          select: { id: true },
        })
      : Promise.resolve([] as Array<{ id: string }>),
    wantsVenueCrm ? crmUserIdsForVenue(venueId) : Promise.resolve([] as string[]),
  ]);
  return mergeRecipientIds(users.map((u) => u.id), crm);
}
