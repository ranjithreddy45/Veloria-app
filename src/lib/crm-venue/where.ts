// ============================================================
// Pure where-builders for the CRM venue scope (see ./scope.ts for the rules
// and the DB-backed helpers). No Prisma client import: safe to use from pure
// filter builders such as src/lib/crm/lead-filters.ts and from unit tests.
// ============================================================

import type { Prisma } from "@prisma/client";

export interface VenueScope {
  /** False for every role except venue-scoped ones: no filtering at all. */
  scoped: boolean;
  /** The allocated venues (with their child venues). Empty when scoped = nothing visible. */
  venueIds: string[];
  /** The signed-in user, so "assigned to me" rows stay visible to their owner. */
  userId: string;
}

/** Is this venue one of the scope's venues? Always true when unscoped. */
export function venueInScope(scope: VenueScope, venueId: string | null | undefined): boolean {
  if (!scope.scoped) return true;
  return !!venueId && scope.venueIds.includes(venueId);
}

/**
 * A lead is AT these venues when it names one as preferred, has a quotation for
 * one, or its deal was booked at one. Same definition as the venue-owner portal.
 */
export function leadAtVenuesWhere(venueIds: string[]): Prisma.LeadWhereInput {
  return {
    OR: [
      { preferredVenueId: { in: venueIds } },
      { salesQuotations: { some: { venueId: { in: venueIds } } } },
      { deal: { is: { booking: { is: { venueId: { in: venueIds } } } } } },
    ],
  };
}

/**
 * Leads a scoped user may SEE and work: every lead. Owner decision, 16 Dec
 * 2026: a Customer Relationship Manager has full access to leads (all venues,
 * leads with no venue, reassign and delete), like a Sales Head. Bookings,
 * invoices, payments and operations stay limited to their own venues.
 *
 * Kept as a builder (rather than deleting every call site) so the rule stays
 * in ONE place: narrowing CRMs back to their venues is a one-line change here
 * (return `venueLeadsWhere(scope)`).
 */
export function leadScopeWhere(_scope: VenueScope): Prisma.LeadWhereInput {
  return {};
}

/** True while leadScopeWhere opens every lead to a scoped user (see above). */
export const SCOPED_USERS_SEE_ALL_LEADS = true;

/**
 * "My venue leads": leads at the scope's venues, or assigned to the CRM
 * themself. Drives the CRM's default lead-list tab and their worklist counts;
 * it is a VIEW, not a visibility rule. `{}` when unscoped.
 */
export function venueLeadsWhere(scope: VenueScope): Prisma.LeadWhereInput {
  if (!scope.scoped) return {};
  return {
    OR: [
      ...(scope.userId ? [{ assignedToId: scope.userId }] : []),
      ...(scope.venueIds.length ? (leadAtVenuesWhere(scope.venueIds).OR as Prisma.LeadWhereInput[]) : []),
      // Keeps the OR non-empty, so a CRM with no venues and no id sees nothing.
      { id: "__no_lead__" },
    ],
  };
}

/** Contacts tied to the scope: enquired for, or have a lead / booking at, its venues. */
export function contactScopeWhere(scope: VenueScope): Prisma.ContactWhereInput {
  if (!scope.scoped) return {};
  const v = scope.venueIds;
  return {
    OR: [
      { enquiryVenueId: { in: v } },
      { bookings: { some: { venueId: { in: v } } } },
      { leads: { some: { AND: [{ deletedAt: null }, leadScopeWhere(scope)] } } },
      { id: "__no_contact__" },
    ],
  };
}

export function bookingScopeWhere(scope: VenueScope): Prisma.BookingWhereInput {
  if (!scope.scoped) return {};
  return { venueId: { in: scope.venueIds } };
}

/**
 * For any model with a required or optional `booking` relation (BEO, work
 * orders, event operations, guests, support tickets with a booking, ...):
 * `{ booking: bookingRelationScope(scope) }`. Rows with NO booking are then
 * excluded for a scoped user — they cannot be tied to a venue.
 */
export function bookingRelationScope(scope: VenueScope): Prisma.BookingWhereInput | undefined {
  if (!scope.scoped) return undefined;
  return { venueId: { in: scope.venueIds } };
}

/** Quotations at the scope's venues, plus venue-less quotes on the scope's leads. */
export function quotationScopeWhere(scope: VenueScope): Prisma.SalesQuotationWhereInput {
  if (!scope.scoped) return {};
  return {
    OR: [
      { venueId: { in: scope.venueIds } },
      { AND: [{ venueId: null }, { lead: { is: leadScopeWhere(scope) } }] },
    ],
  };
}
