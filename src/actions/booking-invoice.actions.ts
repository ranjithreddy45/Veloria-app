"use server";

import { otherInvoicedQuoteOnLead } from "@/lib/sales/quote-duplicates.server";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { hasPermission } from "@/lib/permissions";
import { quotationInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { resolveQuotationContact } from "@/lib/sales/resolve-quotation-contact";
import { createInvoice, createInstallmentPlan } from "@/actions/invoice.actions";
import {
  buildPaymentSchedule,
  PAYMENT_TERMS,
  PAYMENT_TERMS_SENTENCE,
  installmentDueDate,
} from "@/lib/sales/quotation-calc";
import { buildQuotationInvoiceFigures } from "@/lib/finance/quote-invoice-figures";
import { syncInvoiceFromQuotation } from "@/lib/finance/quote-invoice-sync";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; role?: string };
}

/**
 * Turn a slot-blocked, approved quotation into a real booking-advance invoice.
 * Tax is the planner's 5% (CGST 2.5% + SGST 2.5%) so the invoice matches the
 * customer-facing quotation. Line items are broken out on a PER-PLATE basis
 * (food = rate/plate × guests); fixed services stay as single units. An
 * installment plan mirrors the canonical PAYMENT_TERMS (30 / 50 / 20), with due
 * dates anchored on the event date.
 */
export async function createBookingInvoiceFromQuotation(
  quotationId: string
): Promise<Result<{ invoiceId: string }>> {
  const user = await requireUser();
  if (!user || !hasPermission(user.role ?? "", "invoices:create"))
    return { success: false, error: "You don't have permission to create invoices." };

  const q = await prisma.salesQuotation.findUnique({ where: { id: quotationId } });
  if (!q) return { success: false, error: "Quotation not found." };
  // CRM venue scope.
  if (!(await quotationInScope(await venueScopeFor(user), q.id))) return { success: false, error: "Quotation not found." };
  if (q.status !== "APPROVED" && q.status !== "SENT")
    return { success: false, error: "Approve the quotation before invoicing." };
  if (q.supersededById)
    return { success: false, error: "A newer version of this quote exists. Raise the invoice from the latest version." };
  // One event, one proforma: a second quotation on the same lead (raised
  // instead of editing the first) must not bill the customer again
  // (lib/sales/quote-duplicates.ts). A separate event is fine.
  const twin = await otherInvoicedQuoteOnLead({ id: q.id, leadId: q.leadId });
  if (twin)
    return {
      success: false,
      error: `This lead's quotation ${twin.quoteNumber} already has an invoice. Change that quotation (Edit quote / Request revision) instead of invoicing a second one.`,
    };
  // The proforma invoice is raised FIRST (to collect the advance) — the slot is
  // only blocked AFTER the advance is paid. So the booking may not exist yet;
  // the invoice attaches to it later, when the slot is blocked (see
  // blockSlotFromQuotation, which links + auto-confirms once the advance clears).
  //
  // Missing contact: a quotation built without picking a lead (client typed in
  // by hand) has no contactId, and this step used to dead-end with "Link a
  // customer/contact to the quotation first" — with no UI to actually do that.
  // Resolve it automatically instead: lead's contact → normalized phone/email
  // match → create a contact from the quote's client details. Only give up when
  // the quote holds no client identity at all.
  let contactId = q.contactId;
  if (!contactId) {
    contactId = await resolveQuotationContact(q);
    if (!contactId)
      return {
        success: false,
        error:
          "This quotation has no client phone or email to create the customer from. Edit the quotation and add the client's phone number first.",
      };
    await prisma.salesQuotation
      .update({ where: { id: quotationId }, data: { contactId } })
      .catch(() => {}); // persistence is a convenience; the invoice uses contactId directly
  }
  const PENDING = "__pending__";
  // A real invoice already exists (the sentinel doesn't count — see below).
  // A CANCELLED (or deleted) one doesn't count either: cancelling the advance
  // proforma used to strand the quote — this refused a new one, the slot card
  // pointed at the dead invoice and the customer's link couldn't take payment.
  // Unlink it here and raise a fresh proforma.
  if (q.invoiceId && q.invoiceId !== PENDING) {
    const existing = await prisma.invoice.findUnique({
      where: { id: q.invoiceId },
      select: { status: true },
    });
    if (existing && existing.status !== "CANCELLED")
      return { success: false, error: "An invoice already exists for this quotation." };
    const deadId = q.invoiceId;
    await prisma.salesQuotation.updateMany({ where: { id: quotationId, invoiceId: deadId }, data: { invoiceId: null } });
    await prisma.quoteShareLink
      .updateMany({ where: { payInvoiceId: deadId }, data: { payInvoiceId: null, paymentLinkUrl: null } })
      .catch(() => {});
  }

  // Atomically CLAIM the quotation so two concurrent clicks can't both create
  // an invoice. Only the writer that flips invoiceId→sentinel proceeds. We also
  // reclaim a STALE sentinel (>5 min old) so a crashed prior attempt can't lock
  // the quotation out of invoicing forever.
  const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
  const claim = await prisma.salesQuotation.updateMany({
    where: {
      id: quotationId,
      OR: [{ invoiceId: null }, { invoiceId: PENDING, updatedAt: { lt: staleBefore } }],
    },
    data: { invoiceId: PENDING },
  });
  if (claim.count === 0)
    return { success: false, error: "An invoice is already being created for this quotation." };

  const release = () =>
    prisma.salesQuotation
      .updateMany({ where: { id: quotationId, invoiceId: PENDING }, data: { invoiceId: null } })
      .catch(() => {});

  try {
    // GST for the invoice: the property's slab when the quote has one (it
    // carries the exact CGST/SGST/IGST split), else half the quote's own rate
    // each way. The line/GST mapping itself lives in quote-invoice-figures.ts,
    // shared with syncInvoiceFromQuotation so a revised quote re-bills exactly
    // the way this first invoice was raised.
    const slab = q.taxSlabId
      ? await prisma.venueTaxSlab.findUnique({
          where: { id: q.taxSlabId },
          select: { cgstRate: true, sgstRate: true, igstRate: true },
        })
      : null;
    const figures = buildQuotationInvoiceFigures(q, slab);
    const { lineItems, gst } = figures;
    if (lineItems.length === 0) {
      await release();
      return { success: false, error: "Quotation has no line items to invoice." };
    }

    const dueNow = new Date();
    dueNow.setDate(dueNow.getDate() + 1);

    const inv = await createInvoice({
      contactId, // resolved above (q.contactId, lead's contact, matched, or created)
      // May be null in the proforma-first flow (slot blocked later); the invoice
      // is linked to the booking when the slot is blocked after the advance.
      bookingId: q.bookingId ?? undefined,
      dueDate: dueNow,
      lineItems,
      discountPercent: figures.discountPercent,
      // From the quotation's own rate — see the split derived above.
      cgstRate: gst.cgstRate,
      sgstRate: gst.sgstRate,
      igstRate: gst.igstRate,
      notes: figures.note,
      terms: PAYMENT_TERMS_SENTENCE,
      // CRM venue scope: lets a CRM raise this booking-less advance on its own
      // venue's quote (ignored for every other role).
    }, { salesQuotationId: quotationId });

    if (!inv.success || !inv.data) {
      await release();
      return { success: false, error: inv.error || "Could not create the invoice." };
    }
    const invData = inv.data as { id: string; totalAmount: number | string };
    const invoiceId = invData.id;

    // Installment schedule per the canonical PAYMENT_TERMS (30 / 50 / 20),
    // anchored on the event date. Amounts come from buildPaymentSchedule so the
    // split is identical to the quotation the customer accepted, and so the last
    // installment absorbs rounding — createInstallmentPlan rejects any drift from
    // the invoice total. Base it on the INVOICE total, not the quotation's.
    const grand = Number(invData.totalAmount);
    const installments = buildPaymentSchedule(grand);

    // Each term states how many days before the event it falls (null = due now).
    // Without an event date we fall back to relative offsets so the plan still
    // validates rather than refusing to create.
    const event = q.eventDate ? new Date(q.eventDate) : null;
    const planRows = PAYMENT_TERMS.map((term, idx) => ({
      label: `${term.label} (${term.pct}%) — ${term.dueHint}`,
      amount: installments[idx].amount,
      // Fallback spacing keeps the dates strictly increasing when there's no event date.
      dueDate: installmentDueDate(term.daysBeforeEvent, event, 15 * (idx + 1)),
    }));
    // The final installment's due date doubles as the invoice-level dueDate below.
    const balanceDue = planRows[planRows.length - 1].dueDate;

    const plan = await createInstallmentPlan(invoiceId, planRows);
    if (!plan.success) {
      // Roll back the just-created invoice so we don't leave one without a plan.
      await prisma.invoice.delete({ where: { id: invoiceId } }).catch(() => {});
      await release();
      return { success: false, error: plan.error || "Could not create the installment plan." };
    }

    // Issue the invoice immediately. This booking-advance invoice exists to
    // collect the confirming advance, so it must be payable right away —
    // recordPayment rejects DRAFT invoices. Mark it SENT (no auto-email; the
    // slot-block / pay-link flow surfaces it to the customer separately).
    // Set the invoice-level dueDate to the FINAL installment date (not tomorrow):
    // the plan runs to the event, so a tomorrow due-date would let markOverdue
    // flip the WHOLE invoice OVERDUE once the advance date passes, overstating
    // overdue receivables by the not-yet-due later installments. Per-installment
    // urgency is tracked on the installments themselves.
    // Back-reference the quotation (and the revision it was raised at) so later
    // in-place revisions of the quote update THIS invoice.
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        status: "SENT",
        dueDate: balanceDue,
        salesQuotationId: quotationId,
        quoteRevisionNo: q.revisionCount ?? 0,
      },
    });

    // Replace the sentinel with the real invoice id. The status stays as it is:
    // raising the advance invoice is not a booking, and marking the quote
    // CONVERTED here hid its "Block the Slot" card, so the slot could never be
    // blocked from it. A quote becomes CONVERTED when its slot is blocked.
    await prisma.salesQuotation.update({ where: { id: quotationId }, data: { invoiceId } });

    // A revision that landed while this invoice was being raised found only the
    // "being raised" sentinel and couldn't update it — catch up now so the
    // invoice matches the quote as it stands.
    const latest = await prisma.salesQuotation.findUnique({
      where: { id: quotationId },
      select: { revisionCount: true },
    });
    if (latest && latest.revisionCount > (q.revisionCount ?? 0)) {
      // The invoice exists either way; a failed catch-up is logged, not
      // reported as a failed invoice (the next revision re-syncs it).
      try {
        const sync = await prisma.$transaction(async (tx) => {
          const r = await syncInvoiceFromQuotation(tx, {
            quotationId,
            revisionNo: latest.revisionCount,
            actorId: user.id,
          });
          // That revision recorded "invoice being raised"; record what actually
          // happened so its history line doesn't keep saying so. A BLOCKED or
          // FAILED catch-up changed nothing on the invoice, which the note says.
          await tx.salesQuotationRevision.updateMany({
            where: {
              quotationId,
              revisionNo: latest.revisionCount,
              OR: [{ invoiceSyncStatus: "NO_INVOICE" }, { invoiceSyncStatus: null }],
            },
            data: {
              invoiceSyncStatus: r.status,
              invoiceSyncNote:
                r.status === "BLOCKED" || r.status === "FAILED"
                  ? `The invoice raised while this edit was saved still shows the earlier figures. ${r.note}`
                  : r.note,
            },
          });
          return r;
        });
        if (sync.status === "BLOCKED" || sync.status === "FAILED") {
          console.error("[BOOKING_INVOICE_REVISION_CATCHUP]", quotationId, sync.status, sync.note);
        }
      } catch (e) {
        console.error("[BOOKING_INVOICE_REVISION_CATCHUP_ERROR]", quotationId, e instanceof Error ? e.message : e);
      }
    }

    revalidatePath(`/quotations/${quotationId}`);
    revalidatePath("/invoices");
    return { success: true, data: { invoiceId } };
  } catch (e) {
    await release();
    return { success: false, error: e instanceof Error ? e.message : "Could not create the invoice." };
  }
}
