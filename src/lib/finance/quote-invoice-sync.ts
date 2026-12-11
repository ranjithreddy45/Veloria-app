// ============================================================
// Keep the invoice in step with its quotation.
//
// Owner's rule: Sales Head / Admin / Finance revise an approved/sent/converted
// quotation IN PLACE, and the invoice raised from it updates immediately — the
// SAME invoice, never a second one (one event, one live bill). This runs inside
// the revising transaction, so the quote, the invoice, its instalments, the
// booking total and the GL adjustment commit (or roll back) together.
//
//  - Figures come from the quotation's CURRENT frozen outputs through the one
//    shared mapping (quote-invoice-figures.ts) that also raises the invoice.
//  - A total below what's already been paid is BLOCKED (refund first).
//  - The difference is spread over the unpaid instalments (paise-exact); if
//    everything is paid, an increase becomes one new instalment.
//  - If the invoice's revenue entry is already in the GL, an adjustment entry
//    for the delta is posted (idempotent per invoice + revision). If not, the
//    gl-reconcile sweep / postInvoiceIssued posts the full current amount later.
// ============================================================

import type { InvoiceStatus, Prisma } from "@prisma/client";
import { allocatePaidAmountToInstallments } from "@/lib/payments/apply-capture";
import { postInvoiceRevisionAdjustment } from "@/lib/finance/receivables";
import {
  buildQuotationInvoiceFigures,
  invoiceStatusForAmounts,
  planInstallmentSpread,
  replaceQuotationNote,
  revisionInstallmentDueDate,
  rupees,
} from "@/lib/finance/quote-invoice-figures";

export type QuoteInvoiceSyncStatus = "SYNCED" | "NO_INVOICE" | "BLOCKED" | "FAILED";
export interface QuoteInvoiceSyncResult {
  status: QuoteInvoiceSyncStatus;
  /** Plain-English line for the revision history / toast. */
  note: string;
  invoiceId?: string;
  totalBefore?: number;
  totalAfter?: number;
}

/** Sentinel createBookingInvoiceFromQuotation parks on quotation.invoiceId while it raises the invoice. */
const PENDING_INVOICE = "__pending__";
/** Invoices that are dead for billing purposes — a revision never touches them. */
const DEAD_INVOICE_STATUSES: InvoiceStatus[] = ["CANCELLED", "REFUNDED"];

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Bring the invoice (and booking total) linked to a quotation in line with the
 * quotation's CURRENT frozen outputs. Runs inside the caller's transaction.
 *
 * Returns FAILED only when the quote itself can't be found (nothing touched).
 * BLOCKED means the linked invoice can't follow this edit (below the amount
 * already paid, or the revised quote can't be turned into invoice lines) — the
 * caller must roll the edit back. Anything else that would leave money
 * inconsistent throws, so the caller's transaction rolls back.
 */
export async function syncInvoiceFromQuotation(
  tx: Prisma.TransactionClient,
  args: { quotationId: string; revisionNo: number; actorId: string },
): Promise<QuoteInvoiceSyncResult> {
  const q = await tx.salesQuotation.findUnique({
    where: { id: args.quotationId },
    select: {
      id: true,
      quoteNumber: true,
      inputsJson: true,
      outputsJson: true,
      guestCount: true,
      discountPct: true,
      grandTotal: true,
      taxSlabId: true,
      invoiceId: true,
      bookingId: true,
    },
  });
  if (!q) return { status: "FAILED", note: "The quotation could not be found, so its invoice was not updated." };

  // The quote's grand total before this revision (for the booking mirror
  // check). The revise action may write this revision's row AFTER calling the
  // sync (the row records the sync result), so fall back to the previous
  // revision's "after" figure, which is the same number. On a first revision
  // with no row yet there is no record of the old quote total here; the invoice
  // path then uses the invoice's own total before the change.
  const revision = await tx.salesQuotationRevision.findFirst({
    where: { quotationId: q.id, revisionNo: args.revisionNo },
    orderBy: { createdAt: "desc" },
    select: { grandTotalBefore: true },
  });
  const previous = revision
    ? null
    : await tx.salesQuotationRevision.findFirst({
        where: { quotationId: q.id, revisionNo: { lt: args.revisionNo } },
        orderBy: [{ revisionNo: "desc" }, { createdAt: "desc" }],
        select: { grandTotalAfter: true },
      });
  const quoteTotalBefore = revision
    ? Number(revision.grandTotalBefore)
    : previous
      ? Number(previous.grandTotalAfter)
      : null;
  const quoteTotalAfter = Number(q.grandTotal) || 0;

  // ---- Find the invoice: the quote's own link, else the back-reference. ----
  // While createBookingInvoiceFromQuotation is raising the invoice the link
  // holds a "being raised" placeholder. The back-reference is still checked:
  // it is set just before the link is, and a crashed attempt can leave the
  // placeholder behind with a live invoice already carrying it.
  const pendingLink = q.invoiceId === PENDING_INVOICE;
  let invoiceId: string | null = null;
  if (q.invoiceId && !pendingLink) {
    const linked = await tx.invoice.findUnique({ where: { id: q.invoiceId }, select: { id: true, status: true } });
    if (linked && !DEAD_INVOICE_STATUSES.includes(linked.status)) invoiceId = linked.id;
  }
  if (!invoiceId) {
    const byRef = await tx.invoice.findFirst({
      where: { salesQuotationId: q.id, status: { notIn: DEAD_INVOICE_STATUSES } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    invoiceId = byRef?.id ?? null;
  }
  if (!invoiceId) {
    const bookingNote = await syncBookingTotal(tx, q.bookingId, quoteTotalBefore, quoteTotalAfter);
    return {
      status: "NO_INVOICE",
      note:
        (pendingLink
          ? "An invoice for this quotation is being raised right now; it will be brought in line with this revision as soon as it is ready."
          : "No invoice has been raised for this quotation yet.") + bookingNote,
    };
  }

  // Lock the invoice row so a payment being captured right now can't interleave
  // with the total / balance / instalment rewrite (captures update this row too
  // and will wait for this transaction).
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;

  const inv = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      dueDate: true,
      notes: true,
      totalAmount: true,
      paidAmount: true,
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true,
      bookingId: true,
      quoteRevisionNo: true,
      installments: { select: { id: true, amount: true, dueDate: true, order: true } },
      payments: { where: { status: "COMPLETED" }, select: { amount: true } },
    },
  });
  if (!inv || DEAD_INVOICE_STATUSES.includes(inv.status)) {
    return { status: "NO_INVOICE", note: "The invoice for this quotation has been cancelled, so there is nothing to update." };
  }
  const totalBefore = round2(Number(inv.totalAmount));

  // A stale (older) revision must not overwrite a newer one already synced.
  if (inv.quoteRevisionNo != null && args.revisionNo < inv.quoteRevisionNo) {
    return {
      status: "SYNCED",
      note: `Invoice ${inv.invoiceNumber} already reflects a later revision (${inv.quoteRevisionNo}); left unchanged.`,
      invoiceId: inv.id,
      totalBefore,
      totalAfter: totalBefore,
    };
  }

  // ---- New figures, through the same mapping that raised the invoice. ----
  const slab = q.taxSlabId
    ? await tx.venueTaxSlab.findUnique({
        where: { id: q.taxSlabId },
        select: { cgstRate: true, sgstRate: true, igstRate: true },
      })
    : null;
  // A live invoice that can't follow the quote would leave the event with two
  // different figures (the quote says one amount, the bill another), so these
  // refuse the edit (BLOCKED rolls the revision back) instead of FAILED, which
  // would let the quote change while the invoice stayed put.
  let figures: ReturnType<typeof buildQuotationInvoiceFigures>;
  try {
    figures = buildQuotationInvoiceFigures(q, slab);
  } catch {
    return {
      status: "BLOCKED",
      note: `The revised quotation's figures couldn't be read, so invoice ${inv.invoiceNumber} can't be updated to match. Nothing was changed; check the quote and try again.`,
      invoiceId: inv.id,
      totalBefore,
    };
  }
  const { calc } = figures;
  if (calc.lineItems.length === 0 || calc.lineItems.some((l) => !(l.unitPrice > 0))) {
    return {
      status: "BLOCKED",
      note: `The revised quotation has no billable lines, so invoice ${inv.invoiceNumber} can't be updated to match. Nothing was changed.`,
      invoiceId: inv.id,
      totalBefore,
    };
  }
  const totalAfter = round2(calc.totalAmount);

  // ---- Never bill below what's already been received. ----
  // paidAmount is the invoice's running net of payments, refunds and
  // cancellations (it is what balanceDue derives from). Also count completed
  // payment rows, and refuse against whichever is larger. Only a REDUCTION is
  // refused: an already over-paid invoice can still take an unchanged or
  // higher total.
  const paid = round2(Number(inv.paidAmount));
  const paymentsTotal = round2(inv.payments.reduce((s, p) => s + Number(p.amount), 0));
  const paidFloor = Math.max(paid, paymentsTotal);
  const afterP = Math.round(totalAfter * 100);
  if (afterP < Math.round(totalBefore * 100) && afterP < Math.round(paidFloor * 100)) {
    return {
      status: "BLOCKED",
      note: `${rupees(paidFloor)} has already been paid, so the total can't go below that. Refund first or keep the total at least ${rupees(paidFloor)}.`,
      invoiceId: inv.id,
      totalBefore,
      totalAfter,
    };
  }

  // ---- Instalments. ----
  const installments = inv.installments.map((i) => ({
    id: i.id,
    amount: Number(i.amount),
    dueDate: i.dueDate,
    order: i.order,
  }));
  const newInstDue = revisionInstallmentDueDate({
    invoiceDueDate: inv.dueDate,
    installmentDueDates: installments.map((i) => i.dueDate),
    now: new Date(),
  });
  const plan = planInstallmentSpread({
    installments,
    paidAmount: paid,
    newTotal: totalAfter,
    newInstallmentDueDate: newInstDue,
  });

  // ---- Invoice. ----
  const balanceDue = round2(Math.max(0, totalAfter - paid));
  const nextStatus = invoiceStatusForAmounts(inv.status, totalAfter, paid);
  // The invoice-level due date is the last instalment's; keep it at or after a
  // newly added instalment so the whole invoice isn't flagged overdue early.
  const dueDate = plan.create && plan.create.dueDate > inv.dueDate ? plan.create.dueDate : inv.dueDate;

  await tx.invoiceLineItem.deleteMany({ where: { invoiceId: inv.id } });
  await tx.invoice.update({
    where: { id: inv.id },
    data: {
      subtotal: calc.subtotal,
      discountPercent: calc.discountPercent || null,
      discountAmount: calc.discountAmount || null,
      cgstRate: calc.cgstRate,
      sgstRate: calc.sgstRate,
      igstRate: calc.igstRate,
      cgstAmount: calc.cgstAmount,
      sgstAmount: calc.sgstAmount,
      igstAmount: calc.igstAmount,
      totalAmount: calc.totalAmount,
      balanceDue,
      status: nextStatus,
      dueDate,
      notes: replaceQuotationNote(inv.notes, figures.note),
      salesQuotationId: q.id,
      quoteRevisionNo: args.revisionNo,
      lineItems: { create: calc.lineItems },
    },
  });

  for (const u of plan.updates) {
    await tx.installment.update({ where: { id: u.id }, data: { amount: u.amount } });
  }
  if (plan.deletes.length) {
    await tx.installment.deleteMany({ where: { id: { in: plan.deletes }, invoiceId: inv.id } });
  }
  if (plan.create) {
    await tx.installment.create({
      data: {
        invoiceId: inv.id,
        label: `Revision ${args.revisionNo} — additional amount`,
        amount: plan.create.amount,
        dueDate: plan.create.dueDate,
        status: "PENDING",
        order: plan.create.order,
      },
    });
  }
  // Re-derive which instalments are fully covered by the money received.
  if (installments.length > 0) {
    await allocatePaidAmountToInstallments(tx, inv.id, paid);
  }

  // ---- General Ledger (only if the revenue entry is already posted). ----
  const gl = await postInvoiceRevisionAdjustment(tx, {
    invoiceId: inv.id,
    invoiceNumber: inv.invoiceNumber,
    revisionNo: args.revisionNo,
    before: {
      totalAmount: Number(inv.totalAmount),
      cgstAmount: Number(inv.cgstAmount),
      sgstAmount: Number(inv.sgstAmount),
      igstAmount: Number(inv.igstAmount),
    },
    after: {
      totalAmount: calc.totalAmount,
      cgstAmount: calc.cgstAmount,
      sgstAmount: calc.sgstAmount,
      igstAmount: calc.igstAmount,
    },
    byId: args.actorId,
  });

  // ---- Booking total mirrors the quote it was blocked from. ----
  const bookingNote = await syncBookingTotal(
    tx,
    q.bookingId ?? inv.bookingId,
    quoteTotalBefore ?? totalBefore,
    quoteTotalAfter || totalAfter,
  );

  // ---- Plain-English note. ----
  let note: string;
  if (Math.round(totalAfter * 100) === Math.round(totalBefore * 100)) {
    note = `Invoice ${inv.invoiceNumber} updated to match the quotation; the total stays ${rupees(totalAfter)}.`;
  } else {
    note = `Invoice ${inv.invoiceNumber} updated: ${rupees(totalBefore)} → ${rupees(totalAfter)}`;
    const diff = Math.abs(plan.delta);
    if (plan.create) {
      note += `; ${rupees(plan.create.amount)} added as a new instalment (the earlier ones are already paid)`;
    } else if (plan.spreadOver > 0) {
      const verb = plan.delta > 0 ? "spread over" : "taken off";
      note += `; ${rupees(diff)} ${verb} ${plan.spreadOver} unpaid instalment${plan.spreadOver === 1 ? "" : "s"}`;
    }
    note += ".";
    if (gl.posted) note += ` Accounts adjusted (${gl.entryNo}).`;
  }
  note += bookingNote;

  return { status: "SYNCED", note, invoiceId: inv.id, totalBefore, totalAfter };
}

/**
 * Booking.totalAmount is set from the quote's grand total when the slot is
 * blocked. Follow the revision only while it still mirrors the quote (within
 * ₹1 of the old figure) — a booking total someone changed by hand is left alone.
 */
async function syncBookingTotal(
  tx: Prisma.TransactionClient,
  bookingId: string | null | undefined,
  totalBefore: number | null,
  totalAfter: number,
): Promise<string> {
  if (!bookingId || !(totalAfter > 0)) return "";
  const b = await tx.booking.findUnique({
    where: { id: bookingId },
    select: { totalAmount: true, bookingNumber: true },
  });
  if (!b) return "";
  const current = Number(b.totalAmount);
  if (Math.abs(current - totalAfter) < 0.005) return "";
  // No record of the quote's old total → can't tell a mirrored total from one
  // set by hand, so leave it and say so rather than silently keep the old one.
  if (totalBefore == null) {
    return ` Booking ${b.bookingNumber} still shows ${rupees(current)}; update it if it should follow the quote.`;
  }
  if (Math.abs(current - totalBefore) > 1) return "";
  await tx.booking.update({ where: { id: bookingId }, data: { totalAmount: round2(totalAfter) } });
  return ` Booking ${b.bookingNumber} total updated to ${rupees(totalAfter)}.`;
}
