// ============================================================
// Venue scope for the Customer Relationship Manager role.
// ------------------------------------------------------------
// A CRM (role CUSTOMER_RELATIONSHIP_MANAGER) works Sales and Operations for
// the venues allocated to them in VenueCrmAssignment, and nothing else. Every
// loader, action and API route a CRM can reach narrows its query with one of
// the where-builders below, so the rule lives in ONE place.
//
// Rules of use:
//  - Resolve the scope per request with `venueScopeFor(user)`. Never put venue
//    ids in the session cookie (header-size incident, and they would go stale
//    until the next sign-in).
//  - An UNSCOPED scope (every other role) yields `{}` — no filter — so the
//    existing company-wide behaviour of other roles is untouched.
//  - A scoped user with NO venues allocated sees nothing (`venueIds: []`
//    matches no row). Fail closed, never open.
//  - Single-record loaders: check with the `*InScope` helpers and answer "not
//    found" on refusal, exactly like canViewLead refusals.
//
// A plain module, NOT "use server": it exports synchronous builders.
// ============================================================

import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isVenueScopedRole } from "@/lib/roles";
import {
  type VenueScope,
  leadScopeWhere,
  contactScopeWhere,
  quotationScopeWhere,
} from "./where";

export * from "./where";

const UNSCOPED_USER = "";

/** The venues a CRM owns, plus any child venues of those. Cached per request. */
export const getCrmVenueIds = cache(async (userId: string): Promise<string[]> => {
  if (!userId) return [];
  const rows = await prisma.venueCrmAssignment.findMany({ where: { userId }, select: { venueId: true } });
  const ids = rows.map((r) => r.venueId);
  if (ids.length === 0) return [];
  const children = await prisma.venue.findMany({
    where: { parentVenueId: { in: ids } },
    select: { id: true },
  });
  return [...new Set([...ids, ...children.map((c) => c.id)])];
});

/** The scope for this user. Pass the session user ({ id, role }). */
export async function venueScopeFor(user: { id?: string | null; role?: string | null } | null | undefined): Promise<VenueScope> {
  const userId = user?.id ?? UNSCOPED_USER;
  if (!user || !isVenueScopedRole(user.role)) return { scoped: false, venueIds: [], userId };
  return { scoped: true, venueIds: await getCrmVenueIds(userId), userId };
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export async function leadInScope(scope: VenueScope, leadId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!leadId) return false;
  const n = await prisma.lead.count({ where: { AND: [{ id: leadId }, leadScopeWhere(scope)] } });
  return n > 0;
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

export async function contactInScope(scope: VenueScope, contactId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!contactId) return false;
  const n = await prisma.contact.count({ where: { AND: [{ id: contactId }, contactScopeWhere(scope)] } });
  return n > 0;
}

// ---------------------------------------------------------------------------
// Bookings and everything hanging off a booking (ops)
// ---------------------------------------------------------------------------

export async function bookingInScope(scope: VenueScope, bookingId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!bookingId) return false;
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { venueId: true } });
  return !!b && scope.venueIds.includes(b.venueId);
}

// ---------------------------------------------------------------------------
// Quotations
// ---------------------------------------------------------------------------

export async function quotationInScope(scope: VenueScope, quotationId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!quotationId) return false;
  const n = await prisma.salesQuotation.count({ where: { AND: [{ id: quotationId }, quotationScopeWhere(scope)] } });
  return n > 0;
}

// ---------------------------------------------------------------------------
// Invoices and payments
// ---------------------------------------------------------------------------

/**
 * Invoices reach a venue three ways: their booking, the SalesQuotation they
 * were raised from (a plain-string ref, so the ids are fetched first), or a
 * customer-configurator draft for the venue. Async because of that pre-fetch.
 */
export async function invoiceScopeWhere(scope: VenueScope): Promise<Prisma.InvoiceWhereInput> {
  if (!scope.scoped) return {};
  const v = scope.venueIds;
  if (v.length === 0) return { id: "__no_invoice__" };
  const [quotes, drafts] = await Promise.all([
    prisma.salesQuotation.findMany({ where: { venueId: { in: v } }, select: { id: true, invoiceId: true } }),
    prisma.publicQuoteDraft.findMany({ where: { venueId: { in: v }, invoiceId: { not: null } }, select: { invoiceId: true } }),
  ]);
  const quoteIds = quotes.map((q) => q.id);
  const invoiceIds = [
    ...quotes.flatMap((q) => (q.invoiceId ? [q.invoiceId] : [])),
    ...drafts.flatMap((d) => (d.invoiceId ? [d.invoiceId] : [])),
  ];
  return {
    OR: [
      { booking: { is: { venueId: { in: v } } } },
      ...(quoteIds.length ? [{ salesQuotationId: { in: quoteIds } }] : []),
      ...(invoiceIds.length ? [{ id: { in: invoiceIds } }] : []),
    ],
  };
}

export async function invoiceInScope(scope: VenueScope, invoiceId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!invoiceId) return false;
  const n = await prisma.invoice.count({ where: { AND: [{ id: invoiceId }, await invoiceScopeWhere(scope)] } });
  return n > 0;
}

/**
 * The ONE venue each invoice belongs to, for attribution (targets, venue
 * reminders): its booking's venue first, then the quotation it was raised
 * from (Invoice.salesQuotationId), then a quotation or configurator draft that
 * points at it (invoiceId). Same links as invoiceScopeWhere, but each invoice
 * resolves to a single venue so nothing is counted at two venues. Invoices
 * with no link map to null.
 */
export async function invoiceVenueIds(invoiceIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const ids = [...new Set(invoiceIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const invoices = await prisma.invoice.findMany({
    where: { id: { in: ids } },
    select: { id: true, salesQuotationId: true, booking: { select: { venueId: true } } },
  });
  const quoteIds = [...new Set(invoices.flatMap((i) => (i.salesQuotationId ? [i.salesQuotationId] : [])))];
  const [byQuoteId, byQuoteInvoice, byDraftInvoice] = await Promise.all([
    quoteIds.length
      ? prisma.salesQuotation.findMany({ where: { id: { in: quoteIds } }, select: { id: true, venueId: true } })
      : Promise.resolve([]),
    prisma.salesQuotation.findMany({ where: { invoiceId: { in: ids } }, select: { invoiceId: true, venueId: true } }),
    prisma.publicQuoteDraft.findMany({ where: { invoiceId: { in: ids } }, select: { invoiceId: true, venueId: true } }),
  ]);
  const quoteVenue = new Map(byQuoteId.map((q) => [q.id, q.venueId]));
  const viaQuote = new Map(byQuoteInvoice.filter((q) => q.venueId).map((q) => [q.invoiceId!, q.venueId]));
  const viaDraft = new Map(byDraftInvoice.filter((d) => d.venueId).map((d) => [d.invoiceId!, d.venueId]));
  for (const inv of invoices) {
    out.set(
      inv.id,
      inv.booking?.venueId ??
        (inv.salesQuotationId ? quoteVenue.get(inv.salesQuotationId) ?? null : null) ??
        viaQuote.get(inv.id) ??
        viaDraft.get(inv.id) ??
        null,
    );
  }
  return out;
}

export async function paymentScopeWhere(scope: VenueScope): Promise<Prisma.PaymentWhereInput> {
  if (!scope.scoped) return {};
  return { invoice: { is: await invoiceScopeWhere(scope) } };
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

/** The CRM user(s) who own this venue — for venue-targeted notifications. */
export async function crmUserIdsForVenue(venueId: string | null | undefined): Promise<string[]> {
  if (!venueId) return [];
  const rows = await prisma.venueCrmAssignment.findMany({
    where: { venueId, user: { isActive: true } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}
