// ============================================================
// Quotation revisions — pure helpers (no IO).
// ------------------------------------------------------------
// Heads, Admin and Finance (quotes:revise) edit an APPROVED / SENT / CONVERTED
// quotation IN PLACE: one event keeps one live quote, every edit leaves a
// SalesQuotationRevision row, and the linked invoice follows the quote. These
// helpers are the parts of that flow that are plain logic, kept here so they
// can be unit-tested and shared by the server action and the screens:
//
//   buildChangeSummary   the one-line "what changed" for the revision history
//   bookedFieldChanges   date / hall / slot changes a booked quote must refuse
//   stripVendorCosts     drop the internal vendor cost before a quote leaves
//   applyVendorCosts     freeze vendorId + vendorUnitCost onto package lines
//   keepFrozenLineTerms  an edit keeps unchanged lines' frozen vendor terms
//                        and customer price (keyed like the vendor payables)
//   keptPriceFloorErrors discount caps re-checked against a kept price
//   quotedValue          the honest "Quoted value" total (one quote per event)
// ============================================================

import { expandSeparateEvents } from "./quote-duplicates";
import { computePackageLine, type PackageLine, type QuotationInput, type QuotationResult } from "./quotation-calc";
import { lineKeyFor } from "@/lib/finance/vendor-payables-plan";

/** Statuses a quotation can be edited in place from (needs quotes:revise). */
export const REVISABLE_QUOTE_STATUSES: ReadonlySet<string> = new Set(["APPROVED", "SENT", "CONVERTED"]);

/** Shortest reason we accept for an in-place edit. */
export const MIN_REVISION_REASON_LENGTH = 5;

/** Statuses whose quote has actually been issued to the customer. */
const ISSUED_STATUSES: ReadonlySet<string> = new Set(["APPROVED", "SENT", "CONVERTED"]);

const round2 = (n: number) => Math.round(n * 100) / 100;

/** ₹4,20,000 — Indian grouping, paise only when there are any. */
export function inrText(n: number): string {
  const v = round2(Number(n) || 0);
  return "₹" + v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

// ------------------------------------------------------------
// Vendor cost (internal) — never on anything a customer sees.
// ------------------------------------------------------------

/** A copy of the input with vendorId / vendorUnitCost removed from every package line. */
export function stripVendorCosts<T extends Partial<QuotationInput> | null | undefined>(input: T): T {
  if (!input || typeof input !== "object" || !Array.isArray(input.packageLines)) return input;
  return {
    ...input,
    packageLines: input.packageLines.map((line) => {
      if (!line || typeof line !== "object") return line;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { vendorId, vendorUnitCost, ...rest } = line;
      return rest as PackageLine;
    }),
  };
}

export interface VendorCostSource {
  vendorId: string;
  /** VendorPackage.vendorPrice; null when the catalogue has no vendor price. */
  vendorPrice: number | null;
}

/**
 * Freeze the vendor behind each package line and its per-unit vendor cost.
 * Whatever the client sent in these two fields is discarded: they come only
 * from the catalogue rows passed in. A package with no vendor price keeps the
 * vendor but no cost (Vendor Payments shows it as "price not set").
 */
export function applyVendorCosts(lines: PackageLine[], byPackageId: Map<string, VendorCostSource>): PackageLine[] {
  return lines.map((line) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { vendorId: _v, vendorUnitCost: _c, ...rest } = line;
    const src = byPackageId.get(line.vendorPackageId);
    if (!src) return rest;
    const cost = src.vendorPrice != null && Number.isFinite(src.vendorPrice) && src.vendorPrice >= 0 ? round2(src.vendorPrice) : undefined;
    return { ...rest, vendorId: src.vendorId, ...(cost != null ? { vendorUnitCost: cost } : {}) };
  });
}

// ------------------------------------------------------------
// Unchanged lines keep what was agreed.
//
// An edit re-reads the catalogue for every package line. Without this, an
// unrelated change (notes, guest count) on a booked quote would silently
// re-price the vendor bills accrued from it — or move them to another vendor —
// and re-price the customer at today's catalogue rate. So a line that is still
// the same line (same stable key as the vendor payables use, same package)
// keeps:
//   - its frozen vendorId / vendorUnitCost (a frozen 0 included), when it had
//     any. The vendor bill still scales with quantity (unit cost × qty).
//   - its stored customer unitPrice, when the edit sets no revised price.
// Catalogue values apply only to new lines, lines switched to another package
// and legacy lines that were never frozen.
// ------------------------------------------------------------

/**
 * Stable key of every package line, derived exactly as resolveVendorLines in
 * the vendor-payables plan derives it (line id, else vendorPackageId#index; a
 * repeated id falls back to vendorPackageId#index). "" for a line that is not a
 * vendor-package line.
 */
export function packageLineKeys(lines: readonly unknown[] | null | undefined): string[] {
  const seen = new Set<string>();
  return (lines ?? []).map((raw, index) => {
    const line = (raw && typeof raw === "object" ? raw : {}) as { id?: unknown; vendorPackageId?: unknown };
    const vendorPackageId = typeof line.vendorPackageId === "string" ? line.vendorPackageId.trim() : "";
    if (!vendorPackageId) return "";
    let key = lineKeyFor({ id: typeof line.id === "string" ? line.id : undefined, vendorPackageId: line.vendorPackageId as string }, index);
    if (seen.has(key)) key = `${vendorPackageId}#${index}`;
    seen.add(key);
    return key;
  });
}

const finiteNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface KeptLineTerms {
  lines: PackageLine[];
  /** Indexes (into `lines`) whose stored customer unitPrice was kept. */
  keptPriceIndexes: number[];
  /**
   * The subset of keptPriceIndexes whose kept price is BELOW today's catalogue
   * price — the only lines whose discount cap needs re-checking against the
   * kept price (see keptPriceFloorErrors).
   */
  belowCatalogIndexes: number[];
  /** Indexes (into `lines`) whose frozen vendor terms were kept. */
  keptVendorIndexes: number[];
}

/**
 * Merge an edit's freshly priced + frozen lines with the quote's STORED lines
 * (row.inputsJson.packageLines). Pure; see the block comment above.
 */
export function keepFrozenLineTerms(fresh: readonly PackageLine[], stored: unknown): KeptLineTerms {
  const storedLines: unknown[] = Array.isArray(stored) ? stored : [];
  const storedKeys = packageLineKeys(storedLines);
  const byKey = new Map<string, Record<string, unknown>>();
  storedKeys.forEach((k, i) => {
    const s = storedLines[i];
    if (k && s && typeof s === "object") byKey.set(k, s as Record<string, unknown>);
  });

  const freshKeys = packageLineKeys(fresh);
  const samePackage = (prev: Record<string, unknown> | undefined, line: PackageLine) =>
    !!prev && typeof prev.vendorPackageId === "string" && prev.vendorPackageId.trim() === (line.vendorPackageId ?? "").trim();

  // 1) Same key (the normal case: the editor sends each line's id back).
  const matched: (string | null)[] = freshKeys.map((k, i) => (k && samePackage(byKey.get(k), fresh[i]) ? k : null));
  const used = new Set(matched.filter((k): k is string => !!k));
  // 2) A legacy line stored WITHOUT an id is keyed vendorPackageId#index, but
  //    the editor hands it a new random id on load, so its key never matches.
  //    Pair it with the edit's line at the same index and package, and give
  //    that line the stored key as its id so the vendor bill keeps its key.
  const adoptId: (string | null)[] = fresh.map(() => null);
  fresh.forEach((line, i) => {
    if (matched[i] || !freshKeys[i]) return;
    const legacyKey = storedKeys[i];
    const s = storedLines[i] as Record<string, unknown> | null | undefined;
    if (!legacyKey || used.has(legacyKey) || !s || typeof s !== "object") return;
    if (typeof s.id === "string" && s.id.trim()) return; // had an id: only an id match counts
    if (!samePackage(s, line)) return;
    matched[i] = legacyKey;
    adoptId[i] = legacyKey;
    used.add(legacyKey);
  });

  const keptPriceIndexes: number[] = [];
  const belowCatalogIndexes: number[] = [];
  const keptVendorIndexes: number[] = [];
  const lines = fresh.map((line, i) => {
    const key = matched[i];
    const prev = key ? byKey.get(key) : undefined;
    if (!prev) return line; // new line or switched package: catalogue values stand
    let next: PackageLine = adoptId[i] ? { ...line, id: adoptId[i] as string } : line;

    const prevVendor = typeof prev.vendorId === "string" && prev.vendorId.trim() ? prev.vendorId.trim() : null;
    const prevCostRaw = finiteNum(prev.vendorUnitCost);
    const prevCost = prevCostRaw != null && prevCostRaw >= 0 ? round2(prevCostRaw) : null;
    if (prevVendor != null || prevCost != null) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { vendorId: freshVendor, vendorUnitCost: _freshCost, ...rest } = next;
      const vendorId = prevVendor ?? freshVendor;
      next = { ...rest, ...(vendorId ? { vendorId } : {}), ...(prevCost != null ? { vendorUnitCost: prevCost } : {}) };
      keptVendorIndexes.push(i);
    }

    const revised = finiteNum(line.revisedUnitPrice);
    const hasRevised = revised != null && revised > 0;
    const prevUnit = finiteNum(prev.unitPrice);
    if (!hasRevised && prevUnit != null && prevUnit > 0) {
      const kept = round2(prevUnit);
      const catalogue = finiteNum(line.unitPrice);
      next = { ...next, unitPrice: kept };
      keptPriceIndexes.push(i);
      if (catalogue != null && kept < catalogue - 0.004) belowCatalogIndexes.push(i);
    }
    return next;
  });
  return { lines, keptPriceIndexes, belowCatalogIndexes, keptVendorIndexes };
}

export interface PackageDiscountCap {
  /** "PERCENT" | "AMOUNT" (anything else = flat rupees, like the catalogue check). */
  maxDiscountType: string | null;
  maxDiscountValue: number | null;
}

/**
 * The catalogue check (validatePackageLinesAgainstCatalog) caps a line's
 * discount against TODAY's catalogue price, then the line is priced from its
 * KEPT price. When the kept price is at or above today's catalogue that check
 * is already the binding floor (same discount on a higher base never nets
 * less). When it is BELOW (the catalogue rose since approval), the same cap is
 * applied again with the kept price as the reference: the line discount must
 * stay within the package's cap of the kept gross, and a package with no cap
 * allows none. Same 1-rupee rounding tolerance as the catalogue check. Pass
 * KeptLineTerms.belowCatalogIndexes. Returns plain-English errors.
 */
export function keptPriceFloorErrors(
  lines: readonly PackageLine[],
  indexes: readonly number[],
  caps: ReadonlyMap<string, PackageDiscountCap>,
): string[] {
  const errs: string[] = [];
  for (const i of indexes) {
    const line = lines[i];
    if (!line) continue;
    const qty = Math.max(0, Math.floor(line.qty || 0));
    const unit = finiteNum(line.unitPrice) ?? 0;
    const gross = round2(unit * qty);
    const { amount } = computePackageLine({ ...line, revisedUnitPrice: undefined, unitPrice: unit, qty });
    const reduction = round2(Math.max(0, gross - amount));
    if (!(reduction > 0)) continue;
    const name = line.name?.trim() || "package";
    const cap = caps.get(line.vendorPackageId);
    const capVal = cap?.maxDiscountValue;
    if (cap?.maxDiscountType && capVal != null && Number.isFinite(capVal)) {
      const maxRupees = cap.maxDiscountType === "PERCENT" ? gross * (Math.min(100, capVal) / 100) : capVal;
      if (reduction - maxRupees > 1) {
        const capLabel = cap.maxDiscountType === "PERCENT" ? `${capVal}%` : inrText(capVal);
        errs.push(
          `Package "${name}" keeps its agreed price of ${inrText(unit)}, and its discount goes beyond the allowed cap of ${capLabel} below that price.`,
        );
      }
    } else {
      errs.push(`Package "${name}" can't be discounted below its agreed price of ${inrText(unit)}.`);
    }
  }
  return errs;
}

// ------------------------------------------------------------
// Booked quotes: date / hall / slot belong to the booking.
// ------------------------------------------------------------

export interface EventPlacement {
  eventDate: string | Date | null | undefined;
  venueId: string | null | undefined;
  timeSlot: string | null | undefined;
}

/** YYYY-MM-DD of a stored (UTC-midnight) or typed date; "" when none. */
export function dayKey(d: string | Date | null | undefined): string {
  if (!d) return "";
  if (typeof d === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(d.trim());
    if (m) return m[1];
  }
  const dt = d instanceof Date ? d : new Date(d);
  return Number.isNaN(dt.getTime()) ? "" : dt.toISOString().slice(0, 10);
}

const norm = (s: string | null | undefined) => (s ?? "").trim();

/** Which of event date / hall / time slot differ (plain-English labels). */
export function bookedFieldChanges(before: EventPlacement, after: EventPlacement): string[] {
  const out: string[] = [];
  if (dayKey(before.eventDate) !== dayKey(after.eventDate)) out.push("event date");
  if (norm(before.venueId) !== norm(after.venueId)) out.push("hall");
  if (norm(before.timeSlot).toLowerCase() !== norm(after.timeSlot).toLowerCase()) out.push("time slot");
  return out;
}

/** "event date", "event date and hall", "event date, hall and time slot". */
export function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// ------------------------------------------------------------
// Change summary
// ------------------------------------------------------------

export interface RevisionSide {
  input: QuotationInput;
  result: QuotationResult;
  meta?: {
    clientName?: string | null;
    clientPhone?: string | null;
    clientEmail?: string | null;
    clientAddress?: string | null;
    occasion?: string | null;
    eventDate?: string | Date | null;
    timeSlot?: string | null;
    venueName?: string | null;
    notes?: string | null;
  };
}

function lineUnit(p: PackageLine): number {
  const revised = Number.isFinite(p.revisedUnitPrice) && (p.revisedUnitPrice ?? 0) > 0 ? (p.revisedUnitPrice as number) : null;
  return revised ?? (Number.isFinite(p.unitPrice) && p.unitPrice > 0 ? p.unitPrice : 0);
}

function lineDiscountText(p: PackageLine): string {
  const v = p.discountValue ?? 0;
  if (!(v > 0) || !p.discountType) return "none";
  return p.discountType === "PERCENT" ? `${v}%` : inrText(v);
}

function foodPerPlate(input: QuotationInput, result: QuotationResult): number | null {
  if (input.foodMode === "HALL_ONLY") return null;
  const food = result.lines.find((l) => l.particulars === "Food Plan");
  if (!food) return null;
  if (input.foodPerPlateOverride != null && input.foodPerPlateOverride >= 0) return input.foodPerPlateOverride;
  const guests = Math.max(0, Math.floor(input.guestCount || 0));
  return guests > 0 ? round2(food.amount / guests) : null;
}

/** "Veg Gold package (₹699 × 120)" → "Veg Gold package". */
function planName(plan: string): string {
  return plan.replace(/\s*\(.*\)\s*$/, "").trim();
}

/**
 * Short, human summary of what an edit changed, e.g.
 *   "Guests 300→350; Veg buffet ₹1,200→₹1,150/plate; total ₹4,20,000→₹4,61,000".
 * Always ends with the total (even when it did not move), so the history reads
 * the same for every row. Returns "" when nothing at all changed.
 */
export function buildChangeSummary(before: RevisionSide, after: RevisionSide): string {
  const parts: string[] = [];
  const bi = before.input;
  const ai = after.input;
  const bo = before.result;
  const ao = after.result;

  // Guests
  const bg = Math.max(0, Math.floor(bi.guestCount || 0));
  const ag = Math.max(0, Math.floor(ai.guestCount || 0));
  if (bg !== ag) parts.push(`Guests ${bg}→${ag}`);

  // Pricing model
  const bMode = bi.foodMode === "HALL_ONLY" ? "HALL_ONLY" : "WITH_FOOD";
  const aMode = ai.foodMode === "HALL_ONLY" ? "HALL_ONLY" : "WITH_FOOD";
  if (bMode !== aMode) {
    parts.push(aMode === "HALL_ONLY" ? "Switched to hall only (no food)" : "Switched to food per plate");
  }

  // Food plan (per plate)
  const bFood = bo.lines.find((l) => l.particulars === "Food Plan");
  const aFood = ao.lines.find((l) => l.particulars === "Food Plan");
  if (bFood && aFood) {
    const bName = planName(bFood.plan);
    const aName = planName(aFood.plan);
    if (bName !== aName) parts.push(`Food ${bName}→${aName}`);
    const bpp = foodPerPlate(bi, bo);
    const app = foodPerPlate(ai, ao);
    if (bpp != null && app != null && Math.abs(bpp - app) > 0.004) {
      parts.push(`${aName} ${inrText(bpp)}→${inrText(app)}/plate`);
    }
  } else if (aFood && !bFood && aMode === bMode) {
    parts.push(`Added ${planName(aFood.plan)}`);
  } else if (bFood && !aFood && aMode === bMode) {
    parts.push(`Removed ${planName(bFood.plan)}`);
  }

  // Hall (hall-only pricing)
  const bHall = bo.lines.find((l) => l.particulars === "Hall Charges");
  const aHall = ao.lines.find((l) => l.particulars === "Hall Charges");
  if (bHall && aHall && bHall.amount !== aHall.amount) {
    parts.push(`Hall charges ${inrText(bHall.amount)}→${inrText(aHall.amount)}`);
  }

  // Vendor package lines, matched by package (in order, so two lines of the
  // same package pair up one-to-one).
  const bLines = (bi.packageLines ?? []).filter((p) => p?.vendorPackageId && Math.floor(p.qty || 0) > 0);
  const aLines = (ai.packageLines ?? []).filter((p) => p?.vendorPackageId && Math.floor(p.qty || 0) > 0);
  const unmatchedBefore = [...bLines];
  for (const a of aLines) {
    const idx = unmatchedBefore.findIndex((b) => b.vendorPackageId === a.vendorPackageId);
    const name = a.name?.trim() || "Package";
    if (idx < 0) {
      parts.push(`Added ${name}`);
      continue;
    }
    const b = unmatchedBefore.splice(idx, 1)[0];
    const bu = lineUnit(b);
    const au = lineUnit(a);
    if (Math.abs(bu - au) > 0.004) parts.push(`${name} ${inrText(bu)}→${inrText(au)}/unit`);
    const bq = Math.floor(b.qty || 0);
    const aq = Math.floor(a.qty || 0);
    if (bq !== aq) parts.push(`${name} qty ${bq}→${aq}`);
    const bd = lineDiscountText(b);
    const ad = lineDiscountText(a);
    if (bd !== ad) parts.push(`${name} discount ${bd}→${ad}`);
  }
  for (const b of unmatchedBefore) parts.push(`Removed ${b.name?.trim() || "package"}`);

  // Everything else on the bill (decor, cake, photography, drinks, rooms,
  // activities, custom lines), matched by its heading.
  const packageHeadings = new Set(
    [...bLines, ...aLines].map((p) => {
      const label = p.name?.trim() || "Vendor package";
      const cat = p.category?.trim();
      return cat ? `${cat}: ${label}` : label;
    })
  );
  const skip = (particulars: string) =>
    particulars === "Food Plan" || particulars === "Hall Charges" || packageHeadings.has(particulars);
  const bOther = new Map(bo.lines.filter((l) => !skip(l.particulars)).map((l) => [l.particulars, l]));
  const aOther = new Map(ao.lines.filter((l) => !skip(l.particulars)).map((l) => [l.particulars, l]));
  for (const [key, a] of aOther) {
    const b = bOther.get(key);
    if (!b) parts.push(`Added ${key}${a.plan && a.plan !== "—" ? ` (${a.plan})` : ""}`);
    else if (b.amount !== a.amount || b.plan !== a.plan) {
      parts.push(b.amount !== a.amount ? `${key} ${inrText(b.amount)}→${inrText(a.amount)}` : `${key} ${b.plan}→${a.plan}`);
    }
  }
  for (const key of bOther.keys()) if (!aOther.has(key)) parts.push(`Removed ${key}`);

  // Overall discount + GST
  if ((bo.discountPct || 0) !== (ao.discountPct || 0)) parts.push(`Discount ${bo.discountPct || 0}%→${ao.discountPct || 0}%`);
  if (Math.abs((bo.taxRate || 0) - (ao.taxRate || 0)) > 1e-9) {
    parts.push(`GST ${round2((bo.taxRate || 0) * 100)}%→${round2((ao.taxRate || 0) * 100)}%`);
  }

  // Event details
  const bm = before.meta ?? {};
  const am = after.meta ?? {};
  if (dayKey(bm.eventDate) !== dayKey(am.eventDate)) parts.push(`Event date ${dayKey(bm.eventDate) || "none"}→${dayKey(am.eventDate) || "none"}`);
  if (norm(bm.timeSlot) !== norm(am.timeSlot)) parts.push(`Slot ${norm(bm.timeSlot) || "none"}→${norm(am.timeSlot) || "none"}`);
  if (norm(bm.venueName) !== norm(am.venueName)) parts.push(`Hall ${norm(bm.venueName) || "none"}→${norm(am.venueName) || "none"}`);
  if (norm(bm.occasion) !== norm(am.occasion)) parts.push(`Occasion ${norm(bm.occasion) || "none"}→${norm(am.occasion) || "none"}`);
  if (norm(bm.clientName) !== norm(am.clientName)) parts.push(`Client name ${norm(bm.clientName) || "none"}→${norm(am.clientName) || "none"}`);
  if (norm(bm.clientPhone) !== norm(am.clientPhone)) parts.push("Client phone updated");
  if (norm(bm.clientEmail) !== norm(am.clientEmail)) parts.push("Client email updated");
  if (norm(bm.clientAddress) !== norm(am.clientAddress)) parts.push("Client address updated");
  if (norm(bm.notes) !== norm(am.notes)) parts.push("Notes updated");

  const totalMoved = Math.abs((bo.grandTotal || 0) - (ao.grandTotal || 0)) > 0.004;
  if (parts.length === 0 && !totalMoved) return "";
  parts.push(`total ${inrText(bo.grandTotal || 0)}→${inrText(ao.grandTotal || 0)}`);
  return parts.join("; ");
}

// ------------------------------------------------------------
// Quoted value — each event counted once.
// ------------------------------------------------------------

export interface QuotedValueRow {
  id: string;
  quoteNumber: string;
  status: string;
  grandTotal: number | string;
  supersededById?: string | null;
  quoteGroupId?: string | null;
  tierLabel?: string | null;
  /** The lead it was raised on: one event per lead unless marked separate. */
  leadId?: string | null;
  createdAt?: Date | string | null;
}

/**
 * Quote numbers that were copied into a newer version BEFORE supersede
 * tracking existed. "New version" has always written a transition note
 * "<new number> from <old number>" on the copy; any old number named there
 * whose copy still exists was replaced by it.
 */
export function legacyReplacedQuoteNumbers(
  versionNotes: (string | null | undefined)[],
  /**
   * Status by quote number. Before supersede tracking, the OLD copy could
   * still have its slot blocked after the new one was made; a booked quote is
   * the event's real quote, so in that case the NEWER copy is the one left
   * out (otherwise the booked event would drop out of the total entirely).
   */
  statusByNumber?: ReadonlyMap<string, string>
): Set<string> {
  const out = new Set<string>();
  for (const note of versionNotes) {
    const m = /^\s*(VG-Q-\d+)\s+from\s+(VG-Q-\d+)\s*$/.exec(note ?? "");
    if (!m || m[1] === m[2]) continue;
    const [, newer, older] = m;
    if (statusByNumber?.get(older) === "CONVERTED" && statusByNumber.get(newer) !== "CONVERTED") out.add(newer);
    else out.add(older);
  }
  return out;
}

/** Is this quote replaced by a newer version (tracked, or legacy copy)? */
export function isReplacedQuote(row: QuotedValueRow, legacyReplaced: ReadonlySet<string>): boolean {
  return !!row.supersededById || legacyReplaced.has(row.quoteNumber);
}

/**
 * The honest "Quoted value": the sum of grand totals of quotes that were
 * actually issued to customers (Approved, Sent or Booked), counting each event
 * once.
 *   - drafts, quotes waiting for approval and rejected quotes are left out;
 *   - a quote replaced by a newer version is left out (the newer one counts),
 *     except while that newer version is still a draft or waiting for
 *     approval: until then the customer still holds the old one;
 *   - a Good-Better-Best tier set counts ONE option: the booked one if any,
 *     otherwise the lowest-priced issued option (the customer buys at most one,
 *     so adding the options together would overstate the pipeline);
 *   - one event per lead: two live quotes on the same lead (a second quote
 *     raised instead of editing the first) count once — the booked one, else
 *     the newest. A quote raised for a separate event (`separateEventIds`,
 *     lib/sales/quote-duplicates.ts) counts on its own.
 */
export function quotedValue(
  rows: QuotedValueRow[],
  legacyReplaced: ReadonlySet<string> = new Set(),
  separateEventIds: ReadonlySet<string> = new Set()
): { total: number; count: number } {
  const statusById = new Map(rows.map((r) => [r.id, r.status]));
  // A separate event's later versions and tier options are that event too.
  const separate = expandSeparateEvents(rows, separateEventIds);
  const stillHeld = (r: QuotedValueRow) => {
    // Replaced by a version that hasn't been issued yet: the old one still counts.
    if (!r.supersededById) return false;
    const next = statusById.get(r.supersededById);
    return next === "DRAFT" || next === "PENDING_APPROVAL";
  };
  const live = rows.filter(
    (r) => ISSUED_STATUSES.has(r.status) && (!isReplacedQuote(r, legacyReplaced) || stillHeld(r))
  );
  const singles: QuotedValueRow[] = [];
  const groups = new Map<string, QuotedValueRow[]>();
  for (const r of live) {
    if (r.quoteGroupId) {
      const g = groups.get(r.quoteGroupId) ?? [];
      g.push(r);
      groups.set(r.quoteGroupId, g);
    } else singles.push(r);
  }
  const perEvent: QuotedValueRow[] = [...singles];
  for (const g of groups.values()) {
    const booked = g.find((r) => r.status === "CONVERTED");
    if (booked) perEvent.push(booked);
    else perEvent.push(g.reduce((min, r) => (Number(r.grandTotal) < Number(min.grandTotal) ? r : min)));
  }
  // One event per lead (unless raised as a separate event). Booked quotes
  // each hold their own slot, so they always count; an unbooked duplicate only
  // counts when its lead has nothing booked, and then only the newest one.
  const ts = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);
  const counted: QuotedValueRow[] = [];
  const bookedLeads = new Set<string>();
  const newestOpen = new Map<string, QuotedValueRow>();
  for (const r of perEvent) {
    if (!r.leadId || separate.has(r.id)) counted.push(r);
    else if (r.status === "CONVERTED") {
      counted.push(r);
      bookedLeads.add(r.leadId);
    } else {
      const cur = newestOpen.get(r.leadId);
      if (!cur || ts(r.createdAt) > ts(cur.createdAt)) newestOpen.set(r.leadId, r);
    }
  }
  for (const [leadId, r] of newestOpen) if (!bookedLeads.has(leadId)) counted.push(r);
  const total = round2(counted.reduce((s, r) => s + (Number(r.grandTotal) || 0), 0));
  return { total, count: counted.length };
}
