// ============================================================
// Quotation → invoice figures (pure, no IO).
//
// ONE mapping from a quotation's frozen outputs to invoice lines + GST rates,
// used both when the booking-advance invoice is first raised
// (createBookingInvoiceFromQuotation) and every time an approved quote is
// revised in place (syncInvoiceFromQuotation). Two copies of this would drift,
// and a drift here is the customer being billed something other than the
// quotation they accepted.
//
// Also holds the instalment re-spread used when a revision changes the total
// of an invoice that already has an instalment plan (and possibly payments).
// Money is handled in integer paise inside the spread so it is paise-exact.
// ============================================================

import type { InvoiceStatus } from "@prisma/client";
import { calculateInvoiceTotals, type InvoiceCalcResult } from "@/lib/invoice-calc";
import { computeQuotation, type QuotationInput, type QuotationResult } from "@/lib/sales/quotation-calc";

const round2 = (n: number) => Math.round(n * 100) / 100;
const toPaise = (n: number) => Math.round(n * 100);
const fromPaise = (p: number) => p / 100;

/** "₹1,20,000" (paise shown only when there are any: "₹1,20,000.50"). */
export function rupees(n: number): string {
  const v = round2(n);
  const whole = Number.isInteger(v);
  return `₹${v.toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

// ---------------------------------------------------------------------------
// Quotation → invoice lines / GST
// ---------------------------------------------------------------------------

export interface QuoteInvoiceLineInput {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface QuoteGstRates {
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
}

/** The quotation fields the mapping reads. */
export interface QuoteForInvoice {
  inputsJson: unknown;
  outputsJson: unknown;
  guestCount: number | null;
  discountPct: unknown; // Decimal | number
  quoteNumber: string;
}

/** The frozen outputs (or, for a quote frozen before outputs existed, a recompute of the inputs). */
export function quotationResultOf(q: Pick<QuoteForInvoice, "inputsJson" | "outputsJson">): QuotationResult {
  const frozen = q.outputsJson as QuotationResult | null | undefined;
  if (frozen && Array.isArray(frozen.lines)) return frozen;
  return computeQuotation(q.inputsJson as QuotationInput);
}

export function quotationGuests(q: Pick<QuoteForInvoice, "inputsJson" | "guestCount">): number {
  const input = (q.inputsJson ?? {}) as Partial<QuotationInput>;
  return Math.max(1, q.guestCount || input.guestCount || 1);
}

/**
 * Per-plate line items: food is shown on a per-head basis when it divides
 * evenly into the guest count (guests × unit reconstructs the total exactly).
 * When it doesn't divide evenly, a per-unit price would drift the line — and
 * therefore the invoice subtotal/tax/total — off the quoted grand total. In
 * that case the indivisible remainder paise go on a separate adjustment line
 * so the food total still sums to the exact quoted amount. Fixed items stay
 * whole. Non-positive lines are dropped rather than clamped to +₹1 (which
 * would overcharge).
 */
export function quotationInvoiceLines(result: QuotationResult, guests: number): QuoteInvoiceLineInput[] {
  return result.lines
    .filter((l) => l.amount > 0)
    .flatMap((l) => {
      if (l.particulars === "Food Plan") {
        const totalPaise = Math.round(l.amount * 100);
        const unitPaise = Math.floor(totalPaise / guests);
        const remainderPaise = totalPaise - unitPaise * guests;
        const unit = round2(unitPaise / 100);
        const lines: QuoteInvoiceLineInput[] = [
          { description: `${l.particulars} — ${l.plan}`, quantity: guests, unitPrice: unit },
        ];
        if (remainderPaise > 0) {
          lines.push({
            description: `${l.particulars} — ${l.plan} (rounding adjustment)`,
            quantity: 1,
            unitPrice: round2(remainderPaise / 100),
          });
        }
        return lines;
      }
      return [{ description: `${l.particulars} — ${l.plan}`, quantity: 1, unitPrice: l.amount }];
    });
}

/**
 * GST for the invoice. The property's slab is authoritative: it carries the
 * exact CGST/SGST/IGST split a GST invoice has to print. Without a slab, halve
 * the rate the quotation actually used — the same thing the flat 5% did as
 * 2.5 + 2.5 — so a quote raised before rates existed invoices unchanged.
 */
export function quotationGstRates(
  result: QuotationResult,
  slab: { cgstRate: unknown; sgstRate: unknown; igstRate: unknown } | null,
): QuoteGstRates {
  if (slab) {
    const slabPct = Number(slab.cgstRate) + Number(slab.sgstRate) + Number(slab.igstRate);
    // Use the property's split only while it still matches the rate the quote
    // was frozen at; if someone edited the property rate after approval, the
    // customer was quoted the frozen rate, so bill that.
    const frozenPct = Number(result.taxRate ?? NaN) * 100;
    if (!Number.isFinite(frozenPct) || Math.abs(slabPct - frozenPct) < 0.001) {
      return { cgstRate: Number(slab.cgstRate), sgstRate: Number(slab.sgstRate), igstRate: Number(slab.igstRate) };
    }
  }
  const quotedRatePct = round2(Number(result.taxRate ?? 0) * 100);
  return { cgstRate: round2(quotedRatePct / 2), sgstRate: round2(quotedRatePct / 2), igstRate: 0 };
}

/** The "Generated from quotation…" line written into the invoice notes. */
export function quotationInvoiceNote(quoteNumber: string, grandTotal: number, guests: number): string {
  const effectivePerPlate = Math.round(grandTotal / guests);
  return `Generated from quotation ${quoteNumber}. Effective per-plate: ₹${effectivePerPlate.toLocaleString("en-IN")} (grand total ÷ ${guests} guests).`;
}

/** Swap the quotation line in existing notes, keeping anything staff added. */
export function replaceQuotationNote(notes: string | null | undefined, newLine: string): string {
  const lines = (notes ?? "").split("\n");
  let replaced = false;
  const out = lines.map((l) => {
    if (l.startsWith("Generated from quotation ")) {
      replaced = true;
      return newLine;
    }
    return l;
  });
  if (!replaced) return [newLine, ...lines.filter((l) => l.trim() !== "")].join("\n");
  return out.join("\n");
}

export interface QuotationInvoiceFigures {
  result: QuotationResult;
  guests: number;
  lineItems: QuoteInvoiceLineInput[];
  discountPercent: number;
  gst: QuoteGstRates;
  /** Exactly what createInvoice computes from the same inputs. */
  calc: InvoiceCalcResult;
  note: string;
}

/** Everything an invoice raised from (or synced to) this quotation should carry. */
export function buildQuotationInvoiceFigures(
  q: QuoteForInvoice,
  slab: { cgstRate: unknown; sgstRate: unknown; igstRate: unknown } | null,
): QuotationInvoiceFigures {
  const result = quotationResultOf(q);
  const guests = quotationGuests(q);
  const lineItems = quotationInvoiceLines(result, guests);
  const discountPercent = Number(q.discountPct) || 0;
  const gst = quotationGstRates(result, slab);
  const calc = calculateInvoiceTotals({ lineItems, discountPercent, ...gst });
  return {
    result,
    guests,
    lineItems,
    discountPercent,
    gst,
    calc,
    note: quotationInvoiceNote(q.quoteNumber, Number(result.grandTotal) || 0, guests),
  };
}

// ---------------------------------------------------------------------------
// Invoice status from money
// ---------------------------------------------------------------------------

/**
 * Status follows the money for issued invoices; drafts stay drafts. Same rule
 * the "Adjust amounts" correction uses.
 */
export function invoiceStatusForAmounts(current: InvoiceStatus, total: number, paid: number): InvoiceStatus {
  if (current === "DRAFT") return "DRAFT";
  const balance = round2(total - paid);
  if (balance <= 0 && total > 0) return "PAID";
  if (paid > 0) return "PARTIALLY_PAID";
  if (current === "PAID" || current === "PARTIALLY_PAID") return "SENT";
  return current;
}

// ---------------------------------------------------------------------------
// Instalment re-spread
// ---------------------------------------------------------------------------

export interface InstallmentForSpread {
  id: string;
  amount: number;
  dueDate: Date;
  order: number;
}

export interface InstallmentSpreadPlan {
  /** Instalments whose amount changes (new amount in rupees). */
  updates: { id: string; amount: number }[];
  /** Untouched-by-payment instalments that drop to ₹0 — removed from the plan. */
  deletes: string[];
  /** A new instalment for an increase when nothing is left unpaid. */
  create: { amount: number; dueDate: Date; order: number } | null;
  /** Paise-exact change applied to the plan (new total − old plan sum). */
  delta: number;
  /** How many existing instalments absorbed the change. */
  spreadOver: number;
}

/** Same order the payment allocator walks instalments (oldest due first). */
function byDue(a: InstallmentForSpread, b: InstallmentForSpread) {
  const d = a.dueDate.getTime() - b.dueDate.getTime();
  return d !== 0 ? d : a.order - b.order;
}

/**
 * How much of each instalment the money already received covers, walking the
 * plan oldest-due-first — exactly how allocatePaidAmountToInstallments
 * allocates paidAmount, so "paid on this instalment" means the same here.
 */
export function coverageByInstallment(installments: InstallmentForSpread[], paidAmount: number): Map<string, number> {
  const out = new Map<string, number>();
  let left = Math.max(0, toPaise(paidAmount));
  for (const i of [...installments].sort(byDue)) {
    const amt = Math.max(0, toPaise(i.amount));
    const c = Math.min(amt, left);
    out.set(i.id, fromPaise(c));
    left -= c;
  }
  return out;
}

/**
 * Re-spread an instalment plan so it sums to `newTotal`.
 *
 * - The difference (new total − current plan sum) is shared across the
 *   instalments that still have something unpaid, in proportion to what is
 *   still unpaid on each; shares are floored to the paisa and the LAST unpaid
 *   instalment takes the rounding remainder.
 * - A decrease never takes an instalment below what has been paid on it (the
 *   caller must already have refused a total below the amount paid; if that
 *   guard was skipped this throws rather than corrupt the plan).
 * - An increase with nothing left unpaid adds one new instalment, due on
 *   `newInstallmentDueDate`.
 * - An unpaid instalment that ends at ₹0 is removed from the plan.
 * - No instalments at all → nothing to do (the invoice has no plan).
 */
export function planInstallmentSpread(args: {
  installments: InstallmentForSpread[];
  paidAmount: number;
  newTotal: number;
  newInstallmentDueDate: Date;
}): InstallmentSpreadPlan {
  const { installments } = args;
  const empty: InstallmentSpreadPlan = { updates: [], deletes: [], create: null, delta: 0, spreadOver: 0 };
  if (installments.length === 0) return empty;

  const sorted = [...installments].sort(byDue);
  const amountP = new Map(sorted.map((i) => [i.id, Math.max(0, toPaise(i.amount))]));
  const planSumP = sorted.reduce((s, i) => s + (amountP.get(i.id) ?? 0), 0);
  const deltaP = toPaise(args.newTotal) - planSumP;
  if (deltaP === 0) return empty;

  const coverage = coverageByInstallment(sorted, args.paidAmount);
  const unpaid = sorted
    .map((i) => ({ id: i.id, remP: (amountP.get(i.id) ?? 0) - toPaise(coverage.get(i.id) ?? 0) }))
    .filter((x) => x.remP > 0);
  const remSumP = unpaid.reduce((s, x) => s + x.remP, 0);

  if (deltaP > 0 && unpaid.length === 0) {
    const maxOrder = sorted.reduce((m, i) => Math.max(m, i.order), -1);
    return {
      updates: [],
      deletes: [],
      create: { amount: fromPaise(deltaP), dueDate: args.newInstallmentDueDate, order: maxOrder + 1 },
      delta: fromPaise(deltaP),
      spreadOver: 0,
    };
  }

  const needP = Math.abs(deltaP);
  if (deltaP < 0 && needP > remSumP) {
    throw new Error(
      `The instalments only have ${rupees(fromPaise(remSumP))} unpaid, so they can't absorb a reduction of ${rupees(fromPaise(needP))}.`,
    );
  }

  // Proportional floor shares, then hand the leftover paise to the last unpaid
  // instalment first (the rounding remainder), spilling backwards only when a
  // decrease would otherwise cut an instalment below what's been paid on it.
  const shares = unpaid.map((x) => Math.floor((needP * x.remP) / remSumP));
  let leftover = needP - shares.reduce((s, v) => s + v, 0);
  for (let k = unpaid.length - 1; k >= 0 && leftover > 0; k--) {
    const room = deltaP > 0 ? leftover : Math.min(leftover, unpaid[k].remP - shares[k]);
    shares[k] += room;
    leftover -= room;
  }
  if (leftover !== 0) throw new Error("Could not spread the change across the instalments exactly.");

  const updates: { id: string; amount: number }[] = [];
  const deletes: string[] = [];
  unpaid.forEach((x, k) => {
    if (shares[k] === 0) return;
    const nextP = (amountP.get(x.id) ?? 0) + (deltaP > 0 ? shares[k] : -shares[k]);
    const coveredP = toPaise(coverage.get(x.id) ?? 0);
    if (nextP < coveredP) throw new Error("An instalment would drop below what has already been paid on it.");
    if (nextP === 0 && coveredP === 0) deletes.push(x.id);
    else updates.push({ id: x.id, amount: fromPaise(nextP) });
  });

  return {
    updates,
    deletes,
    create: null,
    delta: fromPaise(deltaP),
    spreadOver: shares.filter((s) => s > 0).length,
  };
}

/**
 * Due date for an instalment added by a revision: the invoice due date, but
 * never in the past and always after every existing instalment (so the
 * oldest-due-first payment allocator keeps applying money to the earlier
 * instalments first).
 */
export function revisionInstallmentDueDate(args: {
  invoiceDueDate: Date;
  installmentDueDates: Date[];
  now: Date;
}): Date {
  const latest = args.installmentDueDates.reduce((m, d) => Math.max(m, d.getTime()), -Infinity);
  const candidates = [args.invoiceDueDate.getTime(), args.now.getTime()];
  if (Number.isFinite(latest)) candidates.push(latest + 1000);
  return new Date(Math.max(...candidates));
}
