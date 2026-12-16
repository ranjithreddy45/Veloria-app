// ============================================================
// "Is this polymorphic entity reference inside the CRM's venues?"
// ------------------------------------------------------------
// ActivityLog, ApprovalRequest and similar rows point at their subject with a
// free-text (entityType, entityId) pair, so there is no relation to filter on.
// This resolves the pair to a venue through the shared CRM scope helpers.
//
// Always true for an unscoped viewer (every role except the venue-scoped CRM),
// so callers can use it unconditionally. Unknown entity types FAIL CLOSED
// (false): a row that cannot be tied to one of the CRM's venues stays hidden.
//
// A plain server module (not "use server").
// ============================================================

import { prisma } from "@/lib/prisma";
import {
  type VenueScope,
  bookingInScope,
  contactInScope,
  invoiceInScope,
  leadInScope,
  quotationInScope,
  venueInScope,
} from "@/lib/crm-venue/scope";

/** The entity kinds this resolver understands, keyed by the normalised name. */
export type ScopedEntityKind =
  | "lead"
  | "deal"
  | "booking"
  | "contact"
  | "invoice"
  | "payment"
  | "quotation"
  | "task";

/**
 * Normalise the many spellings logged across the app ("Lead", "lead", "LEAD",
 * "SalesQuotation", "QUOTE", ...) to one kind, or null when unknown. Pure.
 */
export function normaliseEntityKind(entityType: string | null | undefined): ScopedEntityKind | null {
  const t = (entityType ?? "").trim().toLowerCase().replace(/[\s_-]/g, "");
  switch (t) {
    case "lead":
      return "lead";
    case "deal":
      return "deal";
    case "booking":
      return "booking";
    case "contact":
    case "enquiry":
      return "contact";
    case "invoice":
      return "invoice";
    case "payment":
      return "payment";
    case "salesquotation":
    case "quotation":
    case "quote":
      return "quotation";
    case "task":
      return "task";
    default:
      return null;
  }
}

export async function entityInVenueScope(
  scope: VenueScope,
  entityType: string | null | undefined,
  entityId: string | null | undefined,
): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!entityId) return false;
  const kind = normaliseEntityKind(entityType);
  switch (kind) {
    case "lead":
      return leadInScope(scope, entityId);
    case "deal": {
      const deal = await prisma.deal.findUnique({ where: { id: entityId }, select: { leadId: true } });
      // The lead scope already covers "the deal was booked at one of my venues".
      return !!deal && leadInScope(scope, deal.leadId);
    }
    case "booking":
      return bookingInScope(scope, entityId);
    case "contact":
      return contactInScope(scope, entityId);
    case "invoice":
      return invoiceInScope(scope, entityId);
    case "payment": {
      const payment = await prisma.payment.findUnique({ where: { id: entityId }, select: { invoiceId: true } });
      return !!payment && invoiceInScope(scope, payment.invoiceId);
    }
    case "quotation": {
      // "QUOTE" approval requests and "Quotation" logs may point at either the
      // SalesQuotation or the legacy Quote (no venue: reachable via its lead).
      if (await quotationInScope(scope, entityId)) return true;
      const legacy = await prisma.quote.findUnique({ where: { id: entityId }, select: { leadId: true } });
      return !!legacy?.leadId && leadInScope(scope, legacy.leadId);
    }
    case "task": {
      const task = await prisma.task.findUnique({
        where: { id: entityId },
        select: { assigneeId: true, creatorId: true, bookingId: true, leadId: true, contactId: true },
      });
      if (!task) return false;
      if (task.assigneeId === scope.userId || task.creatorId === scope.userId) return true;
      // Tied to one of the CRM's venues through any of its links.
      if (task.bookingId && (await bookingInScope(scope, task.bookingId))) return true;
      if (task.leadId && (await leadInScope(scope, task.leadId))) return true;
      if (task.contactId && (await contactInScope(scope, task.contactId))) return true;
      return false;
    }
    default:
      return false;
  }
}

/**
 * A Document row is in the CRM's scope when the CRM uploaded it, or through its
 * most specific link: its booking, else its venue, else its contact. A
 * document with no link at all stays hidden. Always true when unscoped.
 */
export async function documentInVenueScope(
  scope: VenueScope,
  doc: {
    bookingId: string | null;
    venueId: string | null;
    contactId: string | null;
    uploadedById: string | null;
  },
): Promise<boolean> {
  if (!scope.scoped) return true;
  if (doc.uploadedById && doc.uploadedById === scope.userId) return true;
  if (doc.bookingId) return bookingInScope(scope, doc.bookingId);
  if (doc.venueId) return venueInScope(scope, doc.venueId);
  if (doc.contactId) return contactInScope(scope, doc.contactId);
  return false;
}
