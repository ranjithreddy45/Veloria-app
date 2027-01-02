"use server";

// ============================================================
// Invoice + Payment cancellation — maker-checker (Vendor module spec §6a)
// ------------------------------------------------------------
// A "maker" (invoices:update / payments:update) REQUESTS a cancellation; a
// "manager" (invoices:cancel / payments:cancel — ADMIN / SUPER_ADMIN / FINANCE)
// APPROVES or REJECTS it. A requester who is themselves a manager auto-approves
// in one step. Approval REVERSES the source document's General-Ledger entry
// (reuse reverseJournalEntry via reverseReceivableEntry) so the double-entry
// ledger stays balanced, and — for payments — exactly reverses the invoice
// paidAmount / balanceDue / status / installment state that recording the
// payment set. All money math is done in integer paise to avoid float drift.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { hasPermission, ROLE_PERMISSIONS, type Permission } from "@/lib/permissions";
import type { UserRole } from "@prisma/client";
import { serialize, formatINR } from "@/lib/utils";
import { istDayHasPassed } from "@/lib/india-time";
import { logActivity } from "@/lib/activity-logger";
import { notifyAwait } from "@/lib/notify";
import { reverseReceivableEntry, reversePaymentEntry, reverseInvoiceRevisionAdjustments } from "@/lib/finance/receivables";
import { allocatePaidAmountToInstallments } from "@/lib/payments/apply-capture";
import Razorpay from "razorpay";
// CRM venue scope: a no-op for every role except CUSTOMER_RELATIONSHIP_MANAGER.
import { invoiceInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { razorpayConfigured, razorpayKeyId, razorpayKeySecret } from "@/lib/payments/razorpay-creds";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { unmatchReceiptWithinTx } from "@/lib/finance-ops/server/close";

// ---- Money helpers (paise-exact; never persist a micro-balance) ----
function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}
function toRupees(paise: number): number {
  return paise / 100;
}

// CRM venue scope (none of these permissions is a CRM permission today; kept
// fail-closed should one ever be granted). Always false, with no query, for
// unscoped roles. Callers answer "not found".
async function invoiceOutOfScope(user: { id?: string | null; role?: string | null }, invoiceId: string): Promise<boolean> {
  return !(await invoiceInScope(await venueScopeFor(user), invoiceId));
}
async function paymentOutOfScope(user: { id?: string | null; role?: string | null }, paymentId: string): Promise<boolean> {
  const scope = await venueScopeFor(user);
  if (!scope.scoped) return false;
  const p = await prisma.payment.findUnique({ where: { id: paymentId }, select: { invoiceId: true } });
  return !p || !(await invoiceInScope(scope, p.invoiceId));
}

// ---- Manager helpers ----
function isInvoiceManager(role: string): boolean {
  return hasPermission(role, "invoices:cancel");
}
function isPaymentManager(role: string): boolean {
  return hasPermission(role, "payments:cancel");
}

/** Roles that hold a given permission (used to fan-out approval notifications). */
function rolesWith(perm: Permission): UserRole[] {
  return Object.entries(ROLE_PERMISSIONS)
    .filter(([, perms]) => perms.includes(perm))
    .map(([role]) => role as UserRole);
}

/** Notify every active manager (holder of `perm`) that an approval is waiting. */
async function notifyManagers(
  perm: Permission,
  msg: { title: string; message: string; actionUrl: string; excludeUserId?: string },
): Promise<void> {
  const roles = rolesWith(perm);
  if (roles.length === 0) return;
  const managers = await prisma.user.findMany({
    where: {
      role: { in: roles },
      isActive: true,
      ...(msg.excludeUserId ? { id: { not: msg.excludeUserId } } : {}),
    },
    select: { id: true },
  });
  await Promise.all(
    managers.map((m) =>
      notifyAwait({
        userId: m.id,
        type: "SYSTEM",
        title: msg.title,
        message: msg.message,
        actionUrl: msg.actionUrl,
      }),
    ),
  );
}

// ============================================================
// INVOICES
// ============================================================

export async function requestInvoiceCancellation(invoiceId: string, reason: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "invoices:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const trimmed = (reason ?? "").trim();
    if (!trimmed) return { success: false as const, error: "A cancellation reason is required" };

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { id: true, status: true, paidAmount: true, cancelPending: true, invoiceNumber: true, createdById: true },
    });
    if (!invoice) return { success: false as const, error: "Invoice not found" };
    if (await invoiceOutOfScope(session.user, invoiceId)) return { success: false as const, error: "Invoice not found" };
    if (invoice.status === "CANCELLED") {
      return { success: false as const, error: "Invoice is already cancelled" };
    }
    if (invoice.cancelPending) {
      return { success: false as const, error: "A cancellation request is already pending for this invoice" };
    }
    // Enforce the collected-money block UP FRONT — before flagging cancelPending
    // or (for a manager) auto-approving. Otherwise a manager's request would set
    // cancelPending=true and then the approve step would reject on paidAmount>0,
    // stranding the invoice in a stuck pending state.
    if (toPaise(Number(invoice.paidAmount)) > 0) {
      return {
        success: false as const,
        error: `This invoice has ${formatINR(Number(invoice.paidAmount))} collected — cancel or refund its payments before requesting cancellation.`,
      };
    }

    await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        cancelPending: true,
        cancelReason: trimmed,
        cancelRequestedById: session.user.id,
        cancelRequestedAt: new Date(),
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "requested_cancellation",
      entityType: "Invoice",
      entityId: invoiceId,
    });

    // A manager who requests is the checker too → auto-approve in one step.
    if (isInvoiceManager(session.user.role as string)) {
      return approveInvoiceCancellation(invoiceId);
    }

    await notifyManagers("invoices:cancel", {
      title: "Invoice cancellation requested",
      message: `${invoice.invoiceNumber} — cancellation requested: ${trimmed}`,
      actionUrl: `/invoices/${invoiceId}`,
      excludeUserId: session.user.id,
    });

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${invoiceId}`);
    return { success: true as const, data: { pending: true } };
  } catch (error) {
    console.error("[REQUEST_INVOICE_CANCELLATION_ERROR]", error);
    return { success: false as const, error: "Failed to request cancellation" };
  }
}

export async function approveInvoiceCancellation(invoiceId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "invoices:cancel")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        status: true,
        paidAmount: true,
        invoiceNumber: true,
        cancelRequestedById: true,
        cancelReason: true,
      },
    });
    if (!invoice) return { success: false as const, error: "Invoice not found" };
    if (await invoiceOutOfScope(session.user, invoiceId)) return { success: false as const, error: "Invoice not found" };
    if (invoice.status === "CANCELLED") {
      return { success: false as const, error: "Invoice is already cancelled" };
    }

    // HARD BLOCK: an invoice with money against it must have its payments
    // cancelled/refunded first — never silently un-collect real cash.
    if (toPaise(Number(invoice.paidAmount)) > 0) {
      return {
        success: false as const,
        error: `This invoice has ${formatINR(Number(invoice.paidAmount))} collected — cancel or refund its payments before cancelling the invoice.`,
      };
    }

    // Winner-gated flip FIRST: mark cancelled + void open installments in a
    // status-guarded transaction so that under concurrency only ONE approver
    // proceeds to touch the ledger. (Reversing before the flip would let two
    // concurrent approvers each reverse the GL entry — a double reversal.)
    const updated = await prisma.$transaction(async (tx) => {
      const flip = await tx.invoice.updateMany({
        where: { id: invoiceId, status: { not: "CANCELLED" } },
        data: {
          status: "CANCELLED",
          balanceDue: 0,
          cancelPending: false,
          cancelledById: session.user!.id,
          cancelledAt: new Date(),
        },
      });
      if (flip.count !== 1) return false;
      // Void every installment that hasn't been collected.
      await tx.installment.updateMany({
        where: { invoiceId, status: { not: "COMPLETED" } },
        data: { status: "CANCELLED" },
      });
      // A cancelled advance proforma must not stay attached to its quotation or
      // the customer's /q link, or the quote can't be re-invoiced, blocked or paid.
      await tx.salesQuotation.updateMany({ where: { invoiceId }, data: { invoiceId: null } });
      await tx.quoteShareLink.updateMany({
        where: { payInvoiceId: invoiceId },
        data: { payInvoiceId: null, paymentLinkUrl: null },
      });
      return true;
    });
    if (!updated) return { success: false as const, error: "Invoice was just cancelled by someone else" };

    // Only the winner reverses the revenue-recognition GL entry. reverseReceivableEntry
    // is idempotent and no-ops when nothing was posted; a genuine DB failure here
    // leaves the invoice cancelled operationally while the GL entry can be safely
    // re-reversed by finance/reconcile — log it loudly rather than blocking.
    const rev = await reverseReceivableEntry(
      invoiceId,
      `Invoice ${invoice.invoiceNumber} cancelled`,
      session.user.id,
    );
    if (!rev.ok) {
      console.error("[APPROVE_INVOICE_CANCELLATION_GL]", invoiceId, rev.error);
    }
    // Quote edits after issue posted delta entries; unwind those too, or the
    // cancelled invoice would leave the revision differences in AR/revenue/GST.
    const revAdj = await reverseInvoiceRevisionAdjustments(invoiceId, `Invoice ${invoice.invoiceNumber} cancelled`, session.user.id);
    if (!revAdj.ok) {
      console.error("[APPROVE_INVOICE_CANCELLATION_GL_REVISIONS]", invoiceId, revAdj.error);
    }

    await logActivity({
      userId: session.user.id as string,
      action: "cancelled",
      entityType: "Invoice",
      entityId: invoiceId,
    });

    // Tell the requester (if someone else) their request was approved.
    if (invoice.cancelRequestedById && invoice.cancelRequestedById !== session.user.id) {
      await notifyAwait({
        userId: invoice.cancelRequestedById,
        type: "SYSTEM",
        title: "Invoice cancellation approved",
        message: `${invoice.invoiceNumber} has been cancelled.`,
        actionUrl: `/invoices/${invoiceId}`,
      });
    }

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
    revalidatePath("/finance");
    return { success: true as const, data: { id: invoiceId, cancelled: true } };
  } catch (error) {
    console.error("[APPROVE_INVOICE_CANCELLATION_ERROR]", error);
    return { success: false as const, error: "Failed to cancel invoice" };
  }
}

export async function rejectInvoiceCancellation(invoiceId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "invoices:cancel")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { id: true, cancelPending: true, cancelRequestedById: true, invoiceNumber: true },
    });
    if (!invoice) return { success: false as const, error: "Invoice not found" };
    if (await invoiceOutOfScope(session.user, invoiceId)) return { success: false as const, error: "Invoice not found" };
    if (!invoice.cancelPending) {
      return { success: false as const, error: "There is no pending cancellation to reject" };
    }

    await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        cancelPending: false,
        cancelReason: null,
        cancelRequestedById: null,
        cancelRequestedAt: null,
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "rejected_cancellation",
      entityType: "Invoice",
      entityId: invoiceId,
    });

    if (invoice.cancelRequestedById && invoice.cancelRequestedById !== session.user.id) {
      await notifyAwait({
        userId: invoice.cancelRequestedById,
        type: "SYSTEM",
        title: "Invoice cancellation rejected",
        message: `The request to cancel ${invoice.invoiceNumber} was rejected.`,
        actionUrl: `/invoices/${invoiceId}`,
      });
    }

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${invoiceId}`);
    return { success: true as const, data: { id: invoiceId, rejected: true } };
  } catch (error) {
    console.error("[REJECT_INVOICE_CANCELLATION_ERROR]", error);
    return { success: false as const, error: "Failed to reject cancellation" };
  }
}

// ============================================================
// PAYMENTS
// ============================================================

export async function requestPaymentCancellation(paymentId: string, reason: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const trimmed = (reason ?? "").trim();
    if (!trimmed) return { success: false as const, error: "A cancellation reason is required" };

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, status: true, cancelPending: true, invoiceId: true, receiptNumber: true },
    });
    if (!payment) return { success: false as const, error: "Payment not found" };
    if (await paymentOutOfScope(session.user, paymentId)) return { success: false as const, error: "Payment not found" };
    if (payment.status === "CANCELLED") {
      return { success: false as const, error: "Payment is already cancelled" };
    }
    // Only a completed (collected) payment needs a maker-checker cancel; a
    // PENDING/FAILED proof can be handled by the existing verify flow.
    if (payment.status !== "COMPLETED") {
      return { success: false as const, error: "Only a completed payment can be cancelled" };
    }
    if (payment.cancelPending) {
      return { success: false as const, error: "A cancellation request is already pending for this payment" };
    }

    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        cancelPending: true,
        cancelReason: trimmed,
        cancelRequestedById: session.user.id,
        cancelRequestedAt: new Date(),
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "requested_cancellation",
      entityType: "Payment",
      entityId: paymentId,
    });

    if (isPaymentManager(session.user.role as string)) {
      return approvePaymentCancellation(paymentId);
    }

    await notifyManagers("payments:cancel", {
      title: "Payment cancellation requested",
      message: `Receipt ${payment.receiptNumber ?? paymentId.slice(0, 8)} — cancellation requested: ${trimmed}`,
      actionUrl: `/invoices/${payment.invoiceId}`,
      excludeUserId: session.user.id,
    });

    revalidatePath("/payments");
    revalidatePath(`/invoices/${payment.invoiceId}`);
    return { success: true as const, data: { pending: true } };
  } catch (error) {
    console.error("[REQUEST_PAYMENT_CANCELLATION_ERROR]", error);
    return { success: false as const, error: "Failed to request cancellation" };
  }
}

export async function approvePaymentCancellation(paymentId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:cancel")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        status: true,
        amount: true,
        invoiceId: true,
        receiptNumber: true,
        cancelRequestedById: true,
      },
    });
    if (!payment) return { success: false as const, error: "Payment not found" };
    if (await paymentOutOfScope(session.user, paymentId)) return { success: false as const, error: "Payment not found" };
    if (payment.status === "CANCELLED") {
      return { success: false as const, error: "Payment is already cancelled" };
    }
    if (payment.status !== "COMPLETED") {
      return { success: false as const, error: "Only a completed payment can be cancelled" };
    }

    // finance-ops (switch on only): a cancelled receipt gives its bank match back.
    const financeOps = await isHrOpsFlagOn("finance_ops");
    // Winner-gated flip FIRST: flip the payment CANCELLED (status-guarded so a
    // concurrent approve can't double-decrement AND so only ONE approver goes on
    // to reverse the ledger), remove its amount from the invoice, and recompute
    // balance/status/installments EXACTLY reversing recordPayment.
    const result = await prisma.$transaction(async (tx) => {
      const flip = await tx.payment.updateMany({
        where: { id: paymentId, status: "COMPLETED" },
        data: {
          status: "CANCELLED",
          cancelPending: false,
          cancelledById: session.user!.id,
          cancelledAt: new Date(),
        },
      });
      if (flip.count !== 1) return { done: false as const };
      if (financeOps) await unmatchReceiptWithinTx(tx, paymentId);

      const debited = await tx.invoice.update({
        where: { id: payment.invoiceId },
        data: { paidAmount: { decrement: Number(payment.amount) } },
        select: { totalAmount: true, paidAmount: true, dueDate: true },
      });

      // Never let paidAmount drift below zero from rounding.
      const paidPaise = Math.max(0, toPaise(Number(debited.paidAmount)));
      const totalPaise = toPaise(Number(debited.totalAmount));
      const balPaise = Math.max(0, totalPaise - paidPaise);
      const pastDue = !!debited.dueDate && istDayHasPassed(debited.dueDate);
      // Removing a payment can only ever move the invoice AWAY from PAID:
      //  - no money left  → SENT (or OVERDUE if past its due date)
      //  - money remains  → PARTIALLY_PAID (or OVERDUE if past due)
      const status =
        paidPaise <= 0 ? (pastDue ? "OVERDUE" : "SENT") : pastDue ? "OVERDUE" : "PARTIALLY_PAID";

      await tx.invoice.update({
        where: { id: payment.invoiceId },
        data: { paidAmount: toRupees(paidPaise), balanceDue: toRupees(balPaise), status },
      });

      // Re-derive installment state from the reduced paidAmount: this reopens
      // (COMPLETED→PENDING) any installment the remaining cash no longer covers.
      await allocatePaidAmountToInstallments(tx, payment.invoiceId, toRupees(paidPaise));

      return { done: true as const, newPaid: toRupees(paidPaise), newBalance: toRupees(balPaise) };
    });

    if (!result.done) {
      return { success: false as const, error: "Payment was just cancelled by someone else" };
    }

    // Only the winner reverses the cash-receipt GL entry. reversePaymentEntry
    // debits the account that currently holds the cash (AR if the invoice's
    // revenue is recognised, else Customer Advances) so an advance that was
    // reclassified at invoice-issue is reversed correctly; it is idempotent and
    // no-ops when nothing was posted. A genuine DB failure leaves the payment
    // cancelled operationally while the GL entry can be re-reversed by reconcile.
    const rev = await reversePaymentEntry(
      paymentId,
      `Payment ${payment.receiptNumber ?? paymentId} cancelled`,
      session.user.id,
    );
    if (!rev.ok) {
      console.error("[APPROVE_PAYMENT_CANCELLATION_GL]", paymentId, rev.error);
    }

    await logActivity({
      userId: session.user.id as string,
      action: "cancelled",
      entityType: "Payment",
      entityId: paymentId,
    });

    if (payment.cancelRequestedById && payment.cancelRequestedById !== session.user.id) {
      await notifyAwait({
        userId: payment.cancelRequestedById,
        type: "SYSTEM",
        title: "Payment cancellation approved",
        message: `Payment of ${formatINR(Number(payment.amount))} (${payment.receiptNumber ?? paymentId.slice(0, 8)}) has been cancelled.`,
        actionUrl: `/invoices/${payment.invoiceId}`,
      });
    }

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${payment.invoiceId}`);
    revalidatePath("/payments");
    revalidatePath("/finance");
    return { success: true as const, data: serialize({ id: paymentId, ...result }) };
  } catch (error) {
    console.error("[APPROVE_PAYMENT_CANCELLATION_ERROR]", error);
    return { success: false as const, error: "Failed to cancel payment" };
  }
}

export async function rejectPaymentCancellation(paymentId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:cancel")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, cancelPending: true, cancelRequestedById: true, invoiceId: true, receiptNumber: true },
    });
    if (!payment) return { success: false as const, error: "Payment not found" };
    if (await paymentOutOfScope(session.user, paymentId)) return { success: false as const, error: "Payment not found" };
    if (!payment.cancelPending) {
      return { success: false as const, error: "There is no pending cancellation to reject" };
    }

    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        cancelPending: false,
        cancelReason: null,
        cancelRequestedById: null,
        cancelRequestedAt: null,
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "rejected_cancellation",
      entityType: "Payment",
      entityId: paymentId,
    });

    if (payment.cancelRequestedById && payment.cancelRequestedById !== session.user.id) {
      await notifyAwait({
        userId: payment.cancelRequestedById,
        type: "SYSTEM",
        title: "Payment cancellation rejected",
        message: `The request to cancel receipt ${payment.receiptNumber ?? paymentId.slice(0, 8)} was rejected.`,
        actionUrl: `/invoices/${payment.invoiceId}`,
      });
    }

    revalidatePath("/payments");
    revalidatePath(`/invoices/${payment.invoiceId}`);
    return { success: true as const, data: { id: paymentId, rejected: true } };
  } catch (error) {
    console.error("[REJECT_PAYMENT_CANCELLATION_ERROR]", error);
    return { success: false as const, error: "Failed to reject cancellation" };
  }
}

// ============================================================
// Refund a COMPLETED payment (money returned to the customer).
// ------------------------------------------------------------
// Distinct from cancellation: a refund actually returns money. For a RAZORPAY
// payment the GATEWAY refund is issued FIRST (so the books never say "refunded"
// while the gateway didn't); if it fails we abort with nothing changed. Then,
// mirroring approvePaymentCancellation, we winner-gate the flip to REFUNDED,
// restore the invoice balance/installments, and reverse the cash-receipt GL
// entry. Gated on payments:cancel (the strong money-reversal permission).
// ============================================================
export async function refundPayment(paymentId: string, reason: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "payments:cancel")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    if (!reason?.trim()) return { success: false as const, error: "A refund reason is required." };

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, status: true, amount: true, invoiceId: true, receiptNumber: true, method: true, transactionId: true, refundId: true },
    });
    if (!payment) return { success: false as const, error: "Payment not found" };
    if (await paymentOutOfScope(session.user, paymentId)) return { success: false as const, error: "Payment not found" };
    if (payment.status === "REFUNDED") return { success: false as const, error: "Payment is already refunded" };
    if (payment.status !== "COMPLETED") return { success: false as const, error: "Only a completed payment can be refunded" };

    // Gateway refund FIRST for Razorpay — abort (no book change) if it can't be issued.
    // Idempotency & durability (so real money out can never diverge from the books):
    //  1. Reuse a refund already recorded on this payment (a prior attempt whose books
    //     step failed) — never call the gateway twice.
    //  2. Else ask the gateway whether this payment was ALREADY refunded and reuse it —
    //     closes the double-refund window even if our DB never recorded the id.
    //  3. Only if neither, issue a fresh refund — then PERSIST the id immediately,
    //     before the books transaction, so a later failure leaves a reconcilable ref.
    let refundId: string | null = payment.refundId ?? null;
    if (payment.method === "RAZORPAY" && !refundId) {
      if (!razorpayConfigured()) {
        return { success: false as const, error: "Razorpay is not configured — cannot issue a gateway refund." };
      }
      if (!payment.transactionId) {
        return { success: false as const, error: "This Razorpay payment has no gateway payment id on file — refund it in the Razorpay dashboard, then cancel the payment instead." };
      }
      const razorpay = new Razorpay({ key_id: razorpayKeyId()!, key_secret: razorpayKeySecret()! });
      // Reuse an existing gateway refund if one is already on this payment.
      try {
        const existing = await razorpay.payments.fetchMultipleRefund(payment.transactionId);
        const first = (existing as { items?: { id?: string }[] })?.items?.[0];
        if (first?.id) refundId = first.id;
      } catch (e) {
        // Non-fatal: if the lookup fails we fall through to issuing a new refund.
        console.error("[REFUND_GATEWAY_LOOKUP_ERROR]", paymentId, e);
      }
      if (!refundId) {
        try {
          const refund = await razorpay.payments.refund(payment.transactionId, { amount: toPaise(Number(payment.amount)) });
          refundId = (refund as { id?: string }).id ?? null;
        } catch (e) {
          console.error("[REFUND_GATEWAY_ERROR]", paymentId, e);
          return { success: false as const, error: "The gateway refund failed — nothing was changed. Check Razorpay and retry." };
        }
      }
      // Durably record the gateway refund id BEFORE the books transaction, so a
      // failure below never loses the reference (retry-safe + reconcilable).
      if (refundId) {
        await prisma.payment.update({ where: { id: paymentId }, data: { refundId } }).catch((e) =>
          console.error("[REFUND_PERSIST_ID_ERROR]", paymentId, e),
        );
      }
    }

    // finance-ops (switch on only): a refunded receipt gives its bank match back.
    const financeOps = await isHrOpsFlagOn("finance_ops");
    const result = await prisma.$transaction(async (tx) => {
      const flip = await tx.payment.updateMany({
        where: { id: paymentId, status: "COMPLETED" },
        data: {
          status: "REFUNDED",
          refundedAt: new Date(),
          refundReason: reason.trim(),
          refundedById: session.user!.id,
          refundId,
        },
      });
      if (flip.count !== 1) return { done: false as const };
      if (financeOps) await unmatchReceiptWithinTx(tx, paymentId);

      const debited = await tx.invoice.update({
        where: { id: payment.invoiceId },
        data: { paidAmount: { decrement: Number(payment.amount) } },
        select: { totalAmount: true, paidAmount: true, dueDate: true },
      });
      const paidPaise = Math.max(0, toPaise(Number(debited.paidAmount)));
      const totalPaise = toPaise(Number(debited.totalAmount));
      const balPaise = Math.max(0, totalPaise - paidPaise);
      const pastDue = !!debited.dueDate && istDayHasPassed(debited.dueDate);
      // Was the invoice FULLY settled before this refund? (prior paid = current + refunded)
      const wasFullyPaid = toPaise(Number(debited.paidAmount) + Number(payment.amount)) >= totalPaise - 1;
      // A refund moves the invoice off PAID:
      //  - money still remains        → PARTIALLY_PAID (or OVERDUE past due)
      //  - no cash left, was fully paid→ REFUNDED (a full refund closes it)
      //  - no cash left, was PARTIAL  → the balance is owed AGAIN → SENT/OVERDUE, so the
      //    still-collectible receivable is NOT hidden from AR (mirrors the cancel path).
      const status =
        paidPaise > 0
          ? pastDue ? "OVERDUE" : "PARTIALLY_PAID"
          : wasFullyPaid ? "REFUNDED" : pastDue ? "OVERDUE" : "SENT";
      await tx.invoice.update({
        where: { id: payment.invoiceId },
        data: { paidAmount: toRupees(paidPaise), balanceDue: toRupees(balPaise), status },
      });
      await allocatePaidAmountToInstallments(tx, payment.invoiceId, toRupees(paidPaise));
      return { done: true as const };
    });
    if (!result.done) return { success: false as const, error: "Payment was just modified by someone else" };

    const rev = await reversePaymentEntry(paymentId, `Payment ${payment.receiptNumber ?? paymentId} refunded`, session.user.id);
    if (!rev.ok) console.error("[REFUND_PAYMENT_GL]", paymentId, rev.error);

    await logActivity({ userId: session.user.id as string, action: "refunded", entityType: "Payment", entityId: paymentId });
    revalidatePath("/invoices");
    revalidatePath(`/invoices/${payment.invoiceId}`);
    revalidatePath("/payments");
    return { success: true as const, data: { refundId } };
  } catch (e) {
    console.error("[REFUND_PAYMENT_ERROR]", e);
    return { success: false as const, error: "Failed to refund the payment" };
  }
}
