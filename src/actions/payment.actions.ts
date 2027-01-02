"use server";

import { auth } from "@/../auth";
import { minPaymentLinkPercent } from "@/lib/sales/quotation-calc";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { velosOnPaymentCollected } from "@/lib/velos/triggers";
import type { PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";
// CRM venue scope: a no-op for every role except CUSTOMER_RELATIONSHIP_MANAGER.
import { invoiceInScope, invoiceScopeWhere, paymentScopeWhere, venueScopeFor } from "@/lib/crm-venue/scope";
import { withScope } from "@/lib/crm-venue-sales/guards";
import { serialize, formatINR } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { notify } from "@/lib/notify";
import { reportSystemFailure } from "@/lib/ops-alert";
import { after } from "next/server";
import { sendEmail } from "@/lib/email";
import { paymentReceivedEmail } from "@/lib/email-templates/payment-received";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import { hasPermission } from "@/lib/permissions";
import { maybeConfirmBookingOnPayment } from "@/lib/sales/confirm-booking";
import { isSafeReceiptUrl } from "@/lib/sales/receipt";
import { applyRazorpayCapture, allocatePaidAmountToInstallments, notifyCustomerOfPayment } from "@/lib/payments/apply-capture";
import { razorpayKeyId, razorpayKeySecret, razorpayConfigured, razorpayWebhookSecret } from "@/lib/payments/razorpay-creds";
import { resolvePublicPayAmount } from "@/lib/payments/public-pay-amount";
import { postPaymentReceived } from "@/lib/finance/receivables";
import { isCollectibleInvoice } from "@/lib/finance/issued-invoices";
import { formatKey, parsePaidOn } from "@/lib/finance/paid-on";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { cashLimitCheck } from "@/lib/finance-ops/server/cash";
import { refused } from "@/lib/finance-ops/server/refused";
import { receiptDateAllowed } from "@/lib/finance-ops/checks";
import { istDateKey } from "@/lib/home/ist";
import { fyForDate, periodForDate } from "@/lib/finance/ledger";
import { HOLD_FACTS_SELECT, isHoldLapsed } from "@/lib/holds/lapsed-hold";
import {
  CANCELLED_BOOKING_CHECKOUT_ERROR,
  HOLD_LAPSED_CHECKOUT_ERROR,
  HOLD_WINDOW_CLOSED_CHECKOUT_ERROR,
  STAFF_HOLD_CHECKOUT_ERROR,
  holdCheckoutRefusal,
  newCheckoutWouldExtendHold,
} from "@/lib/holds/checkout-guard";

// ============================================================
// Money math helpers — currency values are paise-exact
// ------------------------------------------------------------
// Invoice/Payment amounts are Prisma Decimal; converting to JS Number for
// arithmetic accumulates IEEE-754 drift. We do all balance math in integer
// paise and only convert back to rupees at the boundary, so a 0.01 "tolerance"
// band-aid is never needed and we never persist micro-balances.
// ============================================================

/** Rupees (number/Decimal-as-number) → integer paise. */
function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** Integer paise → rupees, rounded to 2 dp for a Decimal column. */
function toRupees(paise: number): number {
  return paise / 100;
}

// ============================================================
// Helper: Generate Receipt Number (RCP-YYYY-NNNN)
// ------------------------------------------------------------
// Allocated from the SHARED gapless FinSequence counter (src/lib/finance/
// receipt-number.ts) INSIDE the caller's transaction — the SAME allocator the
// Razorpay capture path uses, so manual and online receipts never collide.
// ============================================================
import { allocateReceiptNumber } from "@/lib/finance/receipt-number";

// ============================================================
// Get Payments (Paginated + Filtered)
// ============================================================

export async function getPayments(params?: {
  status?: PaymentStatus;
  invoiceId?: string;
  page?: number;
  limit?: number;
  /** Receipt no., transaction id, invoice no. or customer name. */
  search?: string;
  /** Leave out checkouts opened more than a day ago and never paid (no proof attached). */
  hideAbandonedCheckouts?: boolean;
  /**
   * Money received in [paidFrom, paidTo): completed payments by the day paid
   * (or entered, when no paid date was recorded). The dashboard's "Cash
   * collected" and the Collections "Collected" tile count exactly these.
   */
  paidFrom?: Date;
  paidTo?: Date;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payments:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const page = params?.page ?? 1;
    const limit = params?.limit ?? 50;
    const skip = (page - 1) * limit;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};

    if (params?.status) {
      where.status = params.status;
    }

    if (params?.invoiceId) {
      where.invoiceId = params.invoiceId;
    }

    const search = params?.search?.trim();
    if (search) {
      where.OR = [
        { receiptNumber: { contains: search, mode: "insensitive" } },
        { transactionId: { contains: search, mode: "insensitive" } },
        { invoice: { invoiceNumber: { contains: search, mode: "insensitive" } } },
        {
          invoice: {
            contact: {
              OR: [
                { firstName: { contains: search, mode: "insensitive" } },
                { lastName: { contains: search, mode: "insensitive" } },
                { company: { contains: search, mode: "insensitive" } },
              ],
            },
          },
        },
      ];
    }

    if (params?.hideAbandonedCheckouts) {
      where.NOT = abandonedCheckoutWhere(new Date());
    }

    if (params?.paidFrom && params?.paidTo) {
      const range = { gte: params.paidFrom, lt: params.paidTo };
      where.status = "COMPLETED";
      where.AND = [...(where.AND ?? []), { OR: [{ paidAt: range }, { paidAt: null, createdAt: range }] }];
    }

    // CRM venue scope: only payments on invoices tied to the CRM's venues.
    const scopedWhere = withScope<Prisma.PaymentWhereInput>(where, await paymentScopeWhere(await venueScopeFor(session.user)));

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({
        where: scopedWhere,
        include: {
          invoice: {
            select: {
              id: true,
              invoiceNumber: true,
              totalAmount: true,
              contact: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  company: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.payment.count({ where: scopedWhere }),
    ]);
    // The sum of every matching payment (not only this page), for a date range.
    const sum =
      params?.paidFrom && params?.paidTo
        ? Number((await prisma.payment.aggregate({ where: scopedWhere, _sum: { amount: true } }))._sum.amount ?? 0)
        : null;

    return {
      success: true as const,
      data: {
        data: serialize(payments),
        total,
        sum,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("[GET_PAYMENTS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch payments" };
  }
}

/**
 * A Razorpay checkout that was opened (a PENDING row is written when the order
 * is created) and never paid, more than a day ago, with no proof attached.
 * These are noise on the payments list and push real payments out of view.
 */
function abandonedCheckoutWhere(now: Date) {
  return {
    AND: [
      { status: "PENDING" as const },
      { receiptUrl: null },
      { createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
    ],
  };
}

// ============================================================
// Payments page headline figures, over every payment (not just the rows the
// list loaded): collected, collected this month, and how many are pending.
// ============================================================

export async function getPaymentListTotals() {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    // CRM venue scope: figures over the CRM's venues only ({} otherwise).
    const sw = await paymentScopeWhere(await venueScopeFor(session.user));
    const scoped = (where: Prisma.PaymentWhereInput) => withScope(where, sw);
    const [collected, thisMonth, pendingCount] = await Promise.all([
      prisma.payment.aggregate({ _sum: { amount: true }, where: scoped({ status: "COMPLETED" }) }),
      prisma.payment.aggregate({
        _sum: { amount: true },
        where: scoped({
          status: "COMPLETED",
          OR: [{ paidAt: { gte: monthStart } }, { paidAt: null, createdAt: { gte: monthStart } }],
        }),
      }),
      prisma.payment.count({
        where: scoped({ status: { in: ["PENDING", "PROCESSING"] }, NOT: abandonedCheckoutWhere(now) }),
      }),
    ]);
    return {
      success: true as const,
      data: {
        collectedTotal: Number(collected._sum.amount ?? 0),
        thisMonth: Number(thisMonth._sum.amount ?? 0),
        pendingCount,
      },
    };
  } catch (error) {
    console.error("[GET_PAYMENT_LIST_TOTALS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch payment totals" };
  }
}

// ============================================================
// Record Payment (Manual)
// ============================================================

export async function recordPayment(data: {
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  transactionId?: string;
  notes?: string;
  receiptUrl?: string;
  /** "Date paid", an India day as YYYY-MM-DD. Empty = now. See src/lib/finance/paid-on.ts. */
  paidOn?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payments:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (!Number.isFinite(data.amount) || data.amount <= 0) {
      return { success: false as const, error: "Amount must be positive" };
    }

    // "Date paid": empty or today = now (unchanged); an earlier day = noon India
    // time that day; never in the future, never before this month (3-day grace).
    const paidOn = parsePaidOn(data.paidOn, new Date());
    if (!paidOn.ok) return { success: false as const, error: paidOn.error };
    // Finance controls on (docs/finance-ops, lock 3, DECISIONS F5): a receipt is
    // dated the day it is recorded; bank matching shows when the money arrived.
    if (paidOn.backdated && !receiptDateAllowed(istDateKey(paidOn.date), String(data.method), new Date()) && (await isHrOpsFlagOn("finance_ops"))) {
      return refused(session.user.id as string, "Invoice", data.invoiceId, "A receipt is dated the day it is recorded. Only cash counted after closing may take the previous working day.");
    }
    const paidAt = paidOn.date;

    const invoice = await prisma.invoice.findUnique({
      where: { id: data.invoiceId },
      select: {
        id: true,
        totalAmount: true,
        paidAmount: true,
        balanceDue: true,
        status: true,
        dueDate: true,
        issueDate: true,
      },
    });

    if (!invoice) {
      return { success: false as const, error: "Invoice not found" };
    }
    // The ledger books the sale on the invoice's issue date; cash dated before
    // it would be posted against the customer before they owed anything.
    if (paidOn.backdated && istDateKey(paidAt) < istDateKey(invoice.issueDate)) {
      return {
        success: false as const,
        error: `Date paid can't be before the invoice date (${formatKey(istDateKey(invoice.issueDate))}).`,
      };
    }
    // CRM venue scope (payments:create is not a CRM permission today).
    if (!(await invoiceInScope(await venueScopeFor(session.user), invoice.id))) {
      return { success: false as const, error: "Invoice not found" };
    }

    if (invoice.status === "PAID") {
      return { success: false as const, error: "Invoice is already fully paid" };
    }

    if (invoice.status === "CANCELLED") {
      return {
        success: false as const,
        error: "Cannot record payment for cancelled invoice",
      };
    }

    // Cash can only be taken against an invoice that is owed — never a DRAFT
    // (still editable) or any other non-collectable state. The app-wide rule
    // (src/lib/finance/issued-invoices.ts): SENT, PARTIALLY_PAID or OVERDUE.
    if (!isCollectibleInvoice(invoice.status)) {
      return {
        success: false as const,
        error: "Invoice must be sent before a payment can be recorded",
      };
    }

    // Finance controls on (docs/finance-ops, spec §7): cash for one customer's
    // event never goes above ₹1,99,999 in total.
    if (data.method === "CASH" && (await isHrOpsFlagOn("finance_ops"))) {
      const refusal = await cashLimitCheck(invoice.id, data.amount);
      if (refusal) return refused(session.user.id as string, "Invoice", invoice.id, refusal);
    }

    const balancePaise = toPaise(Number(invoice.balanceDue));
    const amountPaise = toPaise(data.amount);
    if (amountPaise > balancePaise) {
      return {
        success: false as const,
        error: `Payment amount exceeds balance due (${toRupees(balancePaise).toFixed(2)})`,
      };
    }

    // Reject an unsafe receipt reference (never execute on open).
    if (data.receiptUrl && !isSafeReceiptUrl(data.receiptUrl)) {
      return { success: false as const, error: "Unsupported receipt — use an image, PDF or https link." };
    }

    // The cash receipt is posted to the GL on the payment's date
    // (postPaymentReceived uses paidAt). If Finance has closed that month, the
    // posting would be refused after the payment is saved, leaving cash off the
    // books, so refuse here instead. Only an earlier day can land in a closed month.
    if (paidOn.backdated) {
      const period = await prisma.finPeriod.findUnique({
        where: { fy_period: { fy: fyForDate(paidAt), period: periodForDate(paidAt) } },
        select: { status: true },
      });
      if (period && period.status !== "OPEN") {
        const month = paidAt.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
        return {
          success: false as const,
          error: `The accounts for ${month} are closed, so a payment can't be dated in that month. Pick a later date or ask Finance.`,
        };
      }
    }

    // Atomic: allocate the receipt number from a gapless FinSequence counter,
    // create the payment, and CREDIT the invoice with a relative increment (not
    // an absolute write from a stale read), then re-read inside the same
    // transaction to set balance/status — so concurrent payments can't clobber
    // each other or mint a duplicate receipt number. All balance math is done in
    // integer paise to avoid float drift; balanceDue is rounded (never negative,
    // never a micro-balance) before persisting to the Decimal column.
    const txResult = await prisma.$transaction(async (tx) => {
      const receiptNumber = await allocateReceiptNumber(tx);
      const created = await tx.payment.create({
        data: {
          invoiceId: data.invoiceId,
          amount: data.amount,
          method: data.method,
          status: "COMPLETED",
          transactionId: data.transactionId || null,
          receiptNumber,
          notes: data.notes || null,
          receiptUrl: data.receiptUrl || null,
          receiptUploadedAt: data.receiptUrl ? new Date() : null,
          paidAt,
        },
      });
      const credited = await tx.invoice.update({
        where: { id: data.invoiceId },
        data: { paidAmount: { increment: data.amount } },
        select: { totalAmount: true, paidAmount: true },
      });
      const paidPaise = toPaise(Number(credited.paidAmount));
      // Over-collection guard INSIDE the tx: the pre-tx balance check read a stale
      // snapshot, so a concurrent payment / double-submit could push total paid past
      // the invoice total. The `increment` above took a row lock, so this post-increment
      // read reflects any concurrent committed credit — if we overshot, roll back.
      if (paidPaise > toPaise(Number(credited.totalAmount)) + 1) throw new Error("OVERPAY");
      const balPaise = toPaise(Number(credited.totalAmount)) - paidPaise;
      await tx.invoice.update({
        where: { id: data.invoiceId },
        data: {
          balanceDue: toRupees(Math.max(0, balPaise)),
          status: balPaise <= 0 ? "PAID" : "PARTIALLY_PAID",
        },
      });
      // Flip fully-covered installments PENDING→COMPLETED in the same tx.
      await allocatePaidAmountToInstallments(tx, data.invoiceId, toRupees(paidPaise));
      return { payment: created, receiptNumber, newBalanceDue: toRupees(balPaise) };
    });
    const { payment, receiptNumber, newBalanceDue } = txResult;

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "Payment",
      entityId: payment.id,
    });

    notify({
      userId: session.user.id as string,
      type: "PAYMENT_RECEIVED",
      title: "Payment Recorded",
      message: `Payment of ${formatINR(data.amount)} recorded (${receiptNumber}).`,
      actionUrl: `/invoices/${data.invoiceId}`,
    });

    // The customer's own app logins see the payment too, with the same notice
    // the gateway capture sends. The payment row is committed above; delivery
    // is not awaited. This path creates the payment, so this is its only notice.
    void notifyCustomerOfPayment(payment.id);

    // Fire-and-forget: Send payment receipt email
    try {
      const invoiceWithContact = await prisma.invoice.findUnique({
        where: { id: data.invoiceId },
        select: {
          invoiceNumber: true,
          balanceDue: true,
          contact: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
      });

      if (invoiceWithContact?.contact?.email) {
        const isFullyPaid = newBalanceDue <= 0;
        const emailTo = invoiceWithContact.contact.email;
        // after() so the receipt email survives a serverless freeze.
        after(() =>
        sendEmail({
          to: emailTo,
          subject: `Payment Received — ${receiptNumber}`,
          html: paymentReceivedEmail({
            contactName: `${invoiceWithContact.contact.firstName} ${invoiceWithContact.contact.lastName}`,
            receiptNumber,
            invoiceNumber: invoiceWithContact.invoiceNumber,
            paymentAmount: formatINR(data.amount),
            paymentMethod: data.method,
            // The day the customer paid, on India's calendar.
            paymentDate: paidAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }),
            remainingBalance: formatINR(Math.max(0, newBalanceDue)),
            isFullyPaid,
          }),
        }).catch((err) => console.error("[PAYMENT_EMAIL_ERROR]", err))
        );
      }
    } catch (emailErr) {
      console.error("[PAYMENT_EMAIL_ERROR]", emailErr);
    }

    // Post the cash receipt to the General Ledger. Runs in after() so it's
    // guaranteed to execute post-response on serverless (instead of being a
    // fire-and-forget promise that can be dropped on function freeze), without
    // blocking the response. Idempotent; the daily gl-reconcile is the backstop.
    after(() =>
      postPaymentReceived(payment.id, session.user.id as string).catch((err) => {
        console.error("[PAYMENT_GL_POST_ERROR]", err);
        void reportSystemFailure({
          area: "GL posting",
          title: "Payment cash-receipt failed to post",
          detail: `Payment ${payment.id}: ${err instanceof Error ? err.message : "unknown"}. AR/cash may be unreconciled.`,
          actionUrl: "/finance",
        });
      })
    );

    // BookMyShow-style: if this payment covers the booking advance, the held
    // slot auto-confirms and the customer gets confirmations (best-effort).
    await maybeConfirmBookingOnPayment(data.invoiceId);

    // Velos: reward on-time collection (finance). Best-effort.
    await velosOnPaymentCollected({
      paymentId: payment.id,
      ownerId: session.user.id as string,
      onOrBeforeDue: !invoice.dueDate || new Date() <= invoice.dueDate,
    });

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${data.invoiceId}`);
    revalidatePath("/payments");
    revalidatePath("/bookings");
    return { success: true as const, data: serialize(payment) };
  } catch (error) {
    if (error instanceof Error && error.message === "OVERPAY") {
      return { success: false as const, error: "This payment would exceed the invoice balance — it was just paid by another entry. Refresh and check the balance." };
    }
    console.error("[RECORD_PAYMENT_ERROR]", error);
    return { success: false as const, error: "Failed to record payment" };
  }
}

// ============================================================
// Verify a customer-submitted payment proof (PENDING → COMPLETED)
// ============================================================

// ============================================================
// Reject a customer's payment proof (wrong screenshot, or a duplicate of money
// already recorded by hand). The proof row is marked FAILED, so it leaves the
// "proofs to verify" card and the home tile; nothing is credited and nothing is
// posted to the GL. Only a still-PENDING proof can be rejected.
// ============================================================

export async function rejectPaymentProof(paymentId: string, reason: string) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    const why = (reason ?? "").trim().slice(0, 500);
    if (!why) return { success: false as const, error: "Add a reason so the team knows why this proof was rejected." };

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, status: true, receiptUrl: true, notes: true, invoiceId: true },
    });
    if (!payment) return { success: false as const, error: "Payment not found" };
    // CRM venue scope (payments:update is not a CRM permission today).
    if (!(await invoiceInScope(await venueScopeFor(session.user), payment.invoiceId))) {
      return { success: false as const, error: "Payment not found" };
    }
    if (payment.status !== "PENDING" || !payment.receiptUrl) {
      return { success: false as const, error: "Only a pending payment proof can be rejected" };
    }

    const stamp = format(istWallClock(new Date()), "d MMM yyyy");
    const line = `Proof rejected on ${stamp} by ${session.user.name ?? "staff"}: ${why}`;
    // Winner-gated: a proof verified (or rejected) in another tab meanwhile is left alone.
    const flip = await prisma.payment.updateMany({
      where: { id: paymentId, status: "PENDING", receiptUrl: { not: null } },
      data: { status: "FAILED", notes: [payment.notes, line].filter(Boolean).join("\n") },
    });
    if (flip.count !== 1) {
      return { success: false as const, error: "This proof was just verified or rejected by someone else" };
    }

    await logActivity({
      userId: session.user.id as string,
      action: "rejected_proof",
      entityType: "Payment",
      entityId: paymentId,
      changes: { reason: why, invoiceId: payment.invoiceId },
    });

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${payment.invoiceId}`);
    revalidatePath("/payments");
    return { success: true as const, data: { id: paymentId } };
  } catch (error) {
    console.error("[REJECT_PAYMENT_PROOF_ERROR]", error);
    return { success: false as const, error: "Failed to reject the proof" };
  }
}

export async function verifyPaymentProof(paymentId: string) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: { invoice: { select: { id: true, status: true } } },
    });
    if (!payment) return { success: false as const, error: "Payment not found" };
    // CRM venue scope (payments:update is not a CRM permission today).
    if (!(await invoiceInScope(await venueScopeFor(session.user), payment.invoiceId))) {
      return { success: false as const, error: "Payment not found" };
    }
    // STRICT allow-list: only a genuine PENDING proof can be verified (blocks
    // already-COMPLETED, plus FAILED / REFUNDED / PROCESSING).
    if (payment.status !== "PENDING")
      return { success: false as const, error: "Only a pending payment proof can be verified" };
    if (!payment.receiptUrl)
      return { success: false as const, error: "This payment has no attached proof to verify" };
    if (payment.invoice.status === "CANCELLED")
      return { success: false as const, error: "Invoice is cancelled" };
    // Fast reject: nothing left to collect. Pending proofs don't reduce balanceDue,
    // so two proofs for the same invoice can both pass the submit-time guard; without
    // this (and the in-tx overshoot guard below) verifying both would over-collect.
    if (payment.invoice.status === "PAID")
      return { success: false as const, error: "This invoice is already fully paid — nothing to verify against." };
    // Money is only taken against an owed invoice (SENT, PARTIALLY_PAID or
    // OVERDUE: src/lib/finance/issued-invoices.ts), the rule recordPayment and
    // the customer's proof submission apply too. A DRAFT hasn't been sent and a
    // REFUNDED invoice is closed, so neither can be credited.
    if (!isCollectibleInvoice(payment.invoice.status))
      return {
        success: false as const,
        error: "This invoice isn't open for payment (it must be sent, part-paid or overdue), so this proof can't be verified against it.",
      };

    // Atomic + idempotent: only the writer that flips this PENDING row proceeds
    // to credit the invoice (relative increment, re-read for status) — so a
    // double-verify can't double-count. If the payment has no receipt number yet
    // we allocate one from the gapless FinSequence counter INSIDE the same
    // transaction (no read-then-generate window). Balance math is integer paise.
    const existingReceipt = payment.receiptNumber;
    const { verified, receiptNumber } = await prisma.$transaction(async (tx) => {
      const receiptNumber = existingReceipt || (await allocateReceiptNumber(tx));
      const flip = await tx.payment.updateMany({
        where: { id: paymentId, status: "PENDING" },
        data: { status: "COMPLETED", paidAt: new Date(), receiptNumber },
      });
      if (flip.count !== 1) return { verified: false, receiptNumber }; // someone else verified it first
      const credited = await tx.invoice.update({
        where: { id: payment.invoice.id },
        data: { paidAmount: { increment: Number(payment.amount) } },
        select: { totalAmount: true, paidAmount: true },
      });
      const paidPaise = toPaise(Number(credited.paidAmount));
      // Over-collection guard: verifying this proof must not push total paid past the
      // invoice total (another proof/payment may have settled it first). The locked
      // increment reflects concurrent committed credits — if we overshot, roll back so
      // the proof stays PENDING rather than double-crediting + posting a phantom receipt.
      if (paidPaise > toPaise(Number(credited.totalAmount)) + 1) throw new Error("OVERPAY");
      const balPaise = toPaise(Number(credited.totalAmount)) - paidPaise;
      await tx.invoice.update({
        where: { id: payment.invoice.id },
        data: {
          balanceDue: toRupees(Math.max(0, balPaise)),
          status: balPaise <= 0 ? "PAID" : "PARTIALLY_PAID",
        },
      });
      // Flip fully-covered installments PENDING→COMPLETED in the same tx.
      await allocatePaidAmountToInstallments(tx, payment.invoice.id, toRupees(paidPaise));
      return { verified: true, receiptNumber };
    });
    if (!verified) return { success: false as const, error: "This payment was just verified by someone else" };

    await logActivity({
      userId: session.user.id as string,
      action: "verified",
      entityType: "Payment",
      entityId: paymentId,
    });

    // Tell the customer's app logins, as the gateway capture does. Only the call
    // that flipped this proof PENDING → COMPLETED gets here (a repeat verify is
    // refused above, and a Razorpay capture never re-completes a COMPLETED
    // payment), so one payment gets one notice. Not awaited.
    void notifyCustomerOfPayment(paymentId);

    // Post the verified cash receipt to the General Ledger via after() so it
    // can't be dropped on a serverless freeze (idempotent; reconcile backstop).
    after(() =>
      postPaymentReceived(paymentId, session.user.id as string).catch((err) => {
        console.error("[PAYMENT_GL_POST_ERROR]", err);
        void reportSystemFailure({
          area: "GL posting",
          title: "Payment cash-receipt failed to post",
          detail: `Payment ${paymentId}: ${err instanceof Error ? err.message : "unknown"}. AR/cash may be unreconciled.`,
          actionUrl: "/finance",
        });
      })
    );

    // Same BookMyShow-style confirm + customer notifications as a recorded payment.
    await maybeConfirmBookingOnPayment(payment.invoice.id);

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${payment.invoice.id}`);
    revalidatePath("/payments");
    revalidatePath("/bookings");
    return { success: true as const, data: { id: paymentId, receiptNumber } };
  } catch (error) {
    if (error instanceof Error && error.message === "OVERPAY") {
      return { success: false as const, error: "Verifying this proof would over-collect — the invoice balance is already covered. Reject this duplicate proof instead." };
    }
    console.error("[VERIFY_PAYMENT_PROOF_ERROR]", error);
    return { success: false as const, error: "Failed to verify payment" };
  }
}

// ============================================================
// Create Razorpay Order (direct SDK call — no self-referential fetch)
// ============================================================

// ============================================================
// Payment-gateway diagnostics — "Test connection"
// ------------------------------------------------------------
// Staff-only health check that answers "why isn't payment collection
// working?" WITHOUT exposing any secret. It pings Razorpay with the
// configured server keys (a harmless read — list one order) so we can tell
// the real failure modes apart:
//   • keys missing         → nothing in the environment
//   • keys invalid/rotated → Razorpay returns 401
//   • test-mode keys       → rzp_test_… collects NO real money
//   • public/server mismatch → browser checkout would use another account
//   • webhook secret unset → a captured payment may not post back if the
//     customer closes the tab before the verify round-trip
// Returns only safe, masked info — never the secret or webhook value.
// ============================================================

type GatewayCheck = {
  ok: boolean;
  level: "pass" | "warn" | "fail";
  label: string;
  detail: string;
};

export async function getPaymentGatewayHealth(): Promise<
  | {
      success: true;
      configured: boolean;
      mode: "live" | "test" | "unknown";
      keyIdMasked: string | null;
      keysValid: boolean | null;
      webhookSecretSet: boolean;
      checks: GatewayCheck[];
      headline: string;
      canCollect: boolean;
    }
  | { success: false; error: string }
> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role as string, "payments:create")) {
    return { success: false as const, error: "Insufficient permissions" };
  }

  const keyId = razorpayKeyId();
  const secret = razorpayKeySecret();
  const publicKeyId = (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "").trim() || null;
  const webhookSecretSet = !!razorpayWebhookSecret();
  const configured = !!(keyId && secret);

  const mode: "live" | "test" | "unknown" = keyId?.startsWith("rzp_live_")
    ? "live"
    : keyId?.startsWith("rzp_test_")
      ? "test"
      : "unknown";
  const keyIdMasked = keyId ? `${keyId.slice(0, 12)}…${keyId.slice(-4)}` : null;

  // Live validity probe — a read-only call that authenticates without side
  // effects. A 401 means the key pair is wrong/rotated.
  let keysValid: boolean | null = null;
  let probeError = "";
  if (configured) {
    try {
      const Razorpay = (await import("razorpay")).default;
      const razorpay = new Razorpay({ key_id: keyId, key_secret: secret });
      await razorpay.orders.all({ count: 1 });
      keysValid = true;
    } catch (e: unknown) {
      keysValid = false;
      const err = e as { statusCode?: number; error?: { description?: string }; message?: string };
      probeError =
        err?.statusCode === 401
          ? "401 Authentication failed — the key id/secret pair is wrong or has been regenerated."
          : err?.error?.description || err?.message || "Unknown error contacting Razorpay.";
    }
  }

  const publicMatch = publicKeyId && keyId ? publicKeyId === keyId : null;

  const checks: GatewayCheck[] = [
    {
      ok: configured,
      level: configured ? "pass" : "fail",
      label: "API keys present",
      detail: configured
        ? `Key id ${keyIdMasked} and secret are set.`
        : "RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are missing from the environment.",
    },
    {
      ok: keysValid === true,
      level: keysValid === true ? "pass" : keysValid === false ? "fail" : "warn",
      label: "Razorpay accepts the keys",
      detail:
        keysValid === true
          ? "Razorpay authenticated the key pair successfully."
          : keysValid === false
            ? probeError
            : "Not tested — keys are not configured.",
    },
    {
      ok: mode === "live",
      level: mode === "live" ? "pass" : mode === "test" ? "warn" : "warn",
      label: "Live mode (collects real money)",
      detail:
        mode === "live"
          ? "Live keys (rzp_live_…) — real payments are collected."
          : mode === "test"
            ? "TEST keys (rzp_test_…) — checkout works but NO real money is collected. Replace with Live keys to take real payments."
            : "Could not read the mode from the key id.",
    },
    {
      ok: publicMatch !== false,
      level: publicMatch === false ? "fail" : "pass",
      label: "Browser key matches server key",
      detail:
        publicMatch === false
          ? "NEXT_PUBLIC_RAZORPAY_KEY_ID is a DIFFERENT key than RAZORPAY_KEY_ID — the checkout popup and the server would use different accounts, so verification fails. Set them to the same key id."
          : publicKeyId
            ? "Public key id matches the server key id."
            : "No separate public key set (the server sends the key id to the browser — fine).",
    },
    {
      ok: webhookSecretSet,
      level: webhookSecretSet ? "pass" : "warn",
      label: "Webhook secret set",
      detail: webhookSecretSet
        ? "RAZORPAY_WEBHOOK_SECRET is set. Confirm the webhook URL in the Razorpay dashboard points to /api/payments/webhook."
        : "RAZORPAY_WEBHOOK_SECRET is not set. Payments still complete via the browser verify step, but if a customer closes the tab mid-payment, the capture won't post back automatically.",
    },
  ];

  const canCollect = configured && keysValid === true && mode === "live" && publicMatch !== false;

  let headline: string;
  if (!configured) {
    headline = "Not configured — add your Razorpay Live key id and secret in Vercel.";
  } else if (keysValid === false) {
    headline = "Razorpay is rejecting your keys. Regenerate the Live key/secret in the dashboard and update Vercel.";
  } else if (mode === "test") {
    headline = "Connected, but in TEST mode — no real money is collected. Switch to Live keys.";
  } else if (publicMatch === false) {
    headline = "Key mismatch between browser and server — checkout will fail verification. Align the two key ids.";
  } else if (mode === "unknown") {
    headline = "Keys work, but the mode couldn't be read. Verify these are your Live keys.";
  } else {
    headline = "Live and authenticated — you're ready to collect real payments.";
  }

  return {
    success: true as const,
    configured,
    mode,
    keyIdMasked,
    keysValid,
    webhookSecretSet,
    checks,
    headline,
    canCollect,
  };
}

export async function createRazorpayOrder(invoiceId: string, amount: number) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Raising a payment REQUEST is enough here — the money is recorded by the
    // gateway callback, not by this caller. recordPayment keeps payments:create.
    const mayAsk =
      hasPermission(session.user.role as string, "payments:create") ||
      hasPermission(session.user.role as string, "payments:link");
    if (!mayAsk) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (!razorpayConfigured()) {
      return { success: false as const, error: "Razorpay is not configured" };
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        invoiceNumber: true,
        balanceDue: true,
        status: true,
        // The booking's status, hold window and money on ALL its invoices: the
        // facts the one lapsed-hold rule needs (src/lib/holds/lapsed-hold.ts).
        booking: { select: HOLD_FACTS_SELECT },
      },
    });

    if (!invoice) {
      return { success: false as const, error: "Invoice not found" };
    }
    // CRM venue scope: payment requests only on the CRM's venues' invoices.
    if (!(await invoiceInScope(await venueScopeFor(session.user), invoice.id))) {
      return { success: false as const, error: "Invoice not found" };
    }

    if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
      return {
        success: false as const,
        error: "Cannot create payment for this invoice",
      };
    }

    // The pay links' hold rule (src/lib/holds/checkout-guard.ts), in the team's
    // words: no checkout on a lapsed hold, and no NEW checkout once the hold's
    // window has passed unless money that doesn't rely on a checkout's 15-minute
    // grace is already against the booking. Every order restarts that grace, so
    // otherwise an expired hold could keep its date. The fix is on the booking:
    // extend the hold or start a new one.
    const holdRefusal = holdCheckoutRefusal(invoice.booking, new Date());
    if (holdRefusal) {
      return { success: false as const, error: STAFF_HOLD_CHECKOUT_ERROR[holdRefusal] };
    }

    if (!Number.isFinite(amount)) {
      return { success: false as const, error: "Invalid payment amount" };
    }
    // Same rule as the public link: exact balance (to the paisa) when this
    // clears it or would leave under Rs 1, whole rupees otherwise.
    const resolved = resolvePublicPayAmount(Number(amount), Number(invoice.balanceDue));
    if (!resolved.ok) {
      return {
        success: false as const,
        error:
          resolved.reason === "below_minimum"
            ? "The balance left is under ₹1, which is below the online minimum. Record it as a payment instead."
            : "Invalid payment amount",
      };
    }
    const pay = resolved.pay;

    // Create Razorpay order directly via SDK
    const Razorpay = (await import("razorpay")).default;
    const razorpay = new Razorpay({
      key_id: razorpayKeyId(),
      key_secret: razorpayKeySecret(),
    });

    const amountInPaise = Math.round(pay * 100);
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: "INR",
      receipt: invoice.invoiceNumber,
      notes: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
      },
    });

    // Create a pending payment record
    await prisma.payment.create({
      data: {
        invoiceId,
        amount: pay,
        method: "RAZORPAY",
        status: "PENDING",
        razorpayOrderId: order.id,
      },
    });

    return {
      success: true as const,
      data: {
        orderId: order.id,
        amount: amountInPaise,
        currency: "INR",
        keyId: razorpayKeyId(),
      },
    };
  } catch (error) {
    console.error("[CREATE_RAZORPAY_ORDER_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to create Razorpay order",
    };
  }
}

// ============================================================
// Verify Razorpay Payment (direct crypto — no self-referential fetch)
// ============================================================

export async function verifyRazorpayPayment(data: {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
  invoiceId: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payments:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const keySecret = razorpayKeySecret();
    if (!keySecret) {
      return { success: false as const, error: "Razorpay is not configured" };
    }

    const crypto = (await import("crypto")).default;

    // Verify payment signature (timing-safe)
    const generatedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${data.razorpay_order_id}|${data.razorpay_payment_id}`)
      .digest("hex");

    const genBuf = Buffer.from(generatedSignature);
    const provBuf = Buffer.from(data.razorpay_signature || "");
    const signatureValid =
      genBuf.length === provBuf.length && crypto.timingSafeEqual(genBuf, provBuf);
    if (!signatureValid) {
      // Only a checkout still in flight is marked failed. A bad signature must
      // never touch a payment that already completed: anyone holding the
      // order id could otherwise turn a paid receipt into FAILED.
      await prisma.payment.updateMany({
        where: { razorpayOrderId: data.razorpay_order_id, status: "PENDING" },
        data: { status: "FAILED" },
      });
      return { success: false as const, error: "Invalid payment signature" };
    }

    // Idempotent + atomic credit, bound to the payment's OWN invoice (not the
    // caller-supplied invoiceId — that could target another tenant's invoice).
    const applied = await applyRazorpayCapture({
      razorpayOrderId: data.razorpay_order_id,
      razorpayPaymentId: data.razorpay_payment_id,
      razorpaySignature: data.razorpay_signature,
    });
    if (!applied.ok) return { success: false as const, error: applied.error };
    if (data.invoiceId && data.invoiceId !== applied.invoiceId) {
      return { success: false as const, error: "Invoice mismatch for this payment" };
    }

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${applied.invoiceId}`);
    revalidatePath("/payments");
    return { success: true as const, data: { invoiceId: applied.invoiceId } };
  } catch (error) {
    console.error("[VERIFY_RAZORPAY_PAYMENT_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to verify Razorpay payment",
    };
  }
}

// ============================================================
// PUBLIC payment link flow (no login) — a customer opens /pay/<invoiceId> and
// pays via Razorpay. The unguessable invoice id is the access token; the
// Razorpay signature self-authenticates the capture. These mirror the authed
// order/verify but skip the session/permission gate (there is no logged-in
// customer). They never expose anything beyond what a payer needs.
// ============================================================

export async function getPublicInvoiceForPayment(invoiceId: string) {
  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        totalAmount: true,
        balanceDue: true,
        paidAmount: true,
        contact: { select: { firstName: true, lastName: true, email: true, phone: true } },
        booking: { select: { eventName: true, date: true, eventType: true, venueId: true } },
        installments: { select: { label: true, amount: true, status: true, dueDate: true }, orderBy: { dueDate: "asc" } },
      },
    });
    if (!invoice) return { success: false as const, error: "Invoice not found" };
    // Status-quo default: the earliest unpaid installment (per the staged
    // plan) becomes the pre-selected amount on the pay page; the full balance
    // stays one tap away. Clamped to the remaining balance.
    const balance = Number(invoice.balanceDue);
    const nextInst = invoice.installments.find((x) => x.status !== "COMPLETED" && Number(x.amount) > 0);
    // The amount the order will really charge (resolvePublicPayAmount), so the
    // picker never offers a "Due now" that is the full balance in disguise.
    const nextResolved =
      nextInst && balance > 0 ? resolvePublicPayAmount(Math.min(Number(nextInst.amount), balance), balance) : null;
    const nextDue =
      nextInst && nextResolved?.ok && nextResolved.pay < Math.round(balance * 100) / 100
        ? { label: nextInst.label, amount: nextResolved.pay }
        : null;
    return {
      success: true as const,
      data: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        status: invoice.status,
        total: Number(invoice.totalAmount),
        balanceDue: Number(invoice.balanceDue),
        paid: Number(invoice.paidAmount),
        nextDue,
        customerName: `${invoice.contact.firstName} ${invoice.contact.lastName ?? ""}`.trim(),
        customerEmail: invoice.contact.email ?? "",
        customerPhone: invoice.contact.phone ?? "",
        eventName: invoice.booking?.eventName ?? null,
        // Public-safe context for social-proof matching on /pay (non-PII).
        eventType: invoice.booking?.eventType ?? null,
        venueId: invoice.booking?.venueId ?? null,
      },
    };
  } catch (error) {
    console.error("[GET_PUBLIC_INVOICE_ERROR]", error);
    return { success: false as const, error: "Failed to load invoice" };
  }
}

export async function createPublicRazorpayOrder(invoiceId: string, amount: number) {
  try {
    if (!razorpayConfigured()) {
      return { success: false as const, error: "Online payment is not configured" };
    }
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, invoiceNumber: true, balanceDue: true, status: true,
        // The booking's status, hold window and money on ALL its invoices: the
        // facts the one lapsed-hold rule needs (src/lib/holds/lapsed-hold.ts).
        booking: { select: HOLD_FACTS_SELECT },
      },
    });
    if (!invoice) return { success: false as const, error: "Invoice not found" };
    if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
      return { success: false as const, error: "This invoice is not payable" };
    }
    // A public hold link's invoice stays SENT after the 4h expiry cron releases
    // the booking. Refuse to take an advance for a slot that's already been
    // cancelled/re-sold — otherwise money is captured with no confirmable slot.
    if (invoice.booking && invoice.booking.status === "CANCELLED") {
      return { success: false as const, error: CANCELLED_BOOKING_CHECKOUT_ERROR };
    }
    // Same for a hold that has LAPSED but not been released yet (window passed,
    // no money on any invoice, no proof awaiting verification, no checkout in
    // the last 15 minutes). The team's availability board and the customer's
    // calendar already show that date as free, so don't open a checkout for it.
    // A hold with money, or with a checkout already in flight, is not lapsed.
    const now = new Date();
    if (invoice.booking && isHoldLapsed(invoice.booking, now)) {
      return { success: false as const, error: HOLD_LAPSED_CHECKOUT_ERROR };
    }
    // Every order starts a new 15-minute checkout grace, and that grace keeps a
    // hold from lapsing. So once the window has passed, don't open another one
    // unless money that doesn't depend on the grace is already against the
    // booking (src/lib/holds/checkout-guard.ts); otherwise repeated checkouts
    // could hold the date indefinitely. A checkout started before expiry still
    // protects the hold, and anything it captures is still applied.
    if (invoice.booking && newCheckoutWouldExtendHold(invoice.booking, now)) {
      return { success: false as const, error: HOLD_WINDOW_CLOSED_CHECKOUT_ERROR };
    }
    // Whole rupees for a part payment; the exact balance (to the paisa) when the
    // payment would clear it or leave under Rs 1 (src/lib/payments/public-pay-amount.ts).
    const resolved = resolvePublicPayAmount(Number(amount), Number(invoice.balanceDue));
    if (!resolved.ok) {
      return {
        success: false as const,
        error:
          resolved.reason === "below_minimum"
            ? "The balance left is under ₹1, so it can't be paid online. Please contact us to close it."
            : "Invalid payment amount",
      };
    }
    const pay = resolved.pay;

    const Razorpay = (await import("razorpay")).default;
    const razorpay = new Razorpay({
      key_id: razorpayKeyId(),
      key_secret: razorpayKeySecret(),
    });
    const order = await razorpay.orders.create({
      amount: Math.round(pay * 100),
      currency: "INR",
      receipt: invoice.invoiceNumber,
      notes: { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, source: "payment_link" },
    });
    await prisma.payment.create({
      data: { invoiceId, amount: pay, method: "RAZORPAY", status: "PENDING", razorpayOrderId: order.id },
    });
    return {
      success: true as const,
      data: { orderId: order.id, amount: Math.round(pay * 100), currency: "INR", keyId: razorpayKeyId() },
    };
  } catch (error: unknown) {
    // Razorpay SDK errors look like { statusCode, error: { code, description } }.
    const e = error as { statusCode?: number; error?: { code?: string; description?: string } };
    const desc = e?.error?.description;
    console.error("[CREATE_PUBLIC_RAZORPAY_ORDER_ERROR]", {
      statusCode: e?.statusCode,
      code: e?.error?.code,
      description: desc,
      raw: desc ? undefined : error,
    });
    if (e?.statusCode === 401) {
      return { success: false as const, error: "Payment gateway authentication failed. Please contact us — the link will be reissued." };
    }
    return {
      success: false as const,
      error: desc ? `Couldn't start payment: ${desc}` : "Failed to start payment. Please try again or contact us.",
    };
  }
}

export async function verifyPublicRazorpayPayment(data: {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}) {
  try {
    const keySecret = razorpayKeySecret();
    if (!keySecret) {
      return { success: false as const, error: "Online payment is not configured" };
    }
    const crypto = (await import("crypto")).default;
    const generatedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${data.razorpay_order_id}|${data.razorpay_payment_id}`)
      .digest("hex");
    const genBuf = Buffer.from(generatedSignature);
    const provBuf = Buffer.from(data.razorpay_signature || "");
    const signatureValid =
      genBuf.length === provBuf.length && crypto.timingSafeEqual(genBuf, provBuf);
    if (!signatureValid) {
      // Only a checkout still in flight is marked failed. A bad signature must
      // never touch a payment that already completed: anyone holding the
      // order id could otherwise turn a paid receipt into FAILED.
      await prisma.payment.updateMany({
        where: { razorpayOrderId: data.razorpay_order_id, status: "PENDING" },
        data: { status: "FAILED" },
      });
      return { success: false as const, error: "Invalid payment signature" };
    }
    // Idempotent, atomic credit bound to the payment's own invoice via the order id.
    const applied = await applyRazorpayCapture({
      razorpayOrderId: data.razorpay_order_id,
      razorpayPaymentId: data.razorpay_payment_id,
      razorpaySignature: data.razorpay_signature,
    });
    if (!applied.ok) return { success: false as const, error: applied.error };
    revalidatePath("/invoices");
    revalidatePath(`/invoices/${applied.invoiceId}`);
    revalidatePath("/payments");
    return { success: true as const, data: { invoiceId: applied.invoiceId } };
  } catch (error) {
    console.error("[VERIFY_PUBLIC_RAZORPAY_PAYMENT_ERROR]", error);
    return { success: false as const, error: "Failed to confirm payment" };
  }
}

// ============================================================
// Get Payment Stats
// ============================================================

export async function getPaymentStats() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payments:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1
    );

    // CRM venue scope: figures over the CRM's venues only ({} otherwise).
    const scope = await venueScopeFor(session.user);
    const [isw, psw] = await Promise.all([invoiceScopeWhere(scope), paymentScopeWhere(scope)]);

    const [todayCollections, pendingPayments, overdueAmount] = await Promise.all(
      [
        // Today's collections
        prisma.payment.aggregate({
          _sum: { amount: true },
          where: withScope<Prisma.PaymentWhereInput>({
            status: "COMPLETED",
            paidAt: { gte: todayStart, lt: todayEnd },
          }, psw),
        }),
        // Pending payments
        prisma.invoice.aggregate({
          _sum: { balanceDue: true },
          where: withScope<Prisma.InvoiceWhereInput>({
            status: { in: ["SENT", "PARTIALLY_PAID"] },
          }, isw),
        }),
        // Overdue amount
        prisma.invoice.aggregate({
          _sum: { balanceDue: true },
          where: withScope<Prisma.InvoiceWhereInput>({ status: "OVERDUE" }, isw),
        }),
      ]
    );

    return {
      success: true as const,
      data: {
        todayCollections: Number(todayCollections._sum.amount ?? 0),
        pendingPayments: Number(pendingPayments._sum.balanceDue ?? 0),
        overdueAmount: Number(overdueAmount._sum.balanceDue ?? 0),
      },
    };
  } catch (error) {
    console.error("[GET_PAYMENT_STATS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch payment stats" };
  }
}

// ============================================================
// Generate Payment Link
// ------------------------------------------------------------
// Produces a shareable link to the customer portal, where the customer pays
// the invoice through the Razorpay payment GATEWAY (checkout) — see
// src/app/(portal)/portal/invoices. Razorpay is used purely as the gateway at
// pay-time; we deliberately do NOT use Razorpay's separate "Payment Links"
// product (which needs separate account activation). This makes link
// generation independent of any Razorpay account state.
// ============================================================

export async function generatePaymentLink(
  invoiceId: string,
  options?: {
    acceptPartial?: boolean;
    expiresInDays?: number;
    notifyCustomer?: boolean;
    /** % of the invoice total to collect now: at least the booking advance (PAYMENT_TERMS) for the first payment, max 100%. */
    percent?: number;
  }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Raising a payment REQUEST is enough here — the money is recorded by the
    // gateway callback, not by this caller. recordPayment keeps payments:create.
    const mayAsk =
      hasPermission(session.user.role as string, "payments:create") ||
      hasPermission(session.user.role as string, "payments:link");
    if (!mayAsk) {
      return { success: false as const, error: "Forbidden" };
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        invoiceNumber: true,
        totalAmount: true,
        balanceDue: true,
        status: true,
        contact: {
          select: { firstName: true, lastName: true, email: true, phone: true },
        },
      },
    });

    if (!invoice) {
      return { success: false as const, error: "Invoice not found" };
    }
    // CRM venue scope: payment links only on the CRM's venues' invoices.
    if (!(await invoiceInScope(await venueScopeFor(session.user), invoice.id))) {
      return { success: false as const, error: "Invoice not found" };
    }

    if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
      return { success: false as const, error: `Cannot generate link for ${invoice.status} invoice` };
    }

    // A pay link only for an invoice that is owed: SENT, PARTIALLY_PAID or
    // OVERDUE (src/lib/finance/issued-invoices.ts). A DRAFT hasn't been sent, and
    // a REFUNDED invoice is closed even though its refund put balanceDue back, so
    // the balance check below would not stop either.
    if (!isCollectibleInvoice(invoice.status)) {
      return {
        success: false as const,
        error:
          invoice.status === "DRAFT"
            ? "This invoice is still a draft. Send it to the customer before creating a payment link."
            : invoice.status === "REFUNDED"
              ? "This invoice has been refunded and is closed, so a payment link can't be created for it."
              : "A payment link can only be created for a sent, part-paid or overdue invoice.",
      };
    }

    const balanceDue = Number(invoice.balanceDue);
    if (balanceDue <= 0) {
      return { success: false as const, error: "No balance due" };
    }

    // Rep-selected collection %, capped at 100% of the invoice total and then
    // at the outstanding balance. The FIRST payment must be at least the
    // booking advance (BOOKING_ADVANCE_PCT, from PAYMENT_TERMS): it was a
    // hard-coded 20% while blocking/confirming a slot needs 30%, so a customer
    // could pay a link in full and still not have their date. Later payments
    // (something already paid) may be any size.
    const total = Number(invoice.totalAmount);
    const minPct = minPaymentLinkPercent(total, balanceDue);
    const pct = Math.max(minPct, Math.min(100, Math.round(options?.percent ?? 100)));
    const collectAmount = Math.min(
      balanceDue,
      Math.max(1, Math.round((total * pct) / 100))
    );

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    // Public, no-login pay page tied to this invoice; carries the amount to
    // collect now (clamped server-side). No portal account needed.
    const shortUrl = `${baseUrl}/pay/${invoice.id}?amt=${collectAmount}`;

    logActivity({
      userId: session.user.id as string,
      action: "generated_payment_link",
      entityType: "Invoice",
      entityId: invoiceId,
      changes: { invoiceNumber: invoice.invoiceNumber, amount: collectAmount, percent: pct },
    });

    return {
      success: true as const,
      data: {
        shortUrl,
        amount: collectAmount,
        percent: pct,
        invoiceNumber: invoice.invoiceNumber,
        contactName: `${invoice.contact.firstName} ${invoice.contact.lastName ?? ""}`.trim(),
        contactEmail: invoice.contact.email,
        contactPhone: invoice.contact.phone,
        mode: "portal" as const,
      },
    };
  } catch (error) {
    console.error("[GENERATE_PAYMENT_LINK_ERROR]", error);
    return { success: false as const, error: "Failed to generate payment link" };
  }
}
