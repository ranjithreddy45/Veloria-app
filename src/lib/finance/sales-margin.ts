// ============================================================
// Margin at the time of sale: what the customer pays (before GST) less what
// every line of the quotation costs the company. Pure; the server half reads
// the quotes, the catalogue and Finance's recorded costs.
// ------------------------------------------------------------
// Owner, 19 and 28 Dec 2026: margin is the company's real revenue, and only
// the team sees it. Each priced line of a quote has one cost, found in this
// order:
//   1. the cost Finance recorded for that line of that booking (SalesQuoteLineCost),
//   2. the vendor cost frozen on a package line at approval (vendorUnitCost × qty;
//      a frozen 0 is a known cost of nothing, as for an in-house item),
//   3. the package's catalogue vendor price (VendorPackage.vendorPrice × qty),
//   4. nothing: the line's cost is unknown.
// A booking is costed only when every priced line has a cost. Otherwise its
// margin is unknown, and an unknown cost is never shown as a 100% margin.
// The hall, food, decor, cake, photography, activity, drinks, room and custom
// lines carry no cost anywhere else in the app, so they are costed only by
// Finance (1); vendor-package lines usually have (2) or (3).
// ============================================================

import {
  computePackageLine,
  customLineAmount,
  DEFAULT_ROOM_CHARGE,
  MIN_HALL_HOURS,
  QUOTE_CATALOG,
  type QuotationInput,
  type QuoteCatalog,
} from "@/lib/sales/quotation-calc";
import { lineKeyFor, type PlanCatalogPackage } from "@/lib/finance/vendor-payables-plan";

export type CostSource = "finance" | "frozen" | "catalogue";

export interface CostLine {
  /** Stable key, the one SalesQuoteLineCost.lineKey stores. */
  key: string;
  label: string;
  /** What the customer pays for the line, before the quote-wide discount and GST. */
  amount: number;
  /** The whole line's cost, or null when nothing records one. */
  cost: number | null;
  source: CostSource | null;
}

export interface MarginRow {
  revenue: number;
  /** Null when the cost of any line is not known. */
  cost: number | null;
  margin: number | null;
  lines: CostLine[];
  /** Why the margin is unknown; undefined when it is known. */
  why?: "NO_QUOTE" | "NO_LINES" | "LINE_WITHOUT_COST";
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

export interface MarginQuote {
  /** Revenue before GST, after discounts: the quotation's taxable amount. */
  taxable: number;
  input: QuotationInput;
  /** Finance's recorded costs by line key. */
  recorded?: ReadonlyMap<string, number>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const byId = <T extends { id: string }>(arr: readonly T[], id?: string | null): T | undefined => (id ? arr.find((x) => x.id === id) : undefined);

/**
 * Every priced line of a quote with its cost. Mirrors the lines
 * `computeQuotation` prints, one key each, so Finance can cost the ones that
 * carry none.
 */
export function costLinesOfQuote(
  input: QuotationInput,
  packages: ReadonlyMap<string, PlanCatalogPackage>,
  recorded: ReadonlyMap<string, number> = new Map(),
  catalog: QuoteCatalog = QUOTE_CATALOG,
): CostLine[] {
  const out: CostLine[] = [];
  const guests = Math.max(0, Math.floor(input.guestCount || 0));
  const line = (key: string, label: string, amount: number, found: { cost: number; source: CostSource } | null = null) => {
    if (!(amount > 0)) return;
    const fin = recorded.get(key);
    if (fin != null && Number.isFinite(fin) && fin >= 0) out.push({ key, label, amount: r2(amount), cost: r2(fin), source: "finance" });
    else out.push({ key, label, amount: r2(amount), cost: found ? r2(found.cost) : null, source: found ? found.source : null });
  };

  if (input.foodMode === "HALL_ONLY") {
    const rate = input.hallRate ?? 0;
    if (rate > 0) {
      const hours = Math.max(MIN_HALL_HOURS, Math.floor(input.hallHours ?? MIN_HALL_HOURS));
      line("hall", `Hall charges (₹${r2(rate)}/hr × ${hours} hrs)`, rate * hours);
    }
  } else {
    const food = byId(catalog.food, input.foodPackageId);
    if (food) {
      const perPlate = input.foodPerPlateOverride != null && input.foodPerPlateOverride >= 0 ? input.foodPerPlateOverride : food.perPlate;
      line("food", `${food.label} (₹${r2(perPlate)} × ${guests})`, perPlate * guests);
    }
  }
  const decor = byId(catalog.decor, input.decorId);
  if (decor) line("decor", `Decor: ${decor.label}`, decor.amount);
  const activities = (input.activityIds ?? []).map((id) => byId(catalog.activity, id)).filter((a): a is NonNullable<typeof a> => !!a);
  if (activities.length) line("activity", `Activities: ${activities.map((a) => a.label).join(", ")}`, activities.reduce((s, a) => s + a.amount, 0));
  const cake = byId(catalog.cake, input.cakeId);
  if (cake && (input.cakeKg ?? 0) > 0) line("cake", `Cake: ${cake.label} (${input.cakeKg} kg)`, cake.ratePerKg * (input.cakeKg as number));
  const photo = byId(catalog.photography, input.photographyId);
  if (photo) line("photography", `Photography: ${photo.amount != null ? photo.label : "custom"}`, photo.amount != null ? photo.amount : (input.photographyCustomAmount ?? 0));
  if ((input.drinksPerPerson ?? 0) > 0) line("drinks", `Drinks (₹${input.drinksPerPerson} × ${guests})`, (input.drinksPerPerson as number) * guests);
  if ((input.rooms ?? 0) > 0) line("rooms", `Rooms (${input.rooms} × ₹${input.roomCharge ?? DEFAULT_ROOM_CHARGE})`, (input.rooms as number) * (input.roomCharge ?? DEFAULT_ROOM_CHARGE));

  (input.customLines ?? []).forEach((c, i) => {
    if (!c || !c.label?.trim()) return;
    const id = typeof c.id === "string" && c.id.trim() ? c.id.trim() : String(i);
    line(`custom:${id}`, c.label.trim(), customLineAmount(c));
  });

  const seen = new Set<string>();
  (input.packageLines ?? []).forEach((p, i) => {
    if (!p || !p.vendorPackageId) return;
    const qty = Math.max(0, Math.floor(p.qty || 0));
    if (qty <= 0) return;
    let key = lineKeyFor(p, i);
    if (seen.has(key)) key = `${p.vendorPackageId}#${i}`;
    seen.add(key);
    const pkg = packages.get(p.vendorPackageId);
    const frozen = num(p.vendorUnitCost);
    const found =
      frozen != null
        ? { cost: frozen * qty, source: "frozen" as const }
        : pkg && pkg.vendorPrice != null && Number.isFinite(pkg.vendorPrice) && pkg.vendorPrice >= 0
          ? { cost: pkg.vendorPrice * qty, source: "catalogue" as const }
          : null;
    const name = (p.name?.trim() || pkg?.name || "Vendor package").trim();
    line(`pkg:${key}`, `${name} × ${qty}`, computePackageLine(p).amount, found);
  });
  return out;
}

export function marginOfQuote(quote: MarginQuote | null, packages: ReadonlyMap<string, PlanCatalogPackage>, catalog: QuoteCatalog = QUOTE_CATALOG): MarginRow {
  if (!quote) return { revenue: 0, cost: null, margin: null, lines: [], why: "NO_QUOTE" };
  const revenue = r2(Math.max(0, quote.taxable));
  const lines = costLinesOfQuote(quote.input, packages, quote.recorded, catalog);
  if (lines.length === 0) return { revenue, cost: null, margin: null, lines, why: "NO_LINES" };
  if (lines.some((l) => l.cost == null)) return { revenue, cost: null, margin: null, lines, why: "LINE_WITHOUT_COST" };
  const cost = r2(lines.reduce((n, l) => n + (l.cost ?? 0), 0));
  return { revenue, cost, margin: r2(revenue - cost), lines };
}

export function summarizeMargin(rows: readonly Pick<MarginRow, "revenue" | "cost" | "margin">[]): MarginSummary {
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

/** The month key ("YYYY-MM") the Costs page takes; today's when absent or malformed. */
export function pickMonthKey(raw: string | undefined, todayKey: string): string {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : todayKey.slice(0, 7);
}
