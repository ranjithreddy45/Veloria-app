import { istDayKey } from "@/lib/crm/ist-month";
import { checkAdvance } from "@/lib/sales/advance-gate";

// ============================================================
// When did a booking's advance come in? Pure.
// ------------------------------------------------------------
// "Achieved" for the sales team is the value of the bookings the customer has
// paid for, not the leads somebody marked Won (owner, 19 Dec 2026). A booking
// counts on the day its FIRST payment came in (owner, 21 Dec 2026): a balance
// paid months after a small token is not a new booking. advanceReachedAt is
// the 30% that confirms a slot (advance-gate.ts).
// ============================================================

export interface Money {
  amount: unknown;
  paidAt: Date | null;
  createdAt: Date;
}

/** When the payments first added up to the advance. Null = not yet. */
export function advanceReachedAt(total: number, payments: readonly Money[]): Date | null {
  if (!(total > 0)) return null;
  const inOrder = payments.map((p) => ({ at: p.paidAt ?? p.createdAt, amount: Number(p.amount) })).sort((a, b) => a.at.getTime() - b.at.getTime());
  let paid = 0;
  for (const p of inOrder) {
    paid += p.amount;
    if (checkAdvance({ bookingTotal: total, paid }).ok) return p.at;
  }
  return null;
}

/** When the customer first paid anything. Null = nothing paid yet. */
export function firstPaidAt(payments: readonly Money[]): Date | null {
  let first: Date | null = null;
  for (const p of payments) {
    if (!(Number(p.amount) > 0)) continue;
    const at = p.paidAt ?? p.createdAt;
    if (!first || at < first) first = at;
  }
  return first;
}

/**
 * Money for an event that was over before the month began is an old bill being
 * settled or entered late, not a sale of this month. No date = cannot tell, so no.
 */
export function isSaleOfItsMonth(reachedAt: Date, eventDate: Date | null): boolean {
  return !!eventDate && istDayKey(eventDate).slice(0, 7) >= istDayKey(reachedAt).slice(0, 7);
}
