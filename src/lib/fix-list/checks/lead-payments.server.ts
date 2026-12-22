// ============================================================
// Which leads have a recorded payment, and when the first one came in.
// Payment rule as in the targets, the sales race and the 7 PM report
// (src/lib/crm/advances.server.ts): a COMPLETED payment of more than ₹0 on an
// invoice that is not cancelled or refunded.
//
// Invoice → lead, wider than advances.server.ts (which only follows the
// quotation), so a Won lead paid on a booking or hold invoice is not reported
// as "Won, no payment":
//   1. the quotation it was raised from (SalesQuotation.invoiceId or
//      Invoice.salesQuotationId), newest first;
//   2. its booking (Invoice.bookingId): the quotations on that booking
//      (SalesQuotation.bookingId), then the lead of the booking's deal
//      (Booking.deal.leadId) — the two paths lead-journey.server.ts uses to
//      find a lead's live booking;
//   3. the website hold it was raised for (PublicHold.invoiceId → leadId).
// Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { firstPaidAt } from "@/lib/crm/advances";

export interface InvoiceRef {
  id: string;
  salesQuotationId: string | null;
  bookingId: string | null;
}

/**
 * invoiceId → every lead it belongs to, most direct link first (see the header
 * for the order). Invoices with no lead are absent. Three queries in all.
 */
export async function invoiceLeadIds(invoices: readonly InvoiceRef[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!invoices.length) return out;
  const invoiceIds = invoices.map((i) => i.id);
  const quoteIds = [...new Set(invoices.flatMap((i) => i.salesQuotationId ?? []))];
  const bookingIds = [...new Set(invoices.flatMap((i) => i.bookingId ?? []))];

  const [quotes, bookings, holds] = await Promise.all([
    prisma.salesQuotation.findMany({
      where: {
        leadId: { not: null },
        OR: [
          { invoiceId: { in: invoiceIds } },
          ...(quoteIds.length ? [{ id: { in: quoteIds } }] : []),
          ...(bookingIds.length ? [{ bookingId: { in: bookingIds } }] : []),
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, invoiceId: true, bookingId: true, leadId: true },
    }),
    bookingIds.length
      ? prisma.booking.findMany({ where: { id: { in: bookingIds } }, select: { id: true, deal: { select: { leadId: true } } } })
      : Promise.resolve([] as { id: string; deal: { leadId: string } | null }[]),
    prisma.publicHold.findMany({
      where: { invoiceId: { in: invoiceIds }, leadId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { invoiceId: true, leadId: true },
    }),
  ]);
  const dealLead = new Map(bookings.flatMap((b) => (b.deal?.leadId ? [[b.id, b.deal.leadId] as const] : [])));

  for (const i of invoices) {
    const ids: string[] = [];
    const add = (id: string | null | undefined) => {
      if (id && !ids.includes(id)) ids.push(id);
    };
    for (const q of quotes) if (q.invoiceId === i.id || q.id === i.salesQuotationId) add(q.leadId);
    if (i.bookingId) {
      for (const q of quotes) if (q.bookingId === i.bookingId) add(q.leadId);
      add(dealLead.get(i.bookingId));
    }
    for (const h of holds) if (h.invoiceId === i.id) add(h.leadId);
    if (ids.length) out.set(i.id, ids);
  }
  return out;
}

/** leadId → when that lead first paid anything, on any of its invoices. */
export async function leadsWithPayment(): Promise<Map<string, Date>> {
  const invoices = await prisma.invoice.findMany({
    where: {
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      payments: { some: { status: "COMPLETED", amount: { gt: 0 } } },
    },
    select: {
      id: true,
      salesQuotationId: true,
      bookingId: true,
      payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } },
    },
  });
  const out = new Map<string, Date>();
  if (!invoices.length) return out;
  const links = await invoiceLeadIds(invoices);
  for (const i of invoices) {
    const first = firstPaidAt(i.payments);
    if (!first) continue;
    for (const leadId of links.get(i.id) ?? []) {
      const had = out.get(leadId);
      if (!had || first < had) out.set(leadId, first);
    }
  }
  return out;
}

export interface InvoiceLead {
  leadId: string;
  assignedToId: string | null;
  deletedAt: Date | null;
  contactId: string;
}

/**
 * The lead each invoice was raised for: the most direct link (invoiceLeadIds
 * order; for the quotation path the newest quotation, as in
 * advances.server.ts), with what the checks need to know about it.
 */
export async function invoiceLeads(invoices: readonly InvoiceRef[]): Promise<Map<string, InvoiceLead>> {
  const out = new Map<string, InvoiceLead>();
  const links = await invoiceLeadIds(invoices);
  if (!links.size) return out;
  const primary = [...new Set([...links.values()].map((ids) => ids[0]))];
  const leads = await prisma.lead.findMany({
    where: { id: { in: primary } },
    select: { id: true, assignedToId: true, deletedAt: true, contactId: true },
  });
  const byId = new Map(leads.map((l) => [l.id, l]));
  for (const [invoiceId, ids] of links) {
    const l = byId.get(ids[0]);
    if (l) out.set(invoiceId, { leadId: l.id, assignedToId: l.assignedToId, deletedAt: l.deletedAt, contactId: l.contactId });
  }
  return out;
}
