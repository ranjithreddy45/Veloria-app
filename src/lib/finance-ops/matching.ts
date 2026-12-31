// ============================================================
// finance-ops step 3: match receipts to bank lines (spec §7).
// Pure. Reference number first, then amount and date. A match is made
// automatically only when it is certain; anything uncertain is a suggestion
// that Finance confirms in the Daily close. Never matches silently.
//
// Certain:
//   - the receipt's reference (UTR, transaction id, receipt number, 6+
//     letters/digits) appears in exactly one free bank line, with the same amount;
//   - or exactly one free bank line has the same amount within a day of the
//     receipt, and that line has no other receipt it could be.
// Suggested: a reference match with a different amount; the same amount with
// several candidates or 2–3 days apart.
// Cash is not matched here: it is deposited (Daily close), see STEP3.md.
// ============================================================

import { daysBetween } from "./chase";

export interface ReceiptFact {
  id: string;
  amount: number;
  /** IST day the receipt was recorded. */
  day: string;
  method: string;
  /** Reference numbers on the receipt (transaction id, receipt number, UTR in notes). */
  refs: string[];
}

export interface BankLineFact {
  id: string;
  day: string;
  credit: number;
  reference: string | null;
  description: string;
}

export type MatchHow = "REFERENCE" | "AMOUNT_DATE";

export interface MatchOutcome {
  auto: { paymentId: string; bankTxnId: string; how: MatchHow }[];
  suggestions: { paymentId: string; bankTxnId: string; why: string }[];
}

const paise = (n: number) => Math.round(n * 100);
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Reference-like tokens in free text (UTR numbers, transaction ids): 6+ letters/digits with at least 4 digits. */
export function refsIn(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set((text.match(/[A-Za-z0-9]{6,}/g) ?? []).filter((t) => (t.match(/\d/g) ?? []).length >= 4).map(norm))];
}

/**
 * Window for amount + date: the bank line may be up to 3 days before the
 * receipt (money in on a Saturday, receipt written on Monday) and 4 days after
 * (a Friday transfer credited on Tuesday after a Monday holiday). Anything
 * more than a day apart is only ever a suggestion.
 */
const EARLY = -3;
const LATE = 4;

export function matchReceipts(receipts: ReceiptFact[], lines: BankLineFact[]): MatchOutcome {
  const out: MatchOutcome = { auto: [], suggestions: [] };
  const freeLines = new Map(lines.filter((l) => l.credit > 0).map((l) => [l.id, l]));
  const todo = new Map(receipts.filter((r) => r.method !== "CASH" && r.amount > 0).map((r) => [r.id, r]));
  const hay = new Map([...freeLines.values()].map((l) => [l.id, norm(`${l.reference ?? ""} ${l.description}`)]));

  // 1. Reference first.
  for (const r of [...todo.values()]) {
    const refs = r.refs.map(norm).filter((x) => x.length >= 6);
    if (!refs.length) continue;
    const hits = [...freeLines.values()].filter((l) => refs.some((ref) => hay.get(l.id)!.includes(ref)));
    if (hits.length !== 1) continue;
    const l = hits[0];
    // Same reference but a different amount is not offered as a match: a match
    // needs the same amount (confirmMatch refuses otherwise), so Finance asks instead.
    if (paise(l.credit) !== paise(r.amount)) continue;
    out.auto.push({ paymentId: r.id, bankTxnId: l.id, how: "REFERENCE" });
    freeLines.delete(l.id);
    todo.delete(r.id);
  }

  // 2. Amount and date.
  const gap = (r: ReceiptFact, l: BankLineFact) => daysBetween(r.day, l.day);
  const candidates = (r: ReceiptFact) =>
    [...freeLines.values()].filter((l) => paise(l.credit) === paise(r.amount) && gap(r, l) >= EARLY && gap(r, l) <= LATE);
  const certain: { r: ReceiptFact; l: BankLineFact }[] = [];
  for (const r of todo.values()) {
    const c = candidates(r);
    if (c.length !== 1) continue;
    const l = c[0];
    const rivals = [...todo.values()].filter((o) => o.id !== r.id && candidates(o).some((x) => x.id === l.id));
    if (rivals.length === 0 && Math.abs(gap(r, l)) <= 1) certain.push({ r, l });
  }
  for (const { r, l } of certain) {
    out.auto.push({ paymentId: r.id, bankTxnId: l.id, how: "AMOUNT_DATE" });
    freeLines.delete(l.id);
    todo.delete(r.id);
  }
  // The rest: suggest the closest free line with the same amount, one receipt per line.
  const ordered = [...todo.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  for (const r of ordered) {
    const c = candidates(r).sort((a, b) => Math.abs(gap(r, a)) - Math.abs(gap(r, b)));
    if (!c.length) continue;
    const l = c[0];
    const d = Math.abs(gap(r, l));
    out.suggestions.push({
      paymentId: r.id,
      bankTxnId: l.id,
      why: c.length > 1 ? "Same amount; more than one bank line could be it" : d === 0 ? "Same amount and day; another receipt could be it" : `Same amount, ${d} ${d === 1 ? "day" : "days"} apart`,
    });
    freeLines.delete(l.id);
  }
  return out;
}

/** A Razorpay receipt with its gateway payment id is matched to the gateway entry. */
export function gatewayMatched(r: { method: string; transactionId: string | null }): boolean {
  return r.method === "RAZORPAY" && !!r.transactionId && r.transactionId.startsWith("pay_");
}
