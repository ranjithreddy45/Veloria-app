// ============================================================
// The amount a public /pay link actually charges.
//
// Part payments are rounded to whole rupees, but the balance itself often
// carries paise (per-plate x guests, GST at 2.5%+2.5%, discount %). Rounding
// the full balance up made it bigger than what's owed ("Invalid payment
// amount"), and rounding it down left a few paise that could never be paid
// online (Razorpay's minimum is Rs 1). So whenever the rounded amount would
// leave less than Rs 1 owing, charge the exact balance to the paisa.
// ============================================================

/** Razorpay won't create an order below Rs 1 (100 paise). */
export const MIN_ONLINE_PAYMENT = 1;

export type PublicPayAmount =
  | { ok: true; pay: number }
  | { ok: false; reason: "invalid" | "below_minimum" };

const round2 = (n: number) => Math.round(n * 100) / 100;

export function resolvePublicPayAmount(requested: number, balanceDue: number): PublicPayAmount {
  const req = Number(requested);
  const balance = round2(Number(balanceDue));
  if (!Number.isFinite(req) || !Number.isFinite(balance) || req <= 0 || balance <= 0) {
    return { ok: false, reason: "invalid" };
  }
  // A request well above the balance is a stale page or a tampered amount —
  // refuse it rather than silently charging something else. Up to a rupee
  // over is just the page's own whole-rupee rounding of the balance.
  if (req > balance + 1) return { ok: false, reason: "invalid" };

  let pay = Math.round(req);
  // Paying this would leave under Rs 1 (or go over): take the exact balance.
  if (balance - pay < MIN_ONLINE_PAYMENT) pay = balance;
  if (pay < MIN_ONLINE_PAYMENT) return { ok: false, reason: "below_minimum" };
  return { ok: true, pay };
}
