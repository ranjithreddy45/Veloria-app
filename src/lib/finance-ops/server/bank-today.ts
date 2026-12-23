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

type InReceipt = { id: string; amount: number; dayKey: string };

/**
 * Of these receipts, the ones whose money is already in the statement balance.
 *
 * A bank line belongs to the receipt it is matched to, while that receipt
 * stands or was refunded (the money did come in). A line of a cancelled receipt
 * is open again, also when it was confirmed by hand: the corrected receipt is
 * for that same money. Receipts that own no line are paired with open lines by
 * amount, one line each. Receipts and cash deposits dated up to the statement
 * take theirs first, so a new receipt of the same amount still counts as new.
 */
async function alreadyInStatement(db: Db, receipts: InReceipt[], deposits: Map<string, Date>, asOfKey: string): Promise<Set<string>> {
  const out = new Set<string>();
  if (!receipts.length) return out;
  const ids = receipts.map((r) => r.id);
  const firstKey = receipts.reduce((k, r) => (r.dayKey < k ? r.dayKey : k), receipts[0].dayKey);
  const sinceKey = shiftDayKey(firstKey, -2 * LINE_LOOKBACK_DAYS);
  const [matches, theirEntries] = await Promise.all([
    db.finReceiptMatch.findMany({ where: { bankTxnId: { not: null } }, select: { paymentId: true, bankTxnId: true } }),
    db.finJournalEntry.findMany({ where: { sourceModule: "RECEIVABLE", sourceRefId: { in: ids }, reversalOfId: null }, select: { id: true } }),
  ]);
  const wanted = new Set(ids);
  const lines = await db.finBankTxn.findMany({
    where: {
      credit: { gt: 0 },
      status: { not: "IGNORED" },
      OR: [
        { date: { gte: new Date(`${shiftDayKey(sinceKey, -LINE_LOOKBACK_DAYS)}T00:00:00Z`), lte: new Date(`${asOfKey}T23:59:59.999Z`) } },
        { id: { in: matches.filter((m) => wanted.has(m.paymentId)).map((m) => m.bankTxnId!) } },
        { matchedEntryId: { in: theirEntries.map((e) => e.id) } },
      ],
    },
    orderBy: [{ date: "desc" }, { id: "asc" }],
    select: { id: true, credit: true, date: true, matchedEntryId: true },
  });

  // Who each line belongs to. The entry may be reversed by now (a cancel or refund).
  const entries = await db.finJournalEntry.findMany({
    where: { id: { in: [...new Set(lines.flatMap((l) => (l.matchedEntryId ? [l.matchedEntryId] : [])))] }, sourceModule: "RECEIVABLE", reversalOfId: null, sourceRefId: { not: null } },
    select: { id: true, sourceRefId: true },
  });
  const byEntry = new Map(entries.map((e) => [e.id, e.sourceRefId!]));
  const byMatch = new Map(matches.map((m) => [m.bankTxnId!, m.paymentId]));
  const tied = lines.map((l) => [byMatch.get(l.id), l.matchedEntryId ? byEntry.get(l.matchedEntryId) : undefined].filter((x): x is string => !!x));
  const stands = new Set((await db.payment.findMany({ where: { id: { in: [...new Set(tied.flat())] }, status: { in: ["COMPLETED", "REFUNDED"] } }, select: { id: true } })).map((p) => p.id));
  const owns = new Set<string>();
  const open: typeof lines = [];
  lines.forEach((l, i) => {
    const owners = tied[i].filter((id) => stands.has(id));
    for (const id of owners) {
      owns.add(id);
      if (dateKey(l.date) <= asOfKey) out.add(id);
    }
    // Matched to something that is not a receipt (interest, a refund we got): never open.
    const other = !!l.matchedEntryId && !byEntry.has(l.matchedEntryId);
    if (!owners.length && !other && dateKey(l.date) <= asOfKey) open.push(l);
  });
  if (!open.length) return out;

  const used = new Set<string>();
  const sameAmount = (l: (typeof lines)[number], amount: number) => !used.has(l.id) && Math.abs(num(l.credit) - amount) < 0.01;

  // Receipts and cash deposits dated up to the statement take their lines first.
  const since = new Date(Date.parse(`${sinceKey}T00:00:00+05:30`));
  const upTo = afterDay(asOfKey);
  const banked = [...deposits].filter(([id, at]) => at >= since && at < upTo && !wanted.has(id)).map(([id]) => id);
  const select = { id: true, amount: true, paidAt: true, createdAt: true } as const;
  const [byBank, byCash] = await Promise.all([
    db.payment.findMany({
      where: { id: { notIn: ids }, status: { in: ["COMPLETED", "REFUNDED"] }, method: { not: "CASH" }, OR: [{ paidAt: { gte: since, lt: upTo } }, { paidAt: null, createdAt: { gte: since, lt: upTo } }] },
      select,
    }),
    db.payment.findMany({ where: { id: { in: banked }, status: { in: ["COMPLETED", "REFUNDED"] }, method: "CASH" }, select }),
  ]);
  const earlier = [
    ...byBank.map((p) => ({ id: p.id, amount: num(p.amount), at: Date.parse(istDayKey(p.paidAt ?? p.createdAt)) })),
    ...byCash.map((p) => ({ id: p.id, amount: num(p.amount), at: Date.parse(istDayKey(deposits.get(p.id)!)) })),
  ];
  const done = await matchedReceiptIds(earlier.map((p) => p.id), db);
  for (const r of earlier) {
    if (owns.has(r.id) || done.has(r.id)) continue;
    const gap = (l: (typeof lines)[number]) => Math.abs(l.date.getTime() - r.at);
    const line = open.filter((l) => sameAmount(l, r.amount) && gap(l) <= LINE_LOOKBACK_DAYS * 86_400_000).sort((a, b) => gap(a) - gap(b))[0];
    if (line) used.add(line.id);
  }
  for (const r of receipts) {
    if (owns.has(r.id)) continue;
    const line = open.find((l) => sameAmount(l, r.amount) && dateKey(l.date) >= shiftDayKey(r.dayKey, -LINE_LOOKBACK_DAYS));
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
  const already = await alreadyInStatement(db, receipts, firstDeposit, asOfKey);
  const receivedSince = Math.round(receipts.reduce((n, r) => (already.has(r.id) ? n : n + r.amount), 0));
  const paidSince = Math.round([...payouts, ...dues, ...refunds].reduce((n, x) => n + num(x.amount), 0));
  return { amount: b.amount + receivedSince - paidSince, statement: b.amount, asOfKey, asOf: b.asOf, certain: b.certain, receivedSince, paidSince };
}
