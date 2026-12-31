// ============================================================
// finance-ops: load the facts the checks need (DECISIONS F7, F8, F10).
// Read-only. One query per table, joined in memory.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { paymentChecks, type CheckResult, type PaymentFacts, type PayoutType } from "@/lib/finance-ops/checks";
import { lastLineOfDay } from "@/lib/finance-ops/bank-balance";

type Db = Prisma.TransactionClient | typeof prisma;

const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

/** A quotation counts as an approved order once approved and not replaced by a newer revision. */
const ORDER_QUOTE_STATUSES = ["APPROVED", "SENT", "CONVERTED"] as const;

export interface PaymentRow extends PaymentFacts {
  payee: string;
  billNumber: string | null;
  eventName: string | null;
  runId: string | null;
  runAddedById: string | null;
  bankAccountId: string | null;
  approvedById: string | null;
  approvalCancelReason: string | null;
  check: CheckResult;
}

export async function loadPaymentRows(db: Db, where: Prisma.PayoutWhereInput, preparerId: string | null): Promise<PaymentRow[]> {
  const payouts = await db.payout.findMany({
    where,
    orderBy: [{ createdAt: "asc" }],
    select: {
      id: true, type: true, status: true, amount: true, vendorId: true, createdById: true, isAdvance: true,
      holdReason: true, billId: true, runId: true, runAddedById: true, bankAccountId: true, approvedById: true, approvalCancelReason: true,
      description: true, vendor: { select: { name: true } },
    },
  });
  if (payouts.length === 0) return [];

  const billIds = [...new Set(payouts.map((p) => p.billId).filter((x): x is string => !!x))];
  const vendorIds = [...new Set(payouts.map((p) => p.vendorId).filter((x): x is string => !!x))];

  const [bills, works, accounts, onBills] = await Promise.all([
    billIds.length
      ? db.vendorBill.findMany({
          where: { id: { in: billIds } },
          select: { id: true, vendorId: true, amount: true, nettedAdvanceAmount: true, status: true, createdById: true, billNumber: true, eventName: true, source: true, quotationId: true, quotedQty: true, unitCost: true, bookingVendorId: true },
        })
      : [],
    billIds.length ? db.finWorkConfirmation.findMany({ where: { billId: { in: billIds } }, select: { billId: true, confirmedById: true } }) : [],
    vendorIds.length ? db.finVendorBankAccount.findMany({ where: { vendorId: { in: vendorIds }, status: { in: ["ACTIVE", "PENDING"] } }, select: { id: true, vendorId: true, status: true } }) : [],
    billIds.length
      ? db.payout.findMany({ where: { billId: { in: billIds }, status: { in: ["APPROVED", "PAID"] } }, select: { id: true, billId: true, amount: true } })
      : [],
  ]);

  const quoteIds = [...new Set(bills.map((b) => b.quotationId).filter((x): x is string => !!x))];
  const bvIds = [...new Set(bills.map((b) => b.bookingVendorId).filter((x): x is string => !!x))];
  const [quotes, bookingVendors] = await Promise.all([
    quoteIds.length
      ? db.salesQuotation.findMany({ where: { id: { in: quoteIds } }, select: { id: true, status: true, approvedAt: true, supersededAt: true } })
      : [],
    bvIds.length ? db.bookingVendor.findMany({ where: { id: { in: bvIds } }, select: { id: true, vendorId: true, agreedRate: true } }) : [],
  ]);

  const billById = new Map(bills.map((b) => [b.id, b]));
  const workByBill = new Map(works.map((w) => [w.billId, w]));
  const quoteById = new Map(quotes.map((q) => [q.id, q]));
  const bvById = new Map(bookingVendors.map((v) => [v.id, v]));

  return payouts.map((p) => {
    const b = p.billId ? billById.get(p.billId) : undefined;
    let order: PaymentFacts["order"] = null;
    if (b) {
      const q = b.quotationId ? quoteById.get(b.quotationId) : undefined;
      if (q && q.approvedAt && !q.supersededAt && (ORDER_QUOTE_STATUSES as readonly string[]).includes(q.status) && b.quotedQty != null && b.unitCost != null) {
        order = { vendorId: b.vendorId, amount: b.quotedQty * num(b.unitCost) };
      } else if (b.bookingVendorId) {
        const bv = bvById.get(b.bookingVendorId);
        if (bv && num(bv.agreedRate) > 0) order = { vendorId: bv.vendorId, amount: num(bv.agreedRate) };
      }
    }
    const vendorAccounts = accounts.filter((a) => a.vendorId === p.vendorId);
    const facts: PaymentFacts = {
      id: p.id,
      type: p.type as PayoutType,
      status: p.status,
      amount: num(p.amount),
      vendorId: p.vendorId,
      createdById: p.createdById,
      isAdvance: p.isAdvance,
      holdReason: p.holdReason,
      bill: b ? { id: b.id, vendorId: b.vendorId, amount: num(b.amount), status: b.status, createdById: b.createdById, netted: num(b.nettedAdvanceAmount) } : null,
      order,
      work: b && workByBill.get(b.id) ? { confirmedById: workByBill.get(b.id)!.confirmedById } : null,
      otherPaidOnBill: b ? onBills.filter((o) => o.billId === b.id && o.id !== p.id).reduce((n, o) => n + num(o.amount), 0) : 0,
      bank: {
        activeId: vendorAccounts.find((a) => a.status === "ACTIVE")?.id ?? null,
        pendingChange: vendorAccounts.some((a) => a.status === "PENDING"),
      },
    };
    return {
      ...facts,
      payee: p.vendor?.name ?? p.description ?? (p.type === "OWNER_PAYOUT" ? "Owner payout" : "Payment"),
      billNumber: b?.billNumber ?? null,
      eventName: b?.eventName ?? null,
      runId: p.runId,
      runAddedById: p.runAddedById,
      bankAccountId: p.bankAccountId,
      approvedById: p.approvedById,
      approvalCancelReason: p.approvalCancelReason,
      check: paymentChecks(facts, p.runAddedById ?? preparerId ?? p.createdById),
    };
  });
}

/**
 * The bank balance from the latest imported statement (DECISIONS F10): the
 * newest bank line's running balance, else the newest statement's closing
 * balance. Null when nothing has been imported. Lines of one day can share a
 * date and be listed either way round, so the line that closed the day is
 * found from the running balances (lastLineOfDay), not the import order.
 */
export async function latestBankBalance(db: Db = prisma): Promise<{ amount: number; asOf: Date; certain: boolean } | null> {
  const [txn, stmt] = await Promise.all([
    db.finBankTxn.findFirst({ where: { runningBalance: { not: null } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], select: { bankAccountId: true, date: true } }),
    db.finBankStatement.findFirst({
      where: { deletedAt: null, closingBalance: { not: null } },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }, { createdAt: "desc" }],
      select: { closingBalance: true, periodYear: true, periodMonth: true },
    }),
  ]);
  if (txn) {
    const sameDay = await db.finBankTxn.findMany({
      where: { bankAccountId: txn.bankAccountId, date: txn.date, runningBalance: { not: null } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, runningBalance: true, credit: true, debit: true },
      take: 500,
    });
    const last = lastLineOfDay(sameDay.map((l, order) => ({ id: l.id, runningBalance: num(l.runningBalance), credit: num(l.credit), debit: num(l.debit), order })));
    if (last) return { amount: last.line.runningBalance, asOf: txn.date, certain: last.certain };
  }
  if (stmt?.closingBalance != null) return { amount: num(stmt.closingBalance), asOf: new Date(Date.UTC(stmt.periodYear, stmt.periodMonth, 0)), certain: true };
  return null;
}
