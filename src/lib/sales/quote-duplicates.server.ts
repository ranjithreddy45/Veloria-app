import "server-only";
// Server-side reads for the one-live-quotation-per-lead rule
// (lib/sales/quote-duplicates.ts). Read-only.
import { prisma } from "@/lib/prisma";
import { expandSeparateEvents, SEPARATE_EVENT_NOTE_PREFIX } from "./quote-duplicates";

const PENDING_INVOICE = "__pending__";

/** Ids (from `ids`) of quotes raised for a separate event on their lead. */
export async function separateEventQuoteIds(ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.salesQuotationTransition.findMany({
    where: { quotationId: { in: [...ids] }, fromStatus: null, note: { startsWith: SEPARATE_EVENT_NOTE_PREFIX } },
    select: { quotationId: true },
  });
  return new Set(rows.map((r) => r.quotationId));
}

/**
 * Another quotation on the same lead that already has a live invoice (or one
 * being raised right now), unless either quote belongs to a separate event.
 * Used to stop a second proforma — and a second set of receivables — for one
 * event.
 */
export async function otherInvoicedQuoteOnLead(quote: {
  id: string;
  leadId: string | null;
}): Promise<{ quoteNumber: string } | null> {
  if (!quote.leadId) return null;
  const all = await prisma.salesQuotation.findMany({
    where: { leadId: quote.leadId },
    select: { id: true, quoteNumber: true, invoiceId: true, supersededById: true, quoteGroupId: true, updatedAt: true },
  });
  const others = all.filter((o) => o.id !== quote.id && o.invoiceId);
  if (others.length === 0) return null;
  const separate = expandSeparateEvents(all, await separateEventQuoteIds(all.map((o) => o.id)));
  if (separate.has(quote.id)) return null;
  const candidates = others.filter((o) => !separate.has(o.id));
  if (candidates.length === 0) return null;
  // Same 5-minute window the invoice claim uses: an older sentinel is a crashed attempt.
  const freshPending = (o: { invoiceId: string | null; updatedAt: Date }) =>
    o.invoiceId === PENDING_INVOICE && o.updatedAt.getTime() > Date.now() - 5 * 60 * 1000;
  const realIds = candidates.map((o) => o.invoiceId).filter((i): i is string => !!i && i !== PENDING_INVOICE);
  const invoices = realIds.length
    ? await prisma.invoice.findMany({ where: { id: { in: realIds } }, select: { id: true, status: true } })
    : [];
  const liveInvoice = new Set(invoices.filter((i) => i.status !== "CANCELLED").map((i) => i.id));
  const hit = candidates.find((o) => freshPending(o) || (!!o.invoiceId && liveInvoice.has(o.invoiceId)));
  return hit ? { quoteNumber: hit.quoteNumber } : null;
}
