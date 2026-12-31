// ============================================================
// finance-ops: the quotation an invoice was raised from. Newer invoices name
// it (`Invoice.salesQuotationId`); on older ones only the quotation names the
// invoice (`SalesQuotation.invoiceId`). Read both, or an older invoice has no
// event day and is never chased. Read-only.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

/** invoiceId → quotation id. The invoice's own link wins; else the newest quotation naming it, one with a lead first. */
export async function quoteIdsForInvoices(invoices: readonly { id: string; salesQuotationId: string | null }[], db: Db = prisma): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const missing: string[] = [];
  for (const i of invoices) {
    if (i.salesQuotationId) out.set(i.id, i.salesQuotationId);
    else missing.push(i.id);
  }
  if (!missing.length) return out;
  const quotes = await db.salesQuotation.findMany({ where: { invoiceId: { in: missing } }, orderBy: { createdAt: "desc" }, select: { id: true, invoiceId: true, leadId: true } });
  for (const q of [...quotes.filter((x) => x.leadId), ...quotes.filter((x) => !x.leadId)]) {
    if (q.invoiceId && !out.has(q.invoiceId)) out.set(q.invoiceId, q.id);
  }
  return out;
}
