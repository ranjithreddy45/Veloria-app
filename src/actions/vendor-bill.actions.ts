"use server";

// ============================================================
// Vendor BILL — accounts-payable accrual layer.
// ------------------------------------------------------------
// Bridges the gap the audit found: payouts settle a vendor (Dr AP / Cr Bank) but
// nothing ever ACCRUED the liability, so vendor cost never hit P&L and payout
// amounts were hand-typed with no "amount owed" ledger. A VendorBill captures what
// a vendor is owed for a booking (defaulted from BookingVendor.agreedRate), accrues
// it to the GL on approval (Dr event-cost expense / Cr Accounts Payable 2010), and
// is reconciled against its linked PAID payouts (paid/outstanding are DERIVED, so
// nothing drifts). Maker-checker: the approver can't be the creator. Money crosses
// the boundary via Number()-out / Prisma.Decimal-in.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { hasPermission } from "@/lib/permissions";
import { accrueVendorBillWithinTx, netVendorAdvancesWithinTx, vendorBillNumberCandidate } from "@/lib/finance/vendor-payables";
import { billApprovalRefusal, quoteBillBookingEnded } from "@/lib/finance/vendor-payables-plan";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { writeHrOpsAudit } from "@/lib/hr-ops/server/context";
import { billDueDay } from "@/lib/finance-ops/bill-due";
import { moneyRefused } from "@/lib/finance-ops/server/actor";

type Result<T> = { success: true; data: T } | { success: false; error: string; code?: string };

async function gate(perm: string) {
  const session = await auth();
  const u = session?.user as { id?: string; role?: string } | undefined;
  if (!u?.id || !hasPermission(u.role ?? "", perm)) return null;
  return { id: u.id, role: u.role ?? "" };
}

// One bill-number series shared with quotation-sourced bills (lib/finance/vendor-payables).
function genBillNumber(): string {
  return vendorBillNumberCandidate();
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Serialize a bill row + derive paid/outstanding/effectiveStatus. Settled = linked
 * PAID payouts + netted advances (both reduce what's still owed). */
function serializeBill(
  b: { id: string; billNumber: string; vendorId: string; bookingId: string | null; source?: string | null; description: string | null; amount: Prisma.Decimal; expenseCode: string; status: string; accrualJournalEntryId: string | null; nettedAdvanceAmount: Prisma.Decimal; notes: string | null; approvedAt: Date | null; createdAt: Date; dueDate?: Date | null; payouts: { amount: Prisma.Decimal; status: string }[] },
  vendorName: string,
) {
  const amount = Number(b.amount);
  const paid = r2(b.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0));
  const nettedAdvance = r2(Number(b.nettedAdvanceAmount ?? 0));
  const settled = r2(paid + nettedAdvance);
  const outstanding = r2(Math.max(0, amount - settled));
  const effectiveStatus: "DRAFT" | "APPROVED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED" =
    b.status === "CANCELLED" ? "CANCELLED"
    : b.status === "DRAFT" ? "DRAFT"
    : settled >= amount - 0.005 ? "PAID"
    : settled > 0 ? "PARTIALLY_PAID"
    : "APPROVED";
  return {
    id: b.id, billNumber: b.billNumber, vendorId: b.vendorId, vendorName, bookingId: b.bookingId,
    description: b.description, amount, expenseCode: b.expenseCode, status: b.status, effectiveStatus, source: b.source ?? null,
    paid, nettedAdvance, outstanding, accrued: !!b.accrualJournalEntryId, notes: b.notes, approvedAt: b.approvedAt, createdAt: b.createdAt,
    // finance-ops step 3: the day the vendor must be paid (YYYY-MM-DD), or null.
    dueDate: b.dueDate ? b.dueDate.toISOString().slice(0, 10) : null,
    // Without its own date an approved bill is due 7 days after approval (F19).
    defaultDueDate: b.dueDate ? null : billDueDay({ dueDate: null, approvedAt: b.approvedAt }),
  };
}

// ============================================================
// Reads
// ============================================================
export async function listVendorBills(filter?: { status?: string }) {
  const u = await gate("payouts:read");
  if (!u) return [];
  const where: Prisma.VendorBillWhereInput = {};
  if (filter?.status && filter.status !== "ALL") where.status = filter.status;
  // Bounded, and it says so. This loaded EVERY bill with its payouts included —
  // fine at today's volume, unbounded as the ledger grows. The count is fetched
  // alongside so the page can never imply the list is complete when it is not.
  const [bills, total] = await Promise.all([
    prisma.vendorBill.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 500,
      include: { payouts: { select: { amount: true, status: true } } },
    }),
    prisma.vendorBill.count({ where }),
  ]);
  const vendors = await prisma.vendor.findMany({
    where: { id: { in: Array.from(new Set(bills.map((b) => b.vendorId))) } },
    select: { id: true, name: true },
  });
  const byId = new Map(vendors.map((v) => [v.id, v.name]));
  // F19: with the finance_ops switch on, what was paid is for the MD and Finance only.
  const hidden = await moneyRefused();
  const rows = bills.map((b) => {
    const row = serializeBill(b, byId.get(b.vendorId) ?? "Unknown vendor");
    if (!hidden) return { ...row, moneyHidden: false };
    const effectiveStatus = row.effectiveStatus === "PAID" || row.effectiveStatus === "PARTIALLY_PAID" ? ("APPROVED" as const) : row.effectiveStatus;
    return { ...row, effectiveStatus, paid: null, nettedAdvance: null, outstanding: null, moneyHidden: true };
  });
  // Callers that only destructure the array keep working; the truncation flag is
  // there for the page to render honestly.
  return Object.assign(rows, { total, truncated: total > rows.length });
}

/** BookingVendor lines with an agreed rate that don't yet have a bill — the create picker. */
export async function getBillableBookingVendors() {
  const u = await gate("payouts:read");
  if (!u) return [];
  // A CANCELLED bill must not block re-billing.
  //
  // This asked only "does a bill exist for this line", so cancelling a bill
  // raised in error made its booking-vendor line disappear from this picker
  // permanently — the work could never be billed again and the vendor could
  // never be paid through the system. Cancelling is the documented way to void
  // a draft, so it must not be a one-way door.
  const billed = await prisma.vendorBill.findMany({
    where: { bookingVendorId: { not: null }, status: { not: "CANCELLED" } },
    select: { bookingVendorId: true },
  });
  const billedIds = new Set(billed.map((b) => b.bookingVendorId));
  const rows = await prisma.bookingVendor.findMany({
    where: { agreedRate: { not: null } },
    select: {
      id: true, agreedRate: true, role: true,
      vendor: { select: { id: true, name: true } },
      booking: { select: { id: true, bookingNumber: true, eventName: true, date: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const open = rows.filter((r) => !billedIds.has(r.id));
  // The same vendor may already be billed for this booking from the booked
  // quotation (Vendor Payments). Flag it so the picker warns before a second
  // bill for the same service is raised (createVendorBill refuses without an
  // explicit "separate service" confirmation).
  const quoteBills = open.length
    ? await prisma.vendorBill.findMany({
        where: { source: "QUOTATION", status: { not: "CANCELLED" }, bookingId: { in: Array.from(new Set(open.map((r) => r.booking.id))) } },
        select: { bookingId: true, vendorId: true, billNumber: true },
      })
    : [];
  const quoteBillFor = new Map(quoteBills.map((b) => [`${b.bookingId}|${b.vendorId}`, b.billNumber]));
  return open.map((r) => ({
    bookingVendorId: r.id, vendorId: r.vendor.id, vendorName: r.vendor.name, role: r.role,
    agreedRate: Number(r.agreedRate), bookingId: r.booking.id, bookingNumber: r.booking.bookingNumber,
    eventName: r.booking.eventName, eventDate: r.booking.date,
    /** Bill number of a live quotation bill for the same booking + vendor, if any. */
    quotationBillNumber: quoteBillFor.get(`${r.booking.id}|${r.vendor.id}`) ?? null,
  }));
}

/** APPROVED bills with an outstanding balance — for the payout form's bill selector. */
export async function getBillsForPayout(vendorId?: string) {
  const u = await gate("payouts:read");
  if (!u) return [];
  const bills = await prisma.vendorBill.findMany({
    where: { status: "APPROVED", ...(vendorId ? { vendorId } : {}) },
    include: { payouts: { select: { amount: true, status: true } } },
    orderBy: { createdAt: "desc" },
  });
  // A quotation bill kept after its booking was cancelled (money already paid
  // out, to be recovered) must not be offered for another payment.
  const quoteBookingIds = Array.from(
    new Set(bills.filter((b) => b.source === "QUOTATION" && b.bookingId).map((b) => b.bookingId as string)),
  );
  const bookingStatus = new Map(
    (quoteBookingIds.length
      ? await prisma.booking.findMany({ where: { id: { in: quoteBookingIds } }, select: { id: true, status: true } })
      : []
    ).map((b) => [b.id, b.status as string]),
  );
  return bills
    .filter((b) => !quoteBillBookingEnded(b, b.bookingId ? bookingStatus.get(b.bookingId) ?? null : null))
    .map((b) => {
      const amount = Number(b.amount);
      const paid = b.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
      const settled = paid + Number(b.nettedAdvanceAmount ?? 0);
      return { id: b.id, billNumber: b.billNumber, vendorId: b.vendorId, amount, outstanding: r2(Math.max(0, amount - settled)) };
    })
    .filter((b) => b.outstanding > 0.005);
}

// ============================================================
// Create / approve / cancel
// ============================================================
export interface CreateVendorBillInput {
  vendorId?: string;
  bookingId?: string;
  bookingVendorId?: string;
  amount?: number;
  expenseCode?: string;
  description?: string;
  notes?: string;
  /**
   * The vendor is already billed for this booking from the booked quotation;
   * the user confirmed this bill is for a SEPARATE service, not the same one.
   */
  separateService?: boolean;
  /** finance-ops step 3: the day the vendor must be paid, YYYY-MM-DD. Kept only while the finance_ops switch is on. */
  dueDate?: string;
}

/** A YYYY-MM-DD day as a @db.Date value, or null when it is not a real day. */
function billDueDate(day: string | null | undefined): Date | null | "invalid" {
  if (!day) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "invalid";
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day ? "invalid" : d;
}

const EXPENSE_CODES = ["5010", "5020", "5030", "5040", "5230"]; // Catering / Décor / Staffing / AV / Procurement

export async function createVendorBill(input: CreateVendorBillInput): Promise<Result<{ id: string }>> {
  const u = await gate("payouts:create");
  if (!u) return { success: false, error: "Not authorized." };

  let vendorId = input.vendorId;
  let bookingId = input.bookingId ?? null;
  let amount = Number(input.amount);

  // Derive from an agreed BookingVendor line when given.
  if (input.bookingVendorId) {
    const bv = await prisma.bookingVendor.findUnique({
      where: { id: input.bookingVendorId },
      select: { vendorId: true, bookingId: true, agreedRate: true },
    });
    if (!bv) return { success: false, error: "That booking-vendor line no longer exists." };
    vendorId = bv.vendorId;
    bookingId = bv.bookingId;
    if (!Number.isFinite(amount) || amount <= 0) amount = Number(bv.agreedRate ?? 0);
    // Guard: one bill per booking-vendor line.
    // Same rule as the picker: a cancelled bill does not count as billed. The
    // old check also produced a misleading message — "already billed" when the
    // only bill had been voided.
    const existing = await prisma.vendorBill.findFirst({
      where: { bookingVendorId: input.bookingVendorId, status: { not: "CANCELLED" } },
      select: { id: true, billNumber: true },
    });
    if (existing)
      return {
        success: false,
        error: `This booking-vendor line is already billed on ${existing.billNumber}.`,
      };
  }

  if (!vendorId) return { success: false, error: "Select a vendor." };
  if (!Number.isFinite(amount) || amount <= 0) return { success: false, error: "Bill amount must be greater than zero." };

  // Already billed from the booked quotation (Vendor Payments)? A second bill
  // for the same booking + vendor would pay the vendor twice for one service.
  if (bookingId && !input.separateService) {
    const fromQuote = await prisma.vendorBill.findFirst({
      where: { bookingId, vendorId, source: "QUOTATION", status: { not: "CANCELLED" } },
      select: { billNumber: true },
    });
    if (fromQuote) {
      return {
        success: false,
        code: "QUOTATION_BILL_EXISTS",
        error: `This vendor is already billed for this booking from the quotation as ${fromQuote.billNumber}. Only raise another bill if it's for a separate service.`,
      };
    }
  }
  const expenseCode = input.expenseCode && EXPENSE_CODES.includes(input.expenseCode) ? input.expenseCode : "5230";

  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true } });
  if (!vendor) return { success: false, error: "Vendor not found." };

  let dueDate: Date | null = null;
  if (input.dueDate && (await isHrOpsFlagOn("finance_ops"))) {
    const d = billDueDate(input.dueDate);
    if (d === "invalid") return { success: false, error: "The due date is not a valid date." };
    dueDate = d;
  }

  try {
    const bill = await prisma.vendorBill.create({
      data: {
        billNumber: genBillNumber(), vendorId, bookingId, bookingVendorId: input.bookingVendorId || null,
        description: input.description?.trim() || null, amount: new Prisma.Decimal(amount.toFixed(2)),
        expenseCode, notes: input.notes?.trim() || null, createdById: u.id, dueDate,
      },
      select: { id: true },
    });
    revalidatePath("/payouts/bills");
    return { success: true, data: { id: bill.id } };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // billNumber collision — retry once with a fresh number.
      const bill = await prisma.vendorBill.create({
        data: {
          billNumber: genBillNumber(), vendorId, bookingId, bookingVendorId: input.bookingVendorId || null,
          description: input.description?.trim() || null, amount: new Prisma.Decimal(amount.toFixed(2)),
          expenseCode, notes: input.notes?.trim() || null, createdById: u.id, dueDate,
        },
        select: { id: true },
      });
      revalidatePath("/payouts/bills");
      return { success: true, data: { id: bill.id } };
    }
    return { success: false, error: "Could not create the bill." };
  }
}

export async function approveVendorBill(id: string): Promise<Result<{ entryNo: string }>> {
  const u = await gate("payouts:approve");
  if (!u) return { success: false, error: "Not authorized." };

  const bill = await prisma.vendorBill.findUnique({ where: { id } });
  if (!bill) return { success: false, error: "Bill not found." };
  if (bill.status !== "DRAFT") return { success: false, error: "Only a draft bill can be approved." };
  if (bill.accrualJournalEntryId) return { success: false, error: "This bill is already accrued." };
  // Maker-checker: the approver must not be the creator (for a quotation bill,
  // whoever booked / re-priced the quote; SUPER_ADMIN exempt there). Re-checked
  // inside accrueVendorBillWithinTx, which also refuses a cancelled booking.
  const refusal = billApprovalRefusal(bill, u);
  if (refusal) return { success: false, error: refusal };

  try {
    // Same accrual Vendor Payments uses when it approves a draft before paying.
    const entryNo = await prisma.$transaction(async (tx) => (await accrueVendorBillWithinTx(tx, id, u)).entryNo);
    // Auto-net any paid vendor advances (sitting in 1300) against this bill.
    await netAdvancesAgainstBill(bill.id, bill.vendorId, Number(bill.amount), u.id).catch((e) =>
      console.error("[VENDOR_BILL_NET_ADVANCE_ERR]", bill.id, e),
    );
    revalidatePath("/payouts/bills");
    revalidatePath("/payouts/vendor-payments");
    revalidatePath("/finance");
    return { success: true, data: { entryNo } };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Could not accrue the bill." };
  }
}

export interface UpdateVendorBillInput {
  amount?: number;
  description?: string;
  expenseCode?: string;
  notes?: string;
}

export async function updateVendorBill(id: string, input: UpdateVendorBillInput): Promise<Result<{ id: string }>> {
  const u = await gate("payouts:create");
  if (!u) return { success: false, error: "Not authorized." };

  const bill = await prisma.vendorBill.findUnique({ where: { id }, select: { status: true, source: true, amount: true } });
  if (!bill) return { success: false, error: "Bill not found." };
  // A draft is the only editable state — once approved the amount is accrued to the GL.
  if (bill.status !== "DRAFT") return { success: false, error: "Only a draft bill can be edited" };

  const data: Prisma.VendorBillUpdateInput = {};

  if (input.amount !== undefined) {
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { success: false, error: "Bill amount must be greater than zero." };
    // A bill raised from a quotation carries the vendor cost frozen on the quote
    // (its maker is whoever booked / re-priced the quote), so a hand-typed amount
    // here would skip maker-checker — and be overwritten by the next quote sync.
    if (bill.source === "QUOTATION" && Math.abs(amount - Number(bill.amount)) > 0.005) {
      return { success: false, error: "This bill's amount comes from the quotation's vendor cost. Revise the quotation to change it." };
    }
    data.amount = new Prisma.Decimal(amount.toFixed(2));
  }
  if (input.expenseCode !== undefined) {
    if (!EXPENSE_CODES.includes(input.expenseCode)) return { success: false, error: "Invalid expense account." };
    data.expenseCode = input.expenseCode;
  }
  if (input.description !== undefined) data.description = input.description.trim() || null;
  if (input.notes !== undefined) data.notes = input.notes.trim() || null;

  try {
    await prisma.vendorBill.update({ where: { id }, data });
    revalidatePath("/payouts/bills");
    return { success: true, data: { id } };
  } catch {
    return { success: false, error: "Could not update the bill." };
  }
}

/**
 * finance-ops step 3: set or clear the day a bill must be paid, on any bill
 * that is not cancelled. The amount is untouched, so an approved bill keeps its
 * approval. Only while the finance_ops switch is on.
 */
export async function setVendorBillDueDate(id: string, day: string | null): Promise<Result<{ dueDate: string | null }>> {
  const u = await gate("payouts:create");
  if (!u) return { success: false, error: "Not authorized." };
  if (!(await isHrOpsFlagOn("finance_ops"))) return { success: false, error: "Finance controls are switched off." };
  const d = billDueDate(day);
  if (d === "invalid") return { success: false, error: "The due date is not a valid date." };
  const bill = await prisma.vendorBill.findUnique({ where: { id }, select: { status: true, dueDate: true } });
  if (!bill) return { success: false, error: "Bill not found." };
  if (bill.status === "CANCELLED") return { success: false, error: "This bill is cancelled." };
  await prisma.vendorBill.update({ where: { id }, data: { dueDate: d } });
  const show = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : null);
  await writeHrOpsAudit({ entityType: "VendorBill", entityId: id, action: "DUE_DATE_SET", field: "dueDate", oldValue: show(bill.dueDate), newValue: show(d), actorId: u.id });
  revalidatePath("/payouts/bills");
  revalidatePath("/finance/today");
  return { success: true, data: { dueDate: show(d) } };
}

export async function cancelVendorBill(id: string): Promise<Result<{ id: string }>> {
  const u = await gate("payouts:approve");
  if (!u) return { success: false, error: "Not authorized." };
  const bill = await prisma.vendorBill.findUnique({ where: { id }, select: { status: true, source: true, quotationId: true } });
  if (!bill) return { success: false, error: "Bill not found." };
  // A quotation bill follows its quote: the next quote edit or Refresh would
  // simply raise it again. It is cancelled by removing / changing the line on
  // the quote (or automatically when the booking is cancelled).
  // (A quotation bill whose quotation was deleted has nothing left to follow
  // and nothing can re-raise it, so it may be cancelled here like a manual one.)
  if (bill.source === "QUOTATION") {
    const q = bill.quotationId
      ? await prisma.salesQuotation.findUnique({ where: { id: bill.quotationId }, select: { quoteNumber: true } })
      : null;
    if (q) {
      return {
        success: false,
        error: `This bill follows quotation ${q.quoteNumber}: remove or change the line on the quote to cancel it.`,
      };
    }
  }
  // Only a DRAFT bill can be cancelled here; an APPROVED bill has a GL accrual that
  // must be reversed in Finance first (avoids an unbalanced silent cancel).
  if (bill.status !== "DRAFT") return { success: false, error: "Only a draft bill can be cancelled. Reverse the accrual in Finance to void an approved bill." };
  // Guarded: an approval that landed since the read (accrual posted) must not be
  // cancelled silently, which would leave its accrual standing.
  const done = await prisma.vendorBill.updateMany({ where: { id, status: "DRAFT", accrualJournalEntryId: null }, data: { status: "CANCELLED" } });
  if (done.count === 0) return { success: false, error: "This bill was just approved by someone else, so it can't be cancelled here. Refresh and check." };
  revalidatePath("/payouts/bills");
  return { success: true, data: { id } };
}

// Net paid vendor ADVANCES (sitting in Advances-to-Vendors 1300) against a newly
// approved bill: Dr AP 2010 / Cr 1300 for the netted amount. Each advance carries
// a nettedAmount (how much has been consumed), so a partial or an oversized advance
// (larger than one bill) nets what fits here and keeps its residual available for
// later bills — nothing strands. The netted total is stamped on the bill
// (nettedAdvanceAmount) so its outstanding drops by exactly what was applied,
// preventing a double payment on top of the advance. Idempotent (re-run computes
// the bill's remaining from the stored total and nets 0 more) and never negative
// (netted ≤ bill's remaining). Best-effort; never throws.
async function netAdvancesAgainstBill(billId: string, vendorId: string, billAmount: number, actorId: string | null): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await netVendorAdvancesWithinTx(tx, billId, vendorId, billAmount, actorId);
  });
}

// Backstop for the post-approval netting step: netAdvancesAgainstBill runs in a
// separate best-effort transaction after a bill is approved, so a crash/freeze/
// period-closed error between the two could leave an APPROVED bill with an
// un-netted paid advance still sitting in 1300 — the operator would then pay the
// vendor again for what the advance already covered. This sweep re-runs netting
// (idempotent) for any recent APPROVED bill whose vendor still has an advance with
// an available balance. Safe to run every cron tick; never throws.
export async function reconcileAdvanceNetting(lookbackDays = 45): Promise<{ reattempted: number }> {
  let reattempted = 0;
  try {
    const accountCount = await prisma.finAccount.count();
    if (accountCount === 0) return { reattempted };
    // Vendors that currently have at least one advance with an un-netted balance.
    const advances = await prisma.payout.findMany({
      where: { isAdvance: true, status: "PAID" },
      select: { vendorId: true, amount: true, nettedAmount: true },
    });
    const vendorsWithAvailAdvance = new Set(
      advances.filter((a) => a.vendorId && Number(a.amount) - Number(a.nettedAmount ?? 0) > 0.005).map((a) => a.vendorId as string),
    );
    if (vendorsWithAvailAdvance.size === 0) return { reattempted };

    const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
    const bills = await prisma.vendorBill.findMany({
      where: { status: "APPROVED", vendorId: { in: Array.from(vendorsWithAvailAdvance) }, createdAt: { gte: since } },
      select: { id: true, vendorId: true, amount: true, nettedAdvanceAmount: true, payouts: { select: { amount: true, status: true } } },
    });
    for (const b of bills) {
      const paid = b.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
      const remaining = Number(b.amount) - Number(b.nettedAdvanceAmount ?? 0) - paid;
      if (remaining <= 0.005) continue;
      await netAdvancesAgainstBill(b.id, b.vendorId, Number(b.amount), null).catch((e) =>
        console.error("[RECONCILE_NET_ADVANCE_ERR]", b.id, e),
      );
      reattempted++;
    }
  } catch (e) {
    console.error("[RECONCILE_NET_ADVANCE_SWEEP_ERR]", e);
  }
  return { reattempted };
}
