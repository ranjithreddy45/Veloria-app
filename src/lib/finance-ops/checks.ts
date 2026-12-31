// ============================================================
// finance-ops: is a payment ready for the MD, or held? (spec §2, DECISIONS F7–F9)
// Pure: the server loads the facts, this decides. Unit-tested in checks.test.ts.
// ============================================================

export type PayoutType = "VENDOR_PAYMENT" | "OWNER_PAYOUT" | "COMMISSION";

export interface PaymentFacts {
  id: string;
  type: PayoutType;
  status: string;
  amount: number;
  vendorId: string | null;
  createdById: string | null;
  isAdvance: boolean;
  /** Set by the system (e.g. BANK_CHANGED). */
  holdReason: string | null;
  /** `netted` = vendor advances already netted against the bill; the payable is amount − netted. */
  bill: { id: string; vendorId: string; amount: number; status: string; createdById: string | null; netted?: number } | null;
  /** The approved order behind the bill (quotation vendor line or booking-vendor agreed rate). */
  order: { vendorId: string; amount: number } | null;
  work: { confirmedById: string } | null;
  /** Other unpaid-or-paid payouts against the same bill (approved or paid), excluding this one. */
  otherPaidOnBill: number;
  /** The vendor's bank accounts: one ACTIVE expected; a PENDING one means a change is waiting. */
  bank: { activeId: string | null; pendingChange: boolean };
}

export interface CheckResult {
  ready: boolean;
  /** Proof is complete (order, bill, work, agreement): it may enter a run. Holds are separate. */
  canEnterRun: boolean;
  /** A vendor advance: no bill or work yet, so only outside a run, with a reason (owner, 23 Dec 2026; F20). */
  outsideRunOnly: boolean;
  /** Missing proof only (spec §2 lock 2). */
  proof: string[];
  /** Plain reasons, most important first. Empty when ready. */
  reasons: string[];
  /** What it says in "why" on the MD's list when ready. */
  summary: string;
}

const TOLERANCE = 0.5; // rupee rounding

export function rupees(n: number): string {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

export const HOLD_TEXT: Record<string, string> = {
  BANK_CHANGED: "Bank account changed: waiting for the call to the vendor and the MD",
};

/**
 * Lock 2 (no proof, no payment) plus the bank-change hold.
 * `preparerId` is whoever put the payment in the run (or created it).
 */
export function paymentChecks(p: PaymentFacts, preparerId: string | null): CheckResult {
  const proof: string[] = [];
  const other: string[] = [];
  if (p.holdReason) other.push(HOLD_TEXT[p.holdReason] ?? p.holdReason);
  if (p.status !== "PENDING") other.push(p.status === "APPROVED" ? "Already approved" : `Status is ${p.status.toLowerCase()}`);
  if (!(p.amount > 0)) proof.push("No amount");

  if (p.vendorId && p.type !== "VENDOR_PAYMENT") proof.push("A payment to a vendor must be a vendor payment, with its order, bill and confirmed work");

  if (p.type === "VENDOR_PAYMENT") {
    if (!p.vendorId) proof.push("No vendor");
    if (p.isAdvance) {
      // Nothing to prove yet: the reason and the MD's approval stand in for it.
      if (p.bill) proof.push("An advance can't be linked to a bill");
    } else if (!p.bill) {
      proof.push("No bill");
    } else {
      if (p.bill.status !== "APPROVED") proof.push("The bill is not approved");
      if (!p.order) proof.push("No approved order for this bill");
      if (p.vendorId && p.bill.vendorId !== p.vendorId) proof.push("The bill is for a different vendor");
      if (p.order && p.order.vendorId !== p.bill.vendorId) proof.push("The order and the bill are for different vendors");
      if (p.order && p.bill.amount > p.order.amount + TOLERANCE)
        proof.push(`The bill (${rupees(p.bill.amount)}) is more than the order (${rupees(p.order.amount)})`);
      const payable = p.bill.amount - (p.bill.netted ?? 0);
      if (p.amount + p.otherPaidOnBill > payable + TOLERANCE)
        proof.push(`Pays more than the bill: ${rupees(p.amount + p.otherPaidOnBill)} against ${rupees(payable)}${p.bill.netted ? " after advances" : ""}`);
      if (!p.work) proof.push("Nobody confirmed the work");
      else {
        if (preparerId && p.work.confirmedById === preparerId) proof.push("The person who confirmed the work also prepared this payment");
        if (p.bill.createdById && p.work.confirmedById === p.bill.createdById) proof.push("The person who confirmed the work also entered the bill");
      }
    }
  }
  if (p.vendorId) {
    if (p.bank.pendingChange && !p.holdReason) other.push(HOLD_TEXT.BANK_CHANGED);
    else if (!p.bank.activeId && !p.bank.pendingChange) other.push("No approved bank account for this vendor");
  }

  const reasons = [...new Set([...other, ...proof])];
  return {
    ready: reasons.length === 0,
    canEnterRun: proof.length === 0 && p.status === "PENDING",
    outsideRunOnly: p.type === "VENDOR_PAYMENT" && p.isAdvance,
    proof: [...new Set(proof)],
    reasons,
    summary: p.type === "VENDOR_PAYMENT" && p.isAdvance ? "Advance: no bill or confirmed work yet" : p.type === "VENDOR_PAYMENT" ? "Order, bill, work confirmed" : p.type === "OWNER_PAYOUT" ? "Owner payout" : "Commission",
  };
}

/**
 * Lock 1 (nobody pays alone): may this person approve this payment?
 * Returns the refusal, or null when allowed.
 */
export function approvalRefusal(
  actor: { userId: string; isMd: boolean },
  p: { createdById: string | null; preparedById: string | null },
): string | null {
  if (!actor.isMd) return "Only the MD approves payments.";
  if (p.createdById === actor.userId || p.preparedById === actor.userId) return "You prepared this payment, so you can't approve it.";
  return null;
}

/** IST calendar day key (YYYY-MM-DD) for an instant. */
export function istDay(d: Date): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** The working day before today (IST), Sunday off (spec §5 working hours). */
export function previousWorkingDay(now: Date): string {
  const d = new Date(`${istDay(now)}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0);
  return d.toISOString().slice(0, 10);
}

/**
 * May a hand-entered receipt carry this "date paid" (IST key) while Finance
 * controls are on? Today always; cash counted after closing may take the
 * previous working day (owner, 22 Dec 2026; DECISIONS F5).
 */
export function receiptDateAllowed(dayKey: string, method: string, now: Date): boolean {
  if (dayKey === istDay(now)) return true;
  return method === "CASH" && dayKey === previousWorkingDay(now);
}

/** The next Monday or Thursday (IST), today included. Runs are on those days (spec §7). */
export function nextRunDay(now: Date): string {
  const key = istDay(now);
  const d = new Date(`${key}T00:00:00Z`);
  for (let i = 0; i < 7; i++) {
    const dow = d.getUTCDay();
    if (dow === 1 || dow === 4) return d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return key;
}

export function runTitle(dayKey: string, kind: string = "RUN"): string {
  if (kind === "OUTSIDE_RUN") return "Payment outside a run";
  const dow = new Date(`${dayKey}T00:00:00Z`).getUTCDay();
  return `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][dow]} payments`;
}

/** "₹1.48L" for a lakh or more, "₹62,000" below. */
export function shortRupees(n: number): string {
  const r = Math.round(n);
  return Math.abs(r) >= 100_000 ? `₹${(r / 100_000).toFixed(2).replace(/\.?0+$/, "")}L` : rupees(r);
}

/** Last 4 digits only. */
export function maskAccount(no: string | null | undefined): string {
  if (!no) return "";
  const t = no.replace(/\s+/g, "");
  return t.length <= 4 ? t : `••••${t.slice(-4)}`;
}
