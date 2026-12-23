// ============================================================
// finance-ops: the bank balance today (review fix 11).
//
// The latest imported statement gives the balance on its own date. Money that
// moved after that date is not in it yet, and the forecast no longer sees it
// either (a paid payout leaves "going out", a received payment leaves "coming
// in"). So: statement balance + receipts after the statement date − payments
// made after it.
//   - Receipts: every completed receipt dated after the statement, except cash;
//     cash counts from the day Finance recorded it deposited (Daily close).
//     A receipt whose money is already in the statement is left out: it is
//     matched to a bank line up to the statement date, or an open line up to
//     that date has the same amount (not matched yet).
//   - Payments: payouts paid after the statement (not paid in cash), known
//     payments that left the bank after it and that no payout pays, and refunds
//     made after it (not in cash).
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { matchedReceiptIds } from "./close";
import { latestBankBalance } from "./payments";

type Db = Prisma.TransactionClient | typeof prisma;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const dateKey = (d: Date) => d.toISOString().slice(0, 10);
/** Start of the IST day after `key`, as an instant. */
const afterDay = (key: string) => new Date(Date.parse(`${shiftDayKey(key, 1)}T00:00:00+05:30`));
/** A bank line can be this many days before the receipt recorded for it. */
const LINE_LOOKBACK_DAYS = 7;

/**
 * Of these receipts, the ones whose money is already in the statement balance.
 * Unmatched ones are paired by amount, one line each. Receipts dated up to the
 * statement take their own lines first, so a new receipt of the same amount
 * is still counted as new money.
 */
async function alreadyInStatement(db: Db, receipts: { id: string; amount: number; dayKey: string }[], asOfKey: string): Promise<Set<string>> {
  const out = new Set<string>();
  if (!receipts.length) return out;
  const ids = receipts.map((r) => r.id);
  const lastDay = new Date(`${asOfKey}T23:59:59.999Z`);
  const firstKey = receipts.reduce((k, r) => (r.dayKey < k ? r.dayKey : k), receipts[0].dayKey);
  const [ours, entries, allMatched, open] = await Promise.all([
    db.finReceiptMatch.findMany({ where: { paymentId: { in: ids }, bankTxnId: { not: null } }, select: { paymentId: true, bankTxnId: true } }),
    db.finJournalEntry.findMany({ where: { sourceModule: "RECEIVABLE", sourceRefId: { in: ids }, status: "POSTED", reversalOfId: null }, select: { id: true, sourceRefId: true } }),
    db.finReceiptMatch.findMany({ where: { bankTxnId: { not: null } }, select: { bankTxnId: true } }),
    db.finBankTxn.findMany({
      where: { status: "UNMATCHED", credit: { gt: 0 }, date: { gte: new Date(`${shiftDayKey(firstKey, -LINE_LOOKBACK_DAYS)}T00:00:00Z`), lte: lastDay } },
      orderBy: [{ date: "desc" }, { id: "asc" }],
      select: { id: true, credit: true, date: true },
    }),
  ]);
  const paymentOfEntry = new Map(entries.map((e) => [e.id, e.sourceRefId!]));
  const paymentOfLine = new Map(ours.map((m) => [m.bankTxnId!, m.paymentId]));
  const lines = await db.finBankTxn.findMany({
    where: { OR: [{ id: { in: [...paymentOfLine.keys()] } }, { matchedEntryId: { in: [...paymentOfEntry.keys()] }, status: { in: ["MATCHED", "RECONCILED"] } }] },
    select: { id: true, date: true, matchedEntryId: true },
  });
  const matched = new Set<string>();
  for (const l of lines) {
    const paymentId = paymentOfLine.get(l.id) ?? (l.matchedEntryId ? paymentOfEntry.get(l.matchedEntryId) : undefined);
    if (!paymentId) continue;
    matched.add(paymentId);
    if (dateKey(l.date) <= asOfKey) out.add(paymentId);
  }
  const used = new Set(allMatched.map((m) => m.bankTxnId!));
  if (open.some((l) => !used.has(l.id))) {
    const since = afterDay(shiftDayKey(firstKey, -2 * LINE_LOOKBACK_DAYS - 1));
    const upTo = afterDay(asOfKey);
    const earlier = (
      await db.payment.findMany({
        where: { id: { notIn: ids }, status: { in: ["COMPLETED", "REFUNDED"] }, method: { not: "CASH" }, OR: [{ paidAt: { gte: since, lt: upTo } }, { paidAt: null, createdAt: { gte: since, lt: upTo } }] },
        select: { id: true, amount: true, paidAt: true, createdAt: true },
      })
    ).map((p) => ({ id: p.id, amount: num(p.amount), at: Date.parse(istDayKey(p.paidAt ?? p.createdAt)) }));
    const done = await matchedReceiptIds(earlier.map((p) => p.id), db);
    for (const r of earlier) {
      if (done.has(r.id)) continue;
      const gap = (l: (typeof open)[number]) => Math.abs(l.date.getTime() - r.at);
      const line = open
        .filter((l) => !used.has(l.id) && Math.abs(num(l.credit) - r.amount) < 0.01 && gap(l) <= LINE_LOOKBACK_DAYS * 86_400_000)
        .sort((a, b) => gap(a) - gap(b))[0];
      if (line) used.add(line.id);
    }
  }
  for (const r of receipts) {
    if (matched.has(r.id)) continue;
    const line = open.find((l) => !used.has(l.id) && Math.abs(num(l.credit) - r.amount) < 0.01 && dateKey(l.date) >= shiftDayKey(r.dayKey, -LINE_LOOKBACK_DAYS));
    if (!line) continue;
    used.add(line.id);
    out.add(r.id);
  }
  return out;
}

export interface BankToday {
  /** Statement balance + received since − paid since. */
  amount: number;
  /** The balance on the statement's last day. */
  statement: number;
  /** The statement's last day (YYYY-MM-DD). */
  asOfKey: string;
  asOf: Date;
  certain: boolean;
  receivedSince: number;
  paidSince: number;
}

export async function bankToday(db: Db, now: Date): Promise<BankToday | null> {
  const b = await latestBankBalance(db);
  if (!b) return null;
  const asOfKey = dateKey(b.asOf);
  const todayKey = istDayKey(now);
  if (asOfKey >= todayKey) return { amount: b.amount, statement: b.amount, asOfKey, asOf: b.asOf, certain: b.certain, receivedSince: 0, paidSince: 0 };
  const from = afterDay(asOfKey);
  const to = afterDay(todayKey);
  const fromDate = new Date(`${shiftDayKey(asOfKey, 1)}T00:00:00Z`);
  const toDate = new Date(`${shiftDayKey(todayKey, 1)}T00:00:00Z`);

  const [pays, refunds, deposits, payouts, dues] = await Promise.all([
    // A receipt refunded since still came in; its refund is taken off below.
    db.payment.findMany({
      where: { status: { in: ["COMPLETED", "REFUNDED"] }, method: { not: "CASH" }, OR: [{ paidAt: { gte: from, lt: to } }, { paidAt: null, createdAt: { gte: from, lt: to } }] },
      select: { id: true, amount: true, paidAt: true, createdAt: true },
    }),
    db.payment.findMany({ where: { status: "REFUNDED", method: { not: "CASH" }, refundedAt: { gte: from, lt: to } }, select: { amount: true } }),
    db.finReceiptExplanation.findMany({ where: { kind: "CASH_NOT_BANKED", answer: "DEPOSITED" }, select: { refId: true, at: true } }),
    db.payout.findMany({
      where: {
        status: "PAID",
        OR: [{ paymentMode: null }, { paymentMode: { not: "CASH" } }],
        AND: [{ OR: [{ paidOn: { gte: fromDate, lt: toDate } }, { paidOn: null, paidAt: { gte: from, lt: to } }] }],
      },
      select: { amount: true },
    }),
    // The day it left the bank, which can be before the day it was marked paid.
    db.finDuePayment.findMany({
      where: { cancelledAt: null, payoutId: null, OR: [{ paidAt: { not: null }, bankPaidOn: { gte: fromDate, lt: toDate } }, { bankPaidOn: null, paidAt: { gte: from, lt: to } }] },
      select: { amount: true },
    }),
  ]);

  // Cash: the first time it was recorded deposited, when that is after the statement.
  const firstDeposit = new Map<string, Date>();
  for (const d of deposits) {
    const seen = firstDeposit.get(d.refId);
    if (!seen || d.at < seen) firstDeposit.set(d.refId, d.at);
  }
  const depositedIds = [...firstDeposit].filter(([, at]) => at >= from && at < to).map(([id]) => id);
  const cash = depositedIds.length
    ? await db.payment.findMany({ where: { id: { in: depositedIds }, status: "COMPLETED", method: "CASH" }, select: { id: true, amount: true } })
    : [];

  const receipts = [
    ...pays.map((p) => ({ id: p.id, amount: num(p.amount), dayKey: istDayKey(p.paidAt ?? p.createdAt) })),
    ...cash.map((p) => ({ id: p.id, amount: num(p.amount), dayKey: istDayKey(firstDeposit.get(p.id)!) })),
  ];
  const already = await alreadyInStatement(db, receipts, asOfKey);
  const receivedSince = Math.round(receipts.reduce((n, r) => (already.has(r.id) ? n : n + r.amount), 0));
  const paidSince = Math.round([...payouts, ...dues, ...refunds].reduce((n, x) => n + num(x.amount), 0));
  return { amount: b.amount + receivedSince - paidSince, statement: b.amount, asOfKey, asOf: b.asOf, certain: b.certain, receivedSince, paidSince };
}
