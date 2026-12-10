// ============================================================
// Vendor payables from a converted quotation — the PURE planning half.
// ------------------------------------------------------------
// No IO (only the pure status/mode constants), so the rules can be unit-tested and the
// quotation screen can show the same numbers as a preview before booking.
//
//   1. resolveVendorLines(): each vendor-package line on the quote → who we owe
//      (vendor) and how much (vendor unit cost × qty). The cost frozen on the
//      line at approval/revision wins; the live catalogue (VendorPackage
//      .vendor + .vendorPrice) is only a recorded fallback for quotes approved
//      before freezing existed.
//   2. planVendorBillSync(): those lines vs the bills already raised for the
//      quote → create / update / cancel / hold, with one non-negotiable rule:
//      never cut a bill below what has already been paid to the vendor.
// The executor (vendor-payables.ts) applies the plan inside a transaction.
// ============================================================

import { PAYMENT_MODES } from "./vendor-payment-status";

/** Only the fields of a quote's PackageLine the plan reads (structurally compatible). */
export interface PlanQuoteLine {
  id?: string;
  vendorPackageId?: string;
  name?: string;
  category?: string;
  qty?: number;
  vendorId?: string;
  vendorUnitCost?: number;
}

export interface PlanCatalogPackage {
  id: string;
  vendorId: string;
  vendorPrice: number | null;
  name: string;
  category: string;
}

export interface ResolvedVendorLine {
  /** Stable key of the quote line: its own id, else vendorPackageId#index. */
  key: string;
  index: number;
  vendorPackageId: string;
  name: string;
  category: string;
  qty: number;
  vendorId: string | null;
  unitCost: number | null;
  amount: number;
  /** True when vendor or cost came from the live catalogue, not the frozen line. */
  usedFallback: boolean;
  /** Set when the line can't become a bill (no vendor, no price, zero qty). */
  skipReason?: string;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const EPS = 0.005;

export function lineKeyFor(line: { id?: string; vendorPackageId?: string }, index: number): string {
  const id = typeof line.id === "string" ? line.id.trim() : "";
  return id || `${line.vendorPackageId ?? "pkg"}#${index}`;
}

/** P&L account a vendor category accrues to (same codes the Vendor Bills screen offers). */
export function expenseCodeForCategory(category?: string | null): string {
  const c = (category ?? "").toLowerCase();
  if (c.includes("cater") || c.includes("food")) return "5010"; // Catering
  if (c.includes("decor") || c.includes("décor") || c.includes("flor")) return "5020"; // Décor
  if (c.includes("staff")) return "5030"; // Staffing
  if (
    c.includes("av") ||
    c.includes("light") ||
    c.includes("sound") ||
    c.includes("entertain") ||
    c.includes("emcee") ||
    c.includes("photo") ||
    c.includes("video") ||
    c.includes("dj")
  )
    return "5040"; // Entertainment / AV
  return "5230";
}

export function resolveVendorLines(
  lines: readonly PlanQuoteLine[] | null | undefined,
  catalog: ReadonlyMap<string, PlanCatalogPackage>,
): ResolvedVendorLine[] {
  const out: ResolvedVendorLine[] = [];
  const seen = new Set<string>();
  (lines ?? []).forEach((line, index) => {
    const vendorPackageId = typeof line?.vendorPackageId === "string" ? line.vendorPackageId.trim() : "";
    if (!vendorPackageId) return; // not a vendor-package line
    let key = lineKeyFor(line, index);
    if (seen.has(key)) key = `${vendorPackageId}#${index}`; // two lines sharing an id must not share a bill
    seen.add(key);

    const pkg = catalog.get(vendorPackageId);
    const frozenVendor = typeof line.vendorId === "string" && line.vendorId.trim() ? line.vendorId.trim() : null;
    // A cost frozen on the line — INCLUDING a frozen 0 — is final: a vendor price
    // added to the catalogue after approval must not create a debt the quote
    // never priced. Only a line with no frozen cost at all falls back.
    const hasFrozenCost =
      typeof line.vendorUnitCost === "number" && Number.isFinite(line.vendorUnitCost) && line.vendorUnitCost >= 0;
    const frozenCost = hasFrozenCost ? round2(line.vendorUnitCost as number) : null;
    const catalogCost = pkg && pkg.vendorPrice != null && Number.isFinite(pkg.vendorPrice) && pkg.vendorPrice > 0 ? round2(pkg.vendorPrice) : null;

    const vendorId = frozenVendor ?? pkg?.vendorId ?? null;
    const unitCost = hasFrozenCost ? (frozenCost! > 0 ? frozenCost : null) : catalogCost;
    const usedFallback = (!frozenVendor && !!pkg?.vendorId) || (!hasFrozenCost && catalogCost != null);
    const qty = Math.max(0, Math.floor(Number(line.qty) || 0));
    const name = (line.name || pkg?.name || "Vendor package").trim();
    const category = (line.category || pkg?.category || "").trim();

    let skipReason: string | undefined;
    if (!vendorId) skipReason = `"${name}" has no vendor (the package may have been deleted)`;
    else if (unitCost == null) skipReason = `"${name}" has no vendor price set, so there is nothing to pay`;
    else if (qty <= 0) skipReason = `"${name}" has a quantity of zero`;

    out.push({
      key,
      index,
      vendorPackageId,
      name,
      category,
      qty,
      vendorId,
      unitCost,
      amount: unitCost != null ? round2(unitCost * qty) : 0,
      usedFallback,
      skipReason,
    });
  });
  return out;
}

/** A bill already raised for this quotation (CANCELLED bills are ignored by the plan). */
export interface PlanExistingBill {
  id: string;
  billNumber: string;
  packageLineKey: string | null;
  status: string; // DRAFT | APPROVED | CANCELLED
  vendorId: string;
  amount: number;
  /** Σ PAID payouts + netted advances. */
  settled: number;
  /** True once the accrual (Dr expense / Cr AP) has been posted. */
  accrued: boolean;
}

export type VendorBillOp =
  | { kind: "create"; line: ResolvedVendorLine }
  | {
      kind: "update";
      billId: string;
      billNumber: string;
      line: ResolvedVendorLine;
      amountBefore: number;
      /** Amount change still to post to the GL (0 for a draft or an unchanged amount). */
      accrualDelta: number;
      vendorChanged: boolean;
      moneyChanged: boolean;
    }
  | { kind: "cancel"; billId: string; billNumber: string; amountBefore: number; accrualDelta: number; reason: string }
  | { kind: "hold"; billId: string; billNumber: string; reason: string }
  | { kind: "skip"; line: ResolvedVendorLine; reason: string };

const inr = (n: number) => `₹${round2(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function planVendorBillSync(lines: readonly ResolvedVendorLine[], existingBills: readonly PlanExistingBill[]): VendorBillOp[] {
  const ops: VendorBillOp[] = [];
  const live = existingBills.filter((b) => b.status !== "CANCELLED");
  const byKey = new Map<string, PlanExistingBill>();
  for (const b of live) if (b.packageLineKey && !byKey.has(b.packageLineKey)) byKey.set(b.packageLineKey, b);
  const matched = new Set<string>();

  for (const line of lines) {
    const bill = byKey.get(line.key);
    if (bill) matched.add(bill.id);

    if (line.skipReason) {
      ops.push({ kind: "skip", line, reason: line.skipReason });
      if (bill) {
        ops.push({ kind: "hold", billId: bill.id, billNumber: bill.billNumber, reason: `${bill.billNumber} was left as it was because ${line.skipReason}.` });
      }
      continue;
    }

    if (!bill) {
      ops.push({ kind: "create", line });
      continue;
    }

    const vendorChanged = bill.vendorId !== line.vendorId;
    const newAmount = round2(line.amount);
    const moneyChanged = Math.abs(newAmount - bill.amount) > EPS;

    if (bill.settled > EPS && vendorChanged) {
      ops.push({
        kind: "hold",
        billId: bill.id,
        billNumber: bill.billNumber,
        reason: `The vendor for "${line.name}" changed on the quote, but ${inr(bill.settled)} was already paid to the original vendor on ${bill.billNumber}. That bill was kept unchanged and no bill was raised for the new vendor; Finance needs to settle this by hand.`,
      });
      continue;
    }
    if (bill.settled > EPS && newAmount < bill.settled - EPS) {
      ops.push({
        kind: "hold",
        billId: bill.id,
        billNumber: bill.billNumber,
        reason: `"${line.name}" now costs ${inr(newAmount)} from the vendor, but ${inr(bill.settled)} has already been paid on ${bill.billNumber}. The bill was kept at ${inr(bill.amount)}; recover the ${inr(bill.settled - newAmount)} difference from the vendor.`,
      });
      continue;
    }

    ops.push({
      kind: "update",
      billId: bill.id,
      billNumber: bill.billNumber,
      line,
      amountBefore: bill.amount,
      accrualDelta: bill.accrued && moneyChanged ? round2(newAmount - bill.amount) : 0,
      vendorChanged,
      moneyChanged,
    });
  }

  // Live bills whose quote line is gone (or duplicates for one key).
  for (const bill of live) {
    if (matched.has(bill.id)) continue;
    if (bill.settled > EPS) {
      ops.push({
        kind: "hold",
        billId: bill.id,
        billNumber: bill.billNumber,
        reason: `${bill.billNumber}'s line was removed from the quote, but ${inr(bill.settled)} has already been paid on it, so it was kept.`,
      });
      continue;
    }
    ops.push({
      kind: "cancel",
      billId: bill.id,
      billNumber: bill.billNumber,
      amountBefore: bill.amount,
      accrualDelta: bill.accrued ? round2(-bill.amount) : 0,
      reason: `${bill.billNumber} was cancelled because its line is no longer on the quote.`,
    });
  }
  return ops;
}

// ------------------------------------------------------------
// Payment details Finance records against a vendor payout.
// ------------------------------------------------------------
export const VENDOR_PAYMENT_MODE_LABEL: Record<string, string> = {
  NEFT: "NEFT",
  RTGS: "RTGS",
  IMPS: "IMPS",
  UPI: "UPI",
  CHEQUE: "Cheque",
  CASH: "Cash",
  OTHER: "Other",
};

/** India's calendar date as YYYY-MM-DD (the server runs in UTC). */
export function todayIstKey(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export interface PaymentDetailsInput {
  paidOn?: string;
  paymentMode?: string;
  transactionRef?: string;
}
export type CheckedPaymentDetails =
  | { ok: true; paidOn: Date; paidOnKey: string; paymentMode: string; transactionRef: string | null }
  | { ok: false; error: string };

/** Date (India day, not in the future), mode, and UTR/reference (required unless cash). */
export function checkPaymentDetails(input: PaymentDetailsInput, now: Date = new Date()): CheckedPaymentDetails {
  const key = (input.paidOn ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return { ok: false, error: "Enter the date the money was paid." };
  const paidOn = new Date(`${key}T00:00:00.000Z`); // UTC midnight of the India day
  if (Number.isNaN(paidOn.getTime()) || paidOn.toISOString().slice(0, 10) !== key) return { ok: false, error: "Enter a valid payment date." };
  if (key > todayIstKey(now)) return { ok: false, error: "The payment date can't be in the future." };

  const mode = (input.paymentMode ?? "").trim().toUpperCase();
  if (!(PAYMENT_MODES as readonly string[]).includes(mode)) {
    return { ok: false, error: "Pick how it was paid: NEFT, RTGS, IMPS, UPI, cheque, cash or other." };
  }
  const ref = (input.transactionRef ?? "").trim();
  if (!ref && mode !== "CASH") {
    return { ok: false, error: mode === "CHEQUE" ? "Enter the cheque number." : "Enter the UTR / transaction reference from the bank." };
  }
  if (ref.length > 100) return { ok: false, error: "The reference is too long (100 characters at most)." };
  return { ok: true, paidOn, paidOnKey: key, paymentMode: mode, transactionRef: ref || null };
}

/** Amount in rupees: > 0, at most 2 decimals. Accepts "30,000" / "₹30000". */
export function parseRupees(value: unknown): number | null {
  const raw = typeof value === "string" ? value.replace(/[,\s₹]/g, "") : value;
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return null;
  return round2(n);
}

/** Month key "YYYY-MM" → [start, end) as UTC-midnight dates (how @db.Date days are stored). */
export function monthRange(key: string | null | undefined): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec((key ?? "").trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  return { start: new Date(Date.UTC(y, mo - 1, 1)), end: new Date(Date.UTC(y, mo, 1)) };
}
