import "server-only";
import { advancesBetween, closedLeads, type Advance } from "@/lib/crm/advances.server";
import { istDayKey, istMonthWindow } from "@/lib/crm/ist-month";
import { quotationResultOf } from "@/lib/finance/quote-invoice-figures";
import type { QuotationInput } from "@/lib/sales/quotation-calc";
import { prisma } from "@/lib/prisma";
import type { PlanCatalogPackage } from "./vendor-payables-plan";
import { marginOfQuote, summarizeMargin, type MarginRow, type MarginSummary } from "./sales-margin";

// ============================================================
// The margin on the bookings closed in a month: the Sales dashboard's tile and
// Finance's Costs page. One quotation per close, the one its invoice was raised
// from, found the way the closes themselves are (advancesBetween). Revenue is
// the quotation's frozen taxable amount (quotationResultOf), the same figure
// the invoice was made from. Team only: nothing here is read by a customer page.
// ============================================================

type Quote = { id: string; quoteNumber: string; invoiceId: string | null; leadId: string | null; inputsJson: unknown; outputsJson: unknown; lineCosts: { lineKey: string; cost: unknown }[] };

async function quotesOfCloses(closes: readonly Advance[]) {
  const invoiceIds = closes.map((c) => c.invoiceId);
  const invoices = await prisma.invoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, salesQuotationId: true } });
  const quotes: Quote[] = await prisma.salesQuotation.findMany({
    where: { OR: [{ invoiceId: { in: invoiceIds } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }] },
    orderBy: { createdAt: "desc" },
    select: { id: true, quoteNumber: true, invoiceId: true, leadId: true, inputsJson: true, outputsJson: true, lineCosts: { select: { lineKey: true, cost: true } } },
  });
  const quoteOf = new Map(invoices.map((i) => [i.id, i.salesQuotationId]));
  const packages = await packagesOf(quotes.map((q) => q.inputsJson));
  const pick = (c: Advance) => {
    const mine = quotes.filter((q) => q.invoiceId === c.invoiceId || q.id === quoteOf.get(c.invoiceId));
    return mine.find((x) => x.leadId) ?? mine[0] ?? null;
  };
  return { pick, packages };
}

/** The catalogue entries behind every package line of these quotes, as the margin rule reads them. */
async function packagesOf(inputs: readonly unknown[]): Promise<Map<string, PlanCatalogPackage>> {
  const ids = new Set<string>();
  for (const input of inputs) {
    for (const l of (input as { packageLines?: { vendorPackageId?: unknown }[] })?.packageLines ?? []) {
      if (typeof l?.vendorPackageId === "string" && l.vendorPackageId) ids.add(l.vendorPackageId);
    }
  }
  if (ids.size === 0) return new Map();
  const pkgs = await prisma.vendorPackage.findMany({ where: { id: { in: [...ids] } }, select: { id: true, vendorId: true, vendorPrice: true, name: true, category: true } });
  return new Map(pkgs.map((p) => [p.id, { id: p.id, vendorId: p.vendorId, vendorPrice: p.vendorPrice == null ? null : Number(p.vendorPrice), name: p.name, category: p.category }]));
}

function rowOf(q: Quote | null, packages: Map<string, PlanCatalogPackage>): MarginRow {
  if (!q) return marginOfQuote(null, packages);
  try {
    const taxable = quotationResultOf(q).taxableAmount;
    const recorded = new Map(q.lineCosts.map((c) => [c.lineKey, Number(c.cost)]));
    return marginOfQuote({ taxable, input: q.inputsJson as QuotationInput, recorded }, packages);
  } catch (e) {
    console.error("[SALES_MARGIN] quotation could not be computed", q.id, e);
    return marginOfQuote(null, packages);
  }
}

/** Each close's margin, in the order given. */
export async function marginRowsOf(closes: readonly Advance[]): Promise<MarginRow[]> {
  if (closes.length === 0) return [];
  const { pick, packages } = await quotesOfCloses(closes);
  return closes.map((c) => rowOf(pick(c), packages));
}

/** The dashboard tile: the summary over these closes. */
export async function loadSalesMargin(closes: readonly Advance[]): Promise<MarginSummary> {
  return summarizeMargin(await marginRowsOf(closes));
}

/** What each of these quotations would earn if it were won; null = a cost is missing. */
export async function marginOfQuotes(quoteIds: readonly string[]): Promise<Map<string, number | null>> {
  if (quoteIds.length === 0) return new Map();
  const quotes: Quote[] = await prisma.salesQuotation.findMany({
    where: { id: { in: [...quoteIds] } },
    select: { id: true, quoteNumber: true, invoiceId: true, leadId: true, inputsJson: true, outputsJson: true, lineCosts: { select: { lineKey: true, cost: true } } },
  });
  const packages = await packagesOf(quotes.map((q) => q.inputsJson));
  return new Map(quotes.map((q) => [q.id, rowOf(q, packages).margin]));
}

/** The home dashboard's tile: the same summary, over one India month ("yyyy-MM"). */
export async function loadMarginSummary(month: string): Promise<MarginSummary> {
  const [y, m] = month.split("-").map(Number);
  const { start, end } = istMonthWindow(y!, m!);
  return loadSalesMargin(closedLeads(await advancesBetween(start, end), start, end));
}

export interface MonthMarginRow extends MarginRow {
  invoiceId: string;
  leadId: string | null;
  quoteId: string | null;
  quoteNumber: string | null;
  /** The booking as the team knows it: the lead's title, else the quote number. */
  name: string;
  owner: string | null;
  /** The whole booking's value (the invoice total). */
  value: number;
  closedKey: string;
}

export interface MonthMargin {
  month: string;
  summary: MarginSummary;
  rows: MonthMarginRow[];
}

/** Finance's Costs page: every close of the month with its lines and their costs. */
export async function loadMonthMargin(month: string): Promise<MonthMargin> {
  const [y, m] = month.split("-").map(Number);
  const { start, end } = istMonthWindow(y!, m!);
  const closes = closedLeads(await advancesBetween(start, end), start, end);
  if (closes.length === 0) return { month, summary: summarizeMargin([]), rows: [] };
  const { pick, packages } = await quotesOfCloses(closes);
  const leadIds = closes.flatMap((c) => (c.leadId ? [c.leadId] : []));
  const ownerIds = [...new Set(closes.flatMap((c) => (c.ownerId ? [c.ownerId] : [])))];
  const [leads, owners] = await Promise.all([
    leadIds.length ? prisma.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, title: true } }) : [],
    ownerIds.length ? prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : [],
  ]);
  const title = new Map(leads.map((l) => [l.id, l.title]));
  const owner = new Map(owners.map((u) => [u.id, u.name]));
  const rows: MonthMarginRow[] = closes.map((c) => {
    const q = pick(c);
    return {
      ...rowOf(q, packages),
      invoiceId: c.invoiceId,
      leadId: c.leadId,
      quoteId: q?.id ?? null,
      quoteNumber: q?.quoteNumber ?? null,
      name: (c.leadId && title.get(c.leadId)) || q?.quoteNumber || "Booking",
      owner: (c.ownerId && owner.get(c.ownerId)) || null,
      value: c.value,
      closedKey: istDayKey(c.leadFirstPaidAt ?? c.at),
    };
  });
  rows.sort((a, b) => (a.cost == null ? 0 : 1) - (b.cost == null ? 0 : 1) || a.closedKey.localeCompare(b.closedKey));
  return { month, summary: summarizeMargin(rows), rows };
}

export interface PackageWithoutCost {
  id: string;
  name: string;
  category: string;
  vendor: string;
  priceUnit: string;
  customerPrice: number;
  /** Approved quotes that carry the package. */
  quotes: number;
}

/** Active catalogue packages with no vendor price, most used on approved quotes first. */
export async function loadPackagesWithoutCost(): Promise<PackageWithoutCost[]> {
  const pkgs = await prisma.vendorPackage.findMany({
    where: { status: "ACTIVE", vendorPrice: null },
    select: { id: true, name: true, category: true, priceUnit: true, price: true, customerPrice: true, vendor: { select: { name: true } } },
  });
  if (pkgs.length === 0) return [];
  const ids = new Set(pkgs.map((p) => p.id));
  const used = new Map<string, Set<string>>();
  const approved = await prisma.salesQuotation.findMany({ where: { status: "APPROVED" }, select: { id: true, inputsJson: true } });
  for (const q of approved) {
    for (const l of (q.inputsJson as { packageLines?: { vendorPackageId?: unknown }[] })?.packageLines ?? []) {
      const id = typeof l?.vendorPackageId === "string" ? l.vendorPackageId : "";
      if (ids.has(id)) (used.get(id) ?? used.set(id, new Set()).get(id)!).add(q.id);
    }
  }
  return pkgs
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      vendor: p.vendor.name,
      priceUnit: p.priceUnit,
      customerPrice: Number(p.customerPrice ?? p.price),
      quotes: used.get(p.id)?.size ?? 0,
    }))
    .sort((a, b) => b.quotes - a.quotes || a.name.localeCompare(b.name));
}
