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
//   - Payments: payouts paid after the statement (not paid in cash), and known
//     payments marked paid after it that no payout pays.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { latestBankBalance } from "./payments";

type Db = Prisma.TransactionClient | typeof prisma;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const dateKey = (d: Date) => d.toISOString().slice(0, 10);
/** Start of the IST day after `key`, as an instant. */
const afterDay = (key: string) => new Date(Date.parse(`${shiftDayKey(key, 1)}T00:00:00+05:30`));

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

  const [pays, deposits, payouts, dues] = await Promise.all([
    db.payment.findMany({
      where: { status: "COMPLETED", method: { not: "CASH" }, OR: [{ paidAt: { gte: from, lt: to } }, { paidAt: null, createdAt: { gte: from, lt: to } }] },
      select: { amount: true },
    }),
    db.finReceiptExplanation.findMany({ where: { kind: "CASH_NOT_BANKED", answer: "DEPOSITED" }, select: { refId: true, at: true } }),
    db.payout.findMany({
      where: {
        status: "PAID",
        OR: [{ paymentMode: null }, { paymentMode: { not: "CASH" } }],
        AND: [{ OR: [{ paidOn: { gte: fromDate, lt: toDate } }, { paidOn: null, paidAt: { gte: from, lt: to } }] }],
      },
      select: { amount: true },
    }),
    db.finDuePayment.findMany({ where: { cancelledAt: null, payoutId: null, paidAt: { gte: from, lt: to } }, select: { amount: true } }),
  ]);

  // Cash: the first time it was recorded deposited, when that is after the statement.
  const firstDeposit = new Map<string, Date>();
  for (const d of deposits) {
    const seen = firstDeposit.get(d.refId);
    if (!seen || d.at < seen) firstDeposit.set(d.refId, d.at);
  }
  const depositedIds = [...firstDeposit].filter(([, at]) => at >= from && at < to).map(([id]) => id);
  const cash = depositedIds.length
    ? await db.payment.findMany({ where: { id: { in: depositedIds }, status: "COMPLETED", method: "CASH" }, select: { amount: true } })
    : [];

  const receivedSince = Math.round(pays.reduce((n, p) => n + num(p.amount), 0) + cash.reduce((n, p) => n + num(p.amount), 0));
  const paidSince = Math.round(payouts.reduce((n, p) => n + num(p.amount), 0) + dues.reduce((n, d) => n + num(d.amount), 0));
  return { amount: b.amount + receivedSince - paidSince, statement: b.amount, asOfKey, asOf: b.asOf, certain: b.certain, receivedSince, paidSince };
}
