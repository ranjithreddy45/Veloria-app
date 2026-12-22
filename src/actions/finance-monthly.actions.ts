"use server";

// ============================================================
// Monthly Transactions (/finance/monthly) — one India month at a glance:
//   - bank statements Finance uploaded for the month (+ which accounts still
//     have none), optional CSV line import into Bank & Reconcile
//   - every vendor payment paid in the month, with the bill's position right
//     after that payment (the single rule in lib/finance/vendor-payment-status)
//   - vendor bills for events in or before the month still outstanding at
//     month end
//   - customer money in (completed payments) and refunds out
//
// View: finance:read (override-aware, like middleware).
// Upload / delete statements: SUPER_ADMIN / ADMIN / FINANCE — the same roles
// the Bank & Reconcile import (finance-bank.actions) allows.
//
// "use server": only async functions are exported (types are type-only).
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { sessionAllows } from "@/lib/permission-claims";
import { isStaffRole } from "@/lib/roles";
import { parseDataUrl, storeIncomingFile, toDataUrl } from "@/lib/storage/data-url";
import { vendorPaymentSummary, type VendorPaymentStatus } from "@/lib/finance/vendor-payment-status";
import { importBankCsv } from "@/actions/finance-bank.actions";
import {
  billStatusLine,
  checkStatementFile,
  cleanFileName,
  csvBytesToText,
  currentIstMonthKey,
  formatRupees,
  dayKeyOfDateOnly,
  istDayKeyOfInstant,
  istMonthRange,
  lastDayKeyOfMonth,
  missingStatementAccounts,
  monthKeyOf,
  monthLabel,
  monthTotals,
  paidUpTo,
  parseMonthKey,
  parseRupeeInput,
  payoutPaidDayKey,
  runningBillStatus,
  shiftMonthKey,
  type BillPaymentInput,
} from "@/app/(dashboard)/finance/monthly/_lib/monthly";
import { MONEY_REFUSED, moneyRefused } from "@/lib/finance-ops/server/actor";

type Result<T> = { success: true; data: T } | { success: false; error: string };

const MANAGE_ROLES = ["SUPER_ADMIN", "ADMIN", "FINANCE"];
const ROW_CAP = 2000;

const num = (d: Prisma.Decimal | number | null | undefined) => (d === null || d === undefined ? 0 : Number(d));
const round2 = (n: number) => Math.round(n * 100) / 100;

async function viewer() {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id || !isStaffRole(user.role)) return null;
  const canRead = sessionAllows(session, "finance:read");
  return { id: user.id, role: user.role ?? "", canRead, canManage: canRead && MANAGE_ROLES.includes(user.role ?? "") };
}

// ------------------------------------------------------------
// Shapes handed to the page (plain JSON: numbers + strings only)
// ------------------------------------------------------------

export type MonthlyStatementRow = {
  id: string;
  bankAccountId: string | null;
  bankName: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  openingBalance: number | null;
  closingBalance: number | null;
  notes: string | null;
  importedTxnCount: number | null;
  uploadedBy: string;
  uploadedAt: string; // ISO instant
};

export type MonthlyVendorPaymentRow = {
  id: string;
  paidDay: string | null; // yyyy-mm-dd (India day)
  eventName: string | null;
  eventDay: string | null;
  clientName: string | null;
  vendorName: string;
  service: string | null;
  amount: number;
  mode: string | null;
  reference: string | null;
  isAdvance: boolean;
  billId: string | null;
  billNumber: string | null;
  billStatus: VendorPaymentStatus | null;
  billStatusLine: string;
};

export type MonthlyOpenBillRow = {
  id: string;
  billNumber: string;
  vendorName: string;
  eventName: string | null;
  eventDay: string | null;
  service: string | null;
  amount: number;
  paidByMonthEnd: number;
  outstandingAtMonthEnd: number;
  status: VendorPaymentStatus;
  outstandingNow: number;
  draft: boolean;
};

export type MonthlyReceiptRow = {
  id: string;
  day: string; // yyyy-mm-dd (India day)
  receiptNumber: string | null;
  invoiceNumber: string;
  clientName: string;
  eventName: string | null;
  method: string;
  reference: string | null;
  amount: number;
};

export type MonthlyData = {
  monthKey: string;
  monthLabel: string;
  /** The current India month — the latest month that can be picked. */
  currentKey: string;
  prevKey: string;
  nextKey: string | null;
  canManage: boolean;
  accounts: { id: string; name: string; bankName: string | null; accountNo: string | null }[];
  statements: MonthlyStatementRow[];
  missingAccounts: { id: string; name: string }[];
  vendorPayments: MonthlyVendorPaymentRow[];
  undatedPaidPayouts: number;
  openBills: MonthlyOpenBillRow[];
  receipts: MonthlyReceiptRow[];
  refunds: MonthlyReceiptRow[];
  bankLines: { count: number; credits: number; debits: number };
  totals: { moneyIn: number; refundsOut: number; vendorOut: number; net: number };
  truncated: boolean;
};

const contactName = (c: { firstName: string; lastName: string; company: string | null } | null | undefined) =>
  c ? [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.company || "—" : "—";

const prettyCategory = (s: string | null | undefined) =>
  s ? s.replace(/[_-]+/g, " ").toLowerCase().replace(/^\w/, (ch) => ch.toUpperCase()) : null;

// ------------------------------------------------------------
// Read
// ------------------------------------------------------------

export async function getMonthlyTransactions(monthKey: string): Promise<Result<MonthlyData>> {
  const me = await viewer();
  if (!me?.canRead) return { success: false, error: "You don't have access to Finance." };
  // Bank statements and money paid out: with finance_ops on, the MD and Finance only (F19).
  if (await moneyRefused()) return { success: false, error: MONEY_REFUSED };
  const parts = parseMonthKey(monthKey);
  if (!parts) return { success: false, error: "That month isn't valid. Use the form 2026-12." };
  const key = monthKeyOf(parts);
  const current = currentIstMonthKey(new Date());
  if (key > current) return { success: false, error: "That month hasn't started yet." };

  const range = istMonthRange(key);
  const monthEndDay = lastDayKeyOfMonth(key);

  try {
    const billSelect = {
      id: true,
      billNumber: true,
      amount: true,
      status: true,
      nettedAdvanceAmount: true,
      eventName: true,
      eventDate: true,
      clientName: true,
      category: true,
      description: true,
      createdAt: true,
      vendorId: true,
      bookingId: true,
      payouts: {
        where: { status: "PAID" as const },
        select: { id: true, amount: true, paidOn: true, paidAt: true, createdAt: true },
      },
    } satisfies Prisma.VendorBillSelect;

    const [accounts, statementRows, payouts, undatedPaidPayouts, openBillRows, receiptRows, refundRows, bankAgg] = await Promise.all([
      prisma.finBankAccount.findMany({
        where: { isActive: true },
        select: { id: true, name: true, bankName: true, accountNo: true },
        orderBy: { createdAt: "asc" },
      }),
      // Never select fileUrl here: it can be a multi-megabyte data-URL.
      prisma.finBankStatement.findMany({
        where: { periodYear: range.year, periodMonth: range.month, deletedAt: null },
        select: {
          id: true, bankAccountId: true, bankLabel: true, fileName: true, contentType: true, sizeBytes: true,
          openingBalance: true, closingBalance: true, notes: true, importedTxnCount: true, uploadedById: true, createdAt: true,
          bankAccount: { select: { name: true, accountNo: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.payout.findMany({
        where: {
          type: "VENDOR_PAYMENT",
          status: "PAID",
          OR: [
            { paidOn: { gte: range.dateStart, lt: range.dateEnd } },
            { paidOn: null, paidAt: { gte: range.instantStart, lt: range.instantEnd } },
          ],
        },
        select: {
          id: true, amount: true, paidOn: true, paidAt: true, createdAt: true, paymentMode: true, transactionRef: true,
          referenceNumber: true, description: true, isAdvance: true, nettedBillId: true, nettedAmount: true,
          vendor: { select: { name: true, category: true } },
          booking: { select: { eventName: true, date: true, contact: { select: { firstName: true, lastName: true, company: true } } } },
          bill: { select: billSelect },
        },
        orderBy: [{ paidOn: "asc" }, { paidAt: "asc" }, { createdAt: "asc" }],
        take: ROW_CAP,
      }),
      // PAID vendor payouts with no date at all can't be placed in a month.
      prisma.payout.count({ where: { type: "VENDOR_PAYMENT", status: "PAID", paidOn: null, paidAt: null } }),
      prisma.vendorBill.findMany({
        // VendorBill has no booking relation, so bills without their own
        // event date are narrowed by the booking's date below.
        where: {
          status: { not: "CANCELLED" },
          OR: [{ eventDate: { lt: range.dateEnd } }, { eventDate: null }],
        },
        select: billSelect,
        orderBy: { createdAt: "desc" },
        take: ROW_CAP,
      }),
      prisma.payment.findMany({
        where: {
          status: { in: ["COMPLETED", "REFUNDED"] },
          OR: [
            { paidAt: { gte: range.instantStart, lt: range.instantEnd } },
            { paidAt: null, createdAt: { gte: range.instantStart, lt: range.instantEnd } },
          ],
        },
        select: {
          id: true, amount: true, method: true, receiptNumber: true, transactionId: true, paidAt: true, createdAt: true,
          invoice: {
            select: {
              invoiceNumber: true,
              contact: { select: { firstName: true, lastName: true, company: true } },
              booking: { select: { eventName: true } },
            },
          },
        },
        orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
        take: ROW_CAP,
      }),
      prisma.payment.findMany({
        where: { status: "REFUNDED", refundedAt: { gte: range.instantStart, lt: range.instantEnd } },
        select: {
          id: true, amount: true, method: true, receiptNumber: true, refundId: true, refundedAt: true,
          invoice: {
            select: {
              invoiceNumber: true,
              contact: { select: { firstName: true, lastName: true, company: true } },
              booking: { select: { eventName: true } },
            },
          },
        },
        orderBy: { refundedAt: "asc" },
        take: ROW_CAP,
      }),
      prisma.finBankTxn.aggregate({
        where: { date: { gte: range.dateStart, lt: range.dateEnd } },
        _sum: { credit: true, debit: true },
        _count: { _all: true },
      }),
    ]);

    // ---- Statements ----
    const uploaderIds = [...new Set(statementRows.map((s) => s.uploadedById))];
    const uploaders = uploaderIds.length
      ? await prisma.user.findMany({ where: { id: { in: uploaderIds } }, select: { id: true, name: true, email: true } })
      : [];
    const uploaderName = new Map(uploaders.map((u) => [u.id, u.name || u.email]));
    const statements: MonthlyStatementRow[] = statementRows.map((s) => ({
      id: s.id,
      bankAccountId: s.bankAccountId,
      bankName: s.bankAccount
        ? `${s.bankAccount.name}${s.bankAccount.accountNo ? ` ••${s.bankAccount.accountNo}` : ""}`
        : s.bankLabel || "Bank",
      fileName: s.fileName,
      contentType: s.contentType,
      sizeBytes: s.sizeBytes,
      openingBalance: s.openingBalance === null ? null : num(s.openingBalance),
      closingBalance: s.closingBalance === null ? null : num(s.closingBalance),
      notes: s.notes,
      importedTxnCount: s.importedTxnCount,
      uploadedBy: uploaderName.get(s.uploadedById) ?? "—",
      uploadedAt: s.createdAt.toISOString(),
    }));
    const missingAccounts = missingStatementAccounts(
      accounts.map((a) => ({ id: a.id, name: `${a.name}${a.accountNo ? ` ••${a.accountNo}` : ""}` })),
      statements,
    );

    // ---- Vendors and bookings behind the bills (VendorBill has no relations) ----
    const allBills = [...payouts.map((p) => p.bill).filter((b): b is NonNullable<typeof b> => !!b), ...openBillRows];
    const vendorIds = [...new Set(allBills.map((b) => b.vendorId))];
    const bookingIds = [...new Set(allBills.map((b) => b.bookingId).filter((v): v is string => !!v))];
    const [billVendors, billBookings] = await Promise.all([
      vendorIds.length ? prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true, category: true } }) : [],
      bookingIds.length
        ? prisma.booking.findMany({
            where: { id: { in: bookingIds } },
            select: { id: true, eventName: true, date: true, contact: { select: { firstName: true, lastName: true, company: true } } },
          })
        : [],
    ]);
    const vendorById = new Map(billVendors.map((v) => [v.id, v]));
    const bookingById = new Map(billBookings.map((b) => [b.id, b]));

    // ---- Vendor payments, with the bill's position after each ----
    const statusByBill = new Map<string, Map<string, ReturnType<typeof vendorPaymentSummary>>>();
    const vendorPayments: MonthlyVendorPaymentRow[] = payouts.map((p) => {
      const bill = p.bill;
      const billVendor = bill ? vendorById.get(bill.vendorId) : undefined;
      const billBooking = bill?.bookingId ? bookingById.get(bill.bookingId) : undefined;
      const booking = p.booking ?? billBooking ?? null;
      let billStatus: VendorPaymentStatus | null = null;
      let line: string;
      if (bill) {
        let m = statusByBill.get(bill.id);
        if (!m) {
          m = runningBillStatus({
            billAmount: num(bill.amount),
            nettedAdvance: num(bill.nettedAdvanceAmount),
            cancelled: bill.status === "CANCELLED",
            payments: bill.payouts.map((x) => ({ id: x.id, amount: num(x.amount), paidOn: x.paidOn, paidAt: x.paidAt, createdAt: x.createdAt })),
          });
          statusByBill.set(bill.id, m);
        }
        const after = m.get(p.id);
        billStatus = after?.status ?? null;
        line = after ? billStatusLine(after) : "—";
      } else if (p.isAdvance) {
        // Netting can be partial (nettedAmount); nettedBillId is only set once
        // the whole advance has been applied.
        const advance = num(p.amount);
        const netted = round2(Math.min(advance, Math.max(0, num(p.nettedAmount))));
        if (p.nettedBillId || netted >= advance - 0.004) line = "Advance · set off against vendor bills";
        else if (netted > 0.004) line = `Advance · ${formatRupees(netted)} set off against bills, ${formatRupees(round2(advance - netted))} still to set off`;
        else line = "Advance · not yet set off against a bill";
      } else {
        line = "Not linked to a bill";
      }
      const evDate = bill?.eventDate ?? booking?.date ?? null;
      return {
        id: p.id,
        paidDay: payoutPaidDayKey(p),
        eventName: bill?.eventName ?? booking?.eventName ?? null,
        eventDay: evDate ? dayKeyOfDateOnly(evDate) : null,
        clientName: bill?.clientName ?? (booking?.contact ? contactName(booking.contact) : null),
        vendorName: p.vendor?.name ?? billVendor?.name ?? "—",
        service:
          prettyCategory(bill?.category) ?? bill?.description ?? p.description ?? prettyCategory(p.vendor?.category ?? billVendor?.category),
        amount: num(p.amount),
        mode: p.paymentMode,
        reference: p.transactionRef ?? p.referenceNumber,
        isAdvance: p.isAdvance,
        billId: bill?.id ?? null,
        billNumber: bill?.billNumber ?? null,
        billStatus,
        billStatusLine: line,
      };
    });
    vendorPayments.sort((a, b) => (a.paidDay ?? "").localeCompare(b.paidDay ?? ""));

    // ---- Open vendor balances at month end ----
    // Event in or before this month (the bill's own event date, else its
    // booking's); a bill with neither counts from when it was raised.
    const openBills: MonthlyOpenBillRow[] = [];
    for (const b of openBillRows) {
      const booking = b.bookingId ? bookingById.get(b.bookingId) : undefined;
      const evDate = b.eventDate ?? booking?.date ?? null;
      if (evDate ? evDate >= range.dateEnd : b.createdAt >= range.instantEnd) continue;
      const pays: BillPaymentInput[] = b.payouts.map((x) => ({ id: x.id, amount: num(x.amount), paidOn: x.paidOn, paidAt: x.paidAt, createdAt: x.createdAt }));
      const atEnd = vendorPaymentSummary({ amount: num(b.amount), paidPayouts: paidUpTo(pays, monthEndDay), nettedAdvance: num(b.nettedAdvanceAmount) });
      if (atEnd.outstanding <= 0.004) continue;
      const now = vendorPaymentSummary({
        amount: num(b.amount),
        paidPayouts: pays.reduce((s, x) => s + x.amount, 0),
        nettedAdvance: num(b.nettedAdvanceAmount),
      });
      const vendor = vendorById.get(b.vendorId);
      openBills.push({
        id: b.id,
        billNumber: b.billNumber,
        vendorName: vendor?.name ?? "—",
        eventName: b.eventName ?? booking?.eventName ?? null,
        eventDay: evDate ? dayKeyOfDateOnly(evDate) : null,
        service: prettyCategory(b.category) ?? b.description ?? prettyCategory(vendor?.category),
        amount: atEnd.amount,
        paidByMonthEnd: atEnd.paid,
        outstandingAtMonthEnd: atEnd.outstanding,
        status: atEnd.status,
        outstandingNow: now.outstanding,
        draft: b.status === "DRAFT",
      });
    }
    openBills.sort((a, b) => (a.eventDay ?? "9999").localeCompare(b.eventDay ?? "9999"));

    // ---- Customer money ----
    const receipts: MonthlyReceiptRow[] = receiptRows.map((r) => ({
      id: r.id,
      day: istDayKeyOfInstant(r.paidAt ?? r.createdAt),
      receiptNumber: r.receiptNumber,
      invoiceNumber: r.invoice.invoiceNumber,
      clientName: contactName(r.invoice.contact),
      eventName: r.invoice.booking?.eventName ?? null,
      method: r.method,
      reference: r.transactionId,
      amount: num(r.amount),
    }));
    const refunds: MonthlyReceiptRow[] = refundRows.map((r) => ({
      id: r.id,
      day: istDayKeyOfInstant(r.refundedAt ?? new Date()),
      receiptNumber: r.receiptNumber,
      invoiceNumber: r.invoice.invoiceNumber,
      clientName: contactName(r.invoice.contact),
      eventName: r.invoice.booking?.eventName ?? null,
      method: r.method,
      reference: r.refundId,
      amount: num(r.amount),
    }));

    const totals = monthTotals({ receipts, refunds, vendorPayments });
    const nextKey = shiftMonthKey(key, 1);

    return {
      success: true,
      data: {
        monthKey: key,
        monthLabel: monthLabel(key),
        currentKey: current,
        prevKey: shiftMonthKey(key, -1),
        nextKey: nextKey > current ? null : nextKey,
        canManage: me.canManage,
        accounts,
        statements,
        missingAccounts,
        vendorPayments,
        undatedPaidPayouts,
        openBills,
        receipts,
        refunds,
        bankLines: {
          count: bankAgg._count._all,
          credits: round2(num(bankAgg._sum.credit)),
          debits: round2(num(bankAgg._sum.debit)),
        },
        totals,
        truncated:
          payouts.length >= ROW_CAP || openBillRows.length >= ROW_CAP || receiptRows.length >= ROW_CAP || refundRows.length >= ROW_CAP,
      },
    };
  } catch (e) {
    console.error("[FINANCE_MONTHLY_READ_ERROR]", e instanceof Error ? e.message : e);
    return { success: false, error: "Couldn't load this month. Please try again." };
  }
}

// ------------------------------------------------------------
// Upload a statement
// ------------------------------------------------------------

export async function uploadBankStatement(input: {
  monthKey: string;
  bankAccountId?: string | null;
  bankLabel?: string | null;
  fileName: string;
  dataUrl: string;
  openingBalance?: string | number | null;
  closingBalance?: string | number | null;
  notes?: string | null;
  importLines?: boolean;
}): Promise<Result<{ id: string; imported: number | null; importNote: string | null }>> {
  const me = await viewer();
  if (!me?.canManage) return { success: false, error: "Only Finance or an admin can upload bank statements." };

  const parts = parseMonthKey(input?.monthKey);
  if (!parts) return { success: false, error: "Pick a valid month." };
  if (monthKeyOf(parts) > currentIstMonthKey(new Date())) return { success: false, error: "You can't upload a statement for a month that hasn't started." };

  // Bank: a set-up account, or a typed bank name.
  const bankAccountId = typeof input.bankAccountId === "string" && input.bankAccountId.trim() ? input.bankAccountId.trim() : null;
  const bankLabel = typeof input.bankLabel === "string" ? input.bankLabel.trim().slice(0, 80) : "";
  let account: { id: string; name: string } | null = null;
  if (bankAccountId) {
    account = await prisma.finBankAccount.findFirst({ where: { id: bankAccountId, isActive: true }, select: { id: true, name: true } });
    if (!account) return { success: false, error: "That bank account wasn't found. Refresh the page and try again." };
  } else if (!bankLabel) {
    return { success: false, error: "Choose the bank account, or type the bank's name." };
  }

  // Balances and notes.
  const opening = parseRupeeInput(input.openingBalance ?? undefined);
  const closing = parseRupeeInput(input.closingBalance ?? undefined);
  if (opening === null) return { success: false, error: "Opening balance must be a number, like 125000.50." };
  if (closing === null) return { success: false, error: "Closing balance must be a number, like 125000.50." };
  const notes = typeof input.notes === "string" ? input.notes.trim().slice(0, 2000) : "";

  // File: decode, then decide its type from the bytes.
  const parsed = typeof input.dataUrl === "string" ? parseDataUrl(input.dataUrl) : null;
  if (!parsed) return { success: false, error: "The file couldn't be read. Please pick it again." };
  const fileName = cleanFileName(input.fileName);
  const check = checkStatementFile({ fileName, mime: parsed.mime, bytes: parsed.buffer });
  if (!check.ok) return { success: false, error: check.error };

  const wantsImport = !!input.importLines;
  if (wantsImport && check.kind !== "csv") return { success: false, error: "Only a CSV file can also be imported into Bank & Reconcile." };
  if (wantsImport && !account) return { success: false, error: "Choose a set-up bank account to import the lines into Bank & Reconcile." };

  let stored: string;
  try {
    // Re-label with the verified type; the bytes (PDFs included) pass through untouched.
    stored = await storeIncomingFile(toDataUrl(parsed.buffer, check.contentType), {
      prefix: "finance/bank-statements",
      ownerType: "FinBankStatement",
      createdById: me.id,
    });
  } catch (e) {
    console.error("[FINANCE_STATEMENT_STORE_ERROR]", e instanceof Error ? e.message : e);
    return { success: false, error: "The file couldn't be saved. Please try again." };
  }

  const created = await prisma.finBankStatement.create({
    data: {
      bankAccountId: account?.id ?? null,
      bankLabel: account ? null : bankLabel,
      periodYear: parts.year,
      periodMonth: parts.month,
      openingBalance: opening === undefined ? null : new Prisma.Decimal(opening.toFixed(2)),
      closingBalance: closing === undefined ? null : new Prisma.Decimal(closing.toFixed(2)),
      notes: notes || null,
      fileName,
      fileUrl: stored,
      contentType: check.contentType,
      sizeBytes: parsed.buffer.length,
      uploadedById: me.id,
    },
    select: { id: true },
  });

  // Optional: push the CSV lines into Bank & Reconcile through its own import
  // (same parser, same duplicate guard). A failed import keeps the statement.
  let imported: number | null = null;
  let importNote: string | null = null;
  if (wantsImport && account) {
    try {
      const res = await importBankCsv(account.id, csvBytesToText(parsed.buffer));
      if (res.success) {
        imported = res.data.imported;
        await prisma.finBankStatement.update({ where: { id: created.id }, data: { importedTxnCount: res.data.imported } });
        const extra = [
          res.data.duplicates ? `${res.data.duplicates} already there` : "",
          res.data.skipped ? `${res.data.skipped} unreadable` : "",
        ].filter(Boolean).join(", ");
        importNote = `${res.data.imported} line${res.data.imported === 1 ? "" : "s"} added to Bank & Reconcile${extra ? ` (${extra})` : ""}.`;
      } else {
        importNote = `Statement saved, but the lines weren't imported: ${res.error}`;
      }
    } catch (e) {
      console.error("[FINANCE_STATEMENT_IMPORT_ERROR]", e instanceof Error ? e.message : e);
      importNote = "Statement saved, but the lines couldn't be imported. You can import the CSV from Bank & Reconcile.";
    }
  }

  await prisma.activityLog
    .create({
      data: {
        action: "BANK_STATEMENT_UPLOADED",
        entityType: "FIN_BANK_STATEMENT",
        entityId: created.id,
        userId: me.id,
        changes: { month: monthKeyOf(parts), bank: account?.name ?? bankLabel, fileName, sizeBytes: parsed.buffer.length, imported },
      },
    })
    .catch((e) => console.error("[FINANCE_STATEMENT_LOG_ERROR]", e instanceof Error ? e.message : e));

  revalidatePath("/finance/monthly");
  return { success: true, data: { id: created.id, imported, importNote } };
}

// ------------------------------------------------------------
// Remove a statement (soft delete)
// ------------------------------------------------------------

export async function deleteBankStatement(id: string): Promise<Result<{ id: string }>> {
  const me = await viewer();
  if (!me?.canManage) return { success: false, error: "Only Finance or an admin can remove bank statements." };
  if (typeof id !== "string" || !id) return { success: false, error: "Statement not found." };

  const res = await prisma.finBankStatement.updateMany({
    where: { id, deletedAt: null },
    data: { deletedAt: new Date(), deletedById: me.id },
  });
  if (res.count !== 1) return { success: false, error: "This statement was already removed." };

  await prisma.activityLog
    .create({ data: { action: "BANK_STATEMENT_REMOVED", entityType: "FIN_BANK_STATEMENT", entityId: id, userId: me.id } })
    .catch((e) => console.error("[FINANCE_STATEMENT_LOG_ERROR]", e instanceof Error ? e.message : e));

  revalidatePath("/finance/monthly");
  return { success: true, data: { id } };
}
