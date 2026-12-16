// ============================================================
// Pure where-builders for the Sales-front models the shared
// src/lib/crm-venue/where.ts does not cover (deals, site visits). Same rules:
// `{}` for an UNSCOPED scope, fail closed for a scoped one.
// ============================================================

import type { Prisma } from "@prisma/client";
import { type VenueScope, leadScopeWhere, SCOPED_USERS_SEE_ALL_LEADS } from "@/lib/crm-venue/where";

/** Deals a scoped user may see: on a lead they may see, booked at their venue, or assigned to them. */
export function dealScopeWhere(scope: VenueScope): Prisma.DealWhereInput {
  if (!scope.scoped) return {};
  return {
    OR: [
      { lead: { is: leadScopeWhere(scope) } },
      { booking: { is: { venueId: { in: scope.venueIds } } } },
      ...(scope.userId ? [{ assignedToId: scope.userId }] : []),
    ],
  };
}

/**
 * Site visits a scoped user may see: at one of their venues, hosted by them,
 * or — when the visit names no venue — on a lead they may see (ids resolved by
 * the caller, since SiteVisitBooking.leadId is a plain column).
 */
export function siteVisitScopeWhere(
  scope: VenueScope,
  visibleLeadIds: string[] | null,
): Prisma.SiteVisitBookingWhereInput {
  if (!scope.scoped) return {};
  return {
    OR: [
      { venueId: { in: scope.venueIds } },
      ...(scope.userId ? [{ assignedToId: scope.userId }] : []),
      // null visibleLeadIds while every lead is open to them: any venue-less visit on a lead.
      ...(visibleLeadIds === null && SCOPED_USERS_SEE_ALL_LEADS
        ? [{ AND: [{ venueId: null }, { leadId: { not: null } }] }]
        : visibleLeadIds && visibleLeadIds.length
          ? [{ AND: [{ venueId: null }, { leadId: { in: visibleLeadIds } }] }]
          : []),
    ],
  };
}
