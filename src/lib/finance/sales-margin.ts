// ============================================================
// Margin at the time of sale: what the customer pays (before GST) less what
// the vendors on the quotation cost. Pure; the server half reads the quotes.
// ------------------------------------------------------------
// Owner, 19 Dec 2026: revenue is not what the company earns, margin is. The
// only cost the app knows when a booking is sold is the vendor price on each
// package line of its quotation (frozen on the line at approval; the catalogue
// price is the fallback for older quotes, the same rule Vendor Payments use).
// Hall, food, decor, cake, photography, activity, room and custom lines carry
// no cost at all. So a booking is "costed" only when every rupee the customer
// pays sits on a package line that has a vendor cost; otherwise its margin is
// unknown, and an unknown cost is never shown as a 100% margin.
// ============================================================

import { resolveVendorLines, type PlanCatalogPackage, type PlanQuoteLine } from "@/lib/finance/vendor-payables-plan";

export interface MarginQuote {
  /** Revenue before GST, after discounts: the quotation's taxable amount. */
  taxable: number;
  packageLines: readonly PlanQuoteLine[] | null | undefined;
  /** True when the quote prices anything outside its package lines (hall hours, food, decor, custom lines…). */
  hasOtherLines: boolean;
}

export interface MarginRow {
  revenue: number;
  /** Null when the cost is not fully known. */
  cost: number | null;
  margin: number | null;
  /** Why the margin is unknown; undefined when it is known. */
  why?: "NO_QUOTE" | "NO_PACKAGE_LINES" | "LINE_WITHOUT_COST" | "OTHER_LINES";
}

export interface MarginSummary {
  bookings: number;
  /** Bookings whose cost is fully known. */
  costed: number;
  /** Over the costed bookings only. */
  revenue: number;
  cost: number;
  margin: number;
  /** Margin as a share of revenue over the costed bookings; null when none. */
  pct: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Which inputs of a quotation price something outside its package lines. */
export function quoteHasOtherLines(input: Record<string, unknown>): boolean {
  const n = (k: string) => Number(input[k]) || 0;
  const set = (k: string) => input[k] != null && input[k] !== "";
  const list = (k: string) => Array.isArray(input[k]) && (input[k] as unknown[]).length > 0;
  return (
    n("hallRate") > 0 ||
    n("roomCharge") > 0 ||
    n("rooms") > 0 ||
    n("foodPerPlateOverride") > 0 ||
    set("foodPackageId") ||
    set("decorId") ||
    set("cakeId") ||
    set("photographyId") ||
    n("photographyCustomAmount") > 0 ||
    list("activityIds") ||
    list("customLines")
  );
}

export function marginOfQuote(quote: MarginQuote | null, catalog: ReadonlyMap<string, PlanCatalogPackage>): MarginRow {
  if (!quote) return { revenue: 0, cost: null, margin: null, why: "NO_QUOTE" };
  const revenue = r2(Math.max(0, quote.taxable));
  const lines = resolveVendorLines(quote.packageLines, catalog);
  if (lines.length === 0) return { revenue, cost: null, margin: null, why: "NO_PACKAGE_LINES" };
  if (lines.some((l) => l.unitCost == null || l.qty <= 0)) return { revenue, cost: null, margin: null, why: "LINE_WITHOUT_COST" };
  if (quote.hasOtherLines) return { revenue, cost: null, margin: null, why: "OTHER_LINES" };
  const cost = r2(lines.reduce((n, l) => n + l.amount, 0));
  return { revenue, cost, margin: r2(revenue - cost) };
}

export function summarizeMargin(rows: readonly MarginRow[]): MarginSummary {
  const s: MarginSummary = { bookings: rows.length, costed: 0, revenue: 0, cost: 0, margin: 0, pct: null };
  for (const r of rows) {
    if (r.cost == null || r.margin == null) continue;
    s.costed += 1;
    s.revenue += r.revenue;
    s.cost += r.cost;
    s.margin += r.margin;
  }
  s.revenue = r2(s.revenue);
  s.cost = r2(s.cost);
  s.margin = r2(s.margin);
  s.pct = s.revenue > 0 ? Math.round((s.margin / s.revenue) * 100) : null;
  return s;
}
