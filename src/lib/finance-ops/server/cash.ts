// ============================================================
// finance-ops: the cash limit (spec §7). Cash already received for one
// customer's event: completed CASH receipts on this invoice and on every
// invoice of the same booking or quotation. Read-only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { cashLimitRefusal } from "@/lib/finance-ops/chase";
import { quoteIdsForInvoices } from "./invoice-quote";

export async function cashSoFarForEvent(invoiceId: string): Promise<number> {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, bookingId: true, salesQuotationId: true } });
  if (!inv) return 0;
  const or: { id?: string; bookingId?: string; salesQuotationId?: string }[] = [{ id: invoiceId }];
  if (inv.bookingId) or.push({ bookingId: inv.bookingId });
  const quoteId = (await quoteIdsForInvoices([inv])).get(inv.id);
  if (quoteId) {
    or.push({ salesQuotationId: quoteId });
    const quote = await prisma.salesQuotation.findUnique({ where: { id: quoteId }, select: { invoiceId: true } });
    if (quote?.invoiceId) or.push({ id: quote.invoiceId });
  }
  const agg = await prisma.payment.aggregate({ where: { status: "COMPLETED", method: "CASH", invoice: { OR: or } }, _sum: { amount: true } });
  return Number(agg._sum.amount ?? 0);
}

/** Null when this cash receipt is allowed; otherwise the plain refusal. */
export async function cashLimitCheck(invoiceId: string, amount: number): Promise<string | null> {
  return cashLimitRefusal(await cashSoFarForEvent(invoiceId), amount);
}
