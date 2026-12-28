import "server-only";
import type { Advance } from "@/lib/crm/advances.server";
import { computeQuotation, type QuotationInput } from "@/lib/sales/quotation-calc";
import { prisma } from "@/lib/prisma";
import type { PlanCatalogPackage } from "./vendor-payables-plan";
import { marginOfQuote, quoteHasOtherLines, summarizeMargin, type MarginSummary } from "./sales-margin";

// ============================================================
// The margin on the bookings closed this month, for the Sales dashboard's
// Finance-only tile. One quotation per close: the one its invoice was raised
// from, found the way the closes themselves are (advancesBetween).
// ============================================================

export async function loadSalesMargin(closes: readonly Advance[]): Promise<MarginSummary> {
  if (closes.length === 0) return summarizeMargin([]);
  const invoiceIds = closes.map((c) => c.invoiceId);
  const invoices = await prisma.invoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, salesQuotationId: true } });
  const quotes = await prisma.salesQuotation.findMany({
    where: { OR: [{ invoiceId: { in: invoiceIds } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }] },
    orderBy: { createdAt: "desc" },
    select: { id: true, invoiceId: true, leadId: true, inputsJson: true },
  });
  const packageIds = new Set<string>();
  for (const q of quotes) {
    for (const l of (q.inputsJson as { packageLines?: { vendorPackageId?: unknown }[] }).packageLines ?? []) {
      if (typeof l?.vendorPackageId === "string" && l.vendorPackageId) packageIds.add(l.vendorPackageId);
    }
  }
  const pkgs = packageIds.size
    ? await prisma.vendorPackage.findMany({ where: { id: { in: [...packageIds] } }, select: { id: true, vendorId: true, vendorPrice: true, name: true, category: true } })
    : [];
  const catalog = new Map<string, PlanCatalogPackage>(
    pkgs.map((p) => [p.id, { id: p.id, vendorId: p.vendorId, vendorPrice: p.vendorPrice == null ? null : Number(p.vendorPrice), name: p.name, category: p.category }]),
  );
  const quoteOf = new Map(invoices.map((i) => [i.id, i.salesQuotationId]));
  const rows = closes.map((c) => {
    const mine = quotes.filter((q) => q.invoiceId === c.invoiceId || q.id === quoteOf.get(c.invoiceId));
    const q = mine.find((x) => x.leadId) ?? mine[0];
    if (!q) return marginOfQuote(null, catalog);
    const input = q.inputsJson as unknown as QuotationInput;
    let taxable = 0;
    try {
      taxable = computeQuotation(input).taxableAmount;
    } catch (e) {
      console.error("[SALES_MARGIN] quotation could not be computed", q.id, e);
      return marginOfQuote(null, catalog);
    }
    return marginOfQuote({ taxable, packageLines: input.packageLines, hasOtherLines: quoteHasOtherLines(input as unknown as Record<string, unknown>) }, catalog);
  });
  return summarizeMargin(rows);
}
