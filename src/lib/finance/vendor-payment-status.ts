// ============================================================
// Vendor payment status — one rule, used by Vendor Payments, the monthly
// transaction register and the quotation's vendor section.
//   Payment Pending       nothing paid yet
//   Partial Payment Made  something paid, something still outstanding
//   Full Payment Made     outstanding is zero
// Paid-ness is DERIVED from PAID payouts (+ netted advances); never stored.
// ============================================================

export type VendorPaymentStatus = "PENDING" | "PARTIAL" | "FULL" | "CANCELLED";

export const VENDOR_PAYMENT_STATUS_LABEL: Record<VendorPaymentStatus, string> = {
  PENDING: "Payment Pending",
  PARTIAL: "Partial Payment Made",
  FULL: "Full Payment Made",
  CANCELLED: "Cancelled",
};

export const VENDOR_PAYMENT_STATUS_HUE: Record<VendorPaymentStatus, "amber" | "sky" | "emerald" | "slate"> = {
  PENDING: "amber",
  PARTIAL: "sky",
  FULL: "emerald",
  CANCELLED: "slate",
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** amount owed, Σ PAID payouts, advances netted in → paid / outstanding / status. */
export function vendorPaymentSummary(args: {
  amount: number;
  paidPayouts: number;
  nettedAdvance?: number;
  cancelled?: boolean;
}): { amount: number; paid: number; outstanding: number; status: VendorPaymentStatus } {
  const amount = round2(Math.max(0, args.amount));
  const paid = round2(Math.max(0, args.paidPayouts) + Math.max(0, args.nettedAdvance ?? 0));
  const outstanding = round2(Math.max(0, amount - paid));
  if (args.cancelled) return { amount, paid, outstanding: 0, status: "CANCELLED" };
  const status: VendorPaymentStatus = paid <= 0.004 ? "PENDING" : outstanding <= 0.004 ? "FULL" : "PARTIAL";
  return { amount, paid, outstanding, status };
}

export const PAYMENT_MODES = ["NEFT", "RTGS", "IMPS", "UPI", "CHEQUE", "CASH", "OTHER"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
