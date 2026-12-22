// ============================================================
// Which leads have a recorded payment, and when the first one came in.
// Same rule as the targets, the sales race and the 7 PM report
// (src/lib/crm/advances.server.ts): a COMPLETED payment of more than ₹0 on an
// invoice that is not cancelled or refunded, linked to the lead through the
// quotation it was raised from (SalesQuotation.invoiceId or
// Invoice.salesQuotationId). Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { firstPaidAt } from "@/lib/crm/advances";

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
      payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } },
    },
  });
  const out = new Map<string, Date>();
  if (!invoices.length) return out;
  const quotes = await prisma.salesQuotation.findMany({
    where: {
      leadId: { not: null },
      OR: [{ invoiceId: { in: invoices.map((i) => i.id) } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }],
    },
    select: { id: true, invoiceId: true, leadId: true },
  });
  for (const i of invoices) {
    const first = firstPaidAt(i.payments);
    if (!first) continue;
    for (const q of quotes) {
      if (!q.leadId || (q.invoiceId !== i.id && q.id !== i.salesQuotationId)) continue;
      const had = out.get(q.leadId);
      if (!had || first < had) out.set(q.leadId, first);
    }
  }
  return out;
}

/**
 * The lead each invoice was raised for (newest quotation with a lead wins, as
 * in advances.server.ts), with what the checks need to know about it.
 */
export async function invoiceLeads(invoices: readonly { id: string; salesQuotationId: string | null }[]) {
  const out = new Map<string, { leadId: string; assignedToId: string | null; deletedAt: Date | null; lastTouchedAt: Date | null; lastModifiedAt: Date | null }>();
  if (!invoices.length) return out;
  const quotes = await prisma.salesQuotation.findMany({
    where: {
      leadId: { not: null },
      OR: [{ invoiceId: { in: invoices.map((i) => i.id) } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }],
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      invoiceId: true,
      leadId: true,
      lead: { select: { assignedToId: true, deletedAt: true, lastTouchedAt: true, lastModifiedAt: true } },
    },
  });
  for (const i of invoices) {
    const q = quotes.find((x) => x.lead && (x.invoiceId === i.id || x.id === i.salesQuotationId));
    if (q?.leadId && q.lead) out.set(i.id, { leadId: q.leadId, ...q.lead });
  }
  return out;
}
