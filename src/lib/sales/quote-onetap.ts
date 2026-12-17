// ============================================================
// Quote One-Tap Pay — shared server orchestration (NOT "use server").
// ------------------------------------------------------------
// Owns the proforma-first one-tap flow so BOTH the public no-auth action
// (quote-onetap.actions.ts) and the rep-side share-link action
// (quote-share.actions.ts) can reuse it without circular "use server" imports.
//
// WHY a plain lib (not the gated createBookingInvoiceFromQuotation action):
// createBookingInvoiceFromQuotation / createInvoice / blockSlotFromQuotation are
// all auth+RBAC gated and cannot run in the PUBLIC one-tap context. This module
// REPLICATES the exact same proforma-first ordering (invoice → installment plan →
// pay → block → auto-confirm), reusing the '__pending__' sentinel CLAIM and the
// Serializable createBooking guard the internal path uses, but parametrized by
// an explicit actor id (system user for public, rep for share-time pre-gen).
//
// MONEY: the advance equals the booking-advance (20%) installment computed off
// the INVOICE total (not the quotation grandTotal — they differ by GST paise).
// All splits are integer-rupee. Never recompute 20% client-side.
//
// NEVER throws — every export returns Result<T>.
// ============================================================

import { Prisma, type TimeSlot } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  computeQuotation,
  buildPaymentSchedule,
  installmentDueDate,
  PAYMENT_TERMS,
  PAYMENT_TERMS_SENTENCE,
  QUOTE_TAX_RATE,
  type QuotationInput,
  type QuotationResult,
  isBookableQuote,
} from "@/lib/sales/quotation-calc";
import { SLOT_LABEL, plannerSlotToEnum, type TimeSlotEnum } from "@/lib/sales/slot";
import { utcDayRange } from "@/lib/sales/slot-util";
import { reportSystemFailure } from "@/lib/ops-alert";
import { generateBookingNumber } from "@/lib/sales/booking-number";
import { maybeConfirmBookingOnPayment } from "@/lib/sales/confirm-booking";
import { getSystemUserId } from "@/lib/lead-capture";
import { findLapsedHoldIds, releaseLapsedHoldsForSlot } from "@/lib/holds/release-lapsed-holds";
import { withoutLapsedHolds } from "@/lib/holds/slot-occupancy";
import { alertOneTapPaidSlotTaken } from "@/lib/holds/paid-without-slot";
import { resolveQuotationContact } from "@/lib/sales/resolve-quotation-contact";
import { syncVendorBillsFromQuotation } from "@/lib/finance/vendor-payables";

type Result<T> = { success: true; data: T } | { success: false; error: string };

const PENDING = "__pending__";

/**
 * CGST / SGST / IGST percentages for a quote's invoice, from the quote's own
 * frozen tax: its property slab when it has one (the exact split a GST invoice
 * prints), otherwise the rate the quote was priced at, halved into CGST + SGST.
 * Mirrors createBookingInvoiceFromQuotation so both invoice paths agree.
 */
async function quoteGstSplit(
  taxSlabId: string | null | undefined,
  result: QuotationResult,
  input: QuotationInput | null | undefined
): Promise<{ cgstRate: number; sgstRate: number; igstRate: number }> {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (taxSlabId) {
    const slab = await prisma.venueTaxSlab
      .findUnique({ where: { id: taxSlabId }, select: { cgstRate: true, sgstRate: true, igstRate: true } })
      .catch(() => null);
    if (slab) {
      const slabPct = Number(slab.cgstRate) + Number(slab.sgstRate) + Number(slab.igstRate);
      const frozenPct = typeof result?.taxRate === "number" ? result.taxRate * 100 : NaN;
      if (!Number.isFinite(frozenPct) || Math.abs(slabPct - frozenPct) < 0.001) {
        return { cgstRate: Number(slab.cgstRate), sgstRate: Number(slab.sgstRate), igstRate: Number(slab.igstRate) };
      }
    }
  }
  const quoted =
    typeof result?.taxRate === "number" && Number.isFinite(result.taxRate)
      ? result.taxRate
      : typeof input?.taxRate === "number" && Number.isFinite(input.taxRate) && input.taxRate >= 0 && input.taxRate <= 1
        ? input.taxRate
        : QUOTE_TAX_RATE;
  const pct = r2(quoted * 100);
  return { cgstRate: r2(pct / 2), sgstRate: r2(pct / 2), igstRate: 0 };
}

/** Slot-enum helper for the scarcity/block path. */
function resolveSlot(timeSlot?: string | null): TimeSlotEnum {
  return plannerSlotToEnum(timeSlot);
}

/** Parse YYYY-MM-DD → UTC midnight, matching the @db.Date + utcDayRange convention. */
function parseUTCDate(iso?: string | null): Date | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const d = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    : new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ------------------------------------------------------------
// Invoice / installment number allocation (replicates the internal
// generators, which are private + auth-gated, with a P2002-safe retry).
// ------------------------------------------------------------
async function nextInvoiceNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const last = await prisma.invoice.findFirst({
      where: { invoiceNumber: { startsWith: prefix } },
      orderBy: { invoiceNumber: "desc" },
      select: { invoiceNumber: true },
    });
    let next = 1;
    if (last) next = parseInt(last.invoiceNumber.split("-").pop() || "0", 10) + 1;
    const number = `${prefix}${String(next + attempt).padStart(4, "0")}`;
    const exists = await prisma.invoice.findFirst({
      where: { invoiceNumber: number },
      select: { id: true },
    });
    if (!exists) return number;
  }
  return `INV-${Date.now()}`;
}

// ============================================================
// ensureProformaForShareLink — idempotently raise the booking-advance proforma
// for the link's underlying quotation, then write payInvoiceId + advanceAmount
// onto the QuoteShareLink. Reuses the quotation's '__pending__' CLAIM so a
// double-tap can't mint two invoices.
// ============================================================
export async function ensureProformaForShareLink(
  shareLinkId: string,
  opts?: { actorId?: string }
): Promise<Result<{ invoiceId: string; advanceAmount: number }>> {
  try {
    const link = await prisma.quoteShareLink.findUnique({
      where: { id: shareLinkId },
      select: {
        id: true,
        status: true,
        primaryQuotationId: true,
        payInvoiceId: true,
        contactId: true,
      },
    });
    if (!link) return { success: false, error: "Share link not found." };
    if (link.status !== "ACTIVE")
      return { success: false, error: "This link is no longer active." };
    if (!link.primaryQuotationId)
      return { success: false, error: "This link has no quotation to invoice." };

    const quotationId = link.primaryQuotationId;
    const q = await prisma.salesQuotation.findUnique({ where: { id: quotationId } });
    if (!q) return { success: false, error: "Quotation not found." };
    // Checked BEFORE reusing an existing invoice: a quote reopened for editing
    // kept its proforma, so the customer could pay the advance on a DRAFT and the
    // slot block then refused it (paid, nothing held). A quote that already has
    // its slot blocked stays payable — later installments go on the same invoice.
    if (!q.bookingId && !isBookableQuote(q.status, q.bookingId))
      return {
        success: false,
        error: "This quote is being updated and can't be paid right now. Please contact us for the latest version.",
      };
    // Replaced by a newer version (its links are revoked then, so this is the
    // belt to that brace): never take money against the old copy.
    if (!q.bookingId && q.supersededById)
      return {
        success: false,
        error: "This quote has been updated. Please contact us for the latest version.",
      };

    // A CANCELLED (or deleted) proforma is dead: it can't take a payment, so
    // reusing it left the customer's Pay button failing forever. Unlink it from
    // the link and the quote, then raise a fresh one below.
    let payInvoiceId = link.payInvoiceId && link.payInvoiceId !== PENDING ? link.payInvoiceId : null;
    if (payInvoiceId && !(await isUsableInvoice(payInvoiceId))) {
      await unlinkDeadInvoice(payInvoiceId);
      payInvoiceId = null;
    }
    let quoteInvoiceId = q.invoiceId && q.invoiceId !== PENDING ? q.invoiceId : null;
    if (quoteInvoiceId && quoteInvoiceId !== payInvoiceId && !(await isUsableInvoice(quoteInvoiceId))) {
      await unlinkDeadInvoice(quoteInvoiceId);
      quoteInvoiceId = null;
    }

    // Already wired → reuse (idempotent). Re-read the advance from the plan.
    if (payInvoiceId) {
      const advance = await firstInstallmentAmount(payInvoiceId);
      return { success: true, data: { invoiceId: payInvoiceId, advanceAmount: advance } };
    }

    // Reuse an already-built invoice on the quotation if present (the rep may
    // have invoiced it via the internal flow).
    if (quoteInvoiceId) {
      // A quote re-priced after its proforma was raised (reopen → edit →
      // re-approve) still points at the OLD invoice. Charging its advance would
      // take the old amount against the new quote, so an unpaid proforma whose
      // total no longer matches is refused; the rep cancels it (Invoice →
      // Request cancellation, which unlinks it) and shares again.
      const inv = await prisma.invoice.findUnique({
        where: { id: quoteInvoiceId },
        select: { totalAmount: true, paidAmount: true },
      });
      if (
        inv &&
        !q.bookingId &&
        Number(inv.paidAmount) <= 0 &&
        Math.abs(Number(inv.totalAmount) - Number(q.grandTotal)) > 1
      ) {
        return {
          success: false,
          error: "This quote was updated after its advance invoice was made. Please contact us for an updated payment link.",
        };
      }
      const advance = await firstInstallmentAmount(quoteInvoiceId);
      await prisma.quoteShareLink.update({
        where: { id: shareLinkId },
        data: { payInvoiceId: quoteInvoiceId },
      });
      return { success: true, data: { invoiceId: quoteInvoiceId, advanceAmount: advance } };
    }

    // No customer linked (the rep typed the client in instead of picking a
    // lead): resolve one the same way the rep's "Generate proforma" does — the
    // lead's contact, a phone/email match, or a new contact from the quote's
    // client details — instead of failing every Pay tap with no way to fix it.
    let resolvedContactId = q.contactId || link.contactId;
    if (!resolvedContactId) {
      resolvedContactId = await resolveQuotationContact(q);
      if (!resolvedContactId)
        return {
          success: false,
          error: "We need your phone number to prepare this booking. Please contact us to complete it.",
        };
      await prisma.salesQuotation
        .update({ where: { id: quotationId }, data: { contactId: resolvedContactId } })
        .catch(() => {});
    }
    const contactId: string = resolvedContactId;

    // Atomic CLAIM (same sentinel the internal action uses) so concurrent taps
    // can't mint two proformas. Reclaim a stale (>5 min) sentinel from a crash.
    const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
    // The claim also pins the revision we read: the invoice below is built from
    // `q`, so an in-place edit that lands between that read and this claim must
    // make the claim fail rather than bill the customer the pre-edit figures.
    const claim = await prisma.salesQuotation.updateMany({
      where: {
        id: quotationId,
        revisionCount: q.revisionCount,
        OR: [{ invoiceId: null }, { invoiceId: PENDING, updatedAt: { lt: staleBefore } }],
      },
      data: { invoiceId: PENDING },
    });
    if (claim.count === 0) {
      // Someone else is creating it — re-read shortly (best-effort).
      const fresh = await prisma.salesQuotation.findUnique({
        where: { id: quotationId },
        select: { invoiceId: true, revisionCount: true },
      });
      if (fresh && fresh.revisionCount !== q.revisionCount && (!fresh.invoiceId || fresh.invoiceId === PENDING)) {
        return { success: false, error: "This quote was just updated. Please refresh the page and tap Pay again." };
      }
      if (fresh?.invoiceId && fresh.invoiceId !== PENDING) {
        const advance = await firstInstallmentAmount(fresh.invoiceId);
        await prisma.quoteShareLink.update({
          where: { id: shareLinkId },
          data: { payInvoiceId: fresh.invoiceId },
        });
        return { success: true, data: { invoiceId: fresh.invoiceId, advanceAmount: advance } };
      }
      return { success: false, error: "An invoice is already being created for this quotation." };
    }

    const release = () =>
      prisma.salesQuotation
        .updateMany({ where: { id: quotationId, invoiceId: PENDING }, data: { invoiceId: null } })
        .catch(() => {});

    try {
      const actorId = opts?.actorId || (await getSystemUserId());
      if (!actorId) {
        await release();
        return { success: false, error: "We can't process payment right now. Please contact us." };
      }

      const input = q.inputsJson as unknown as QuotationInput;
      const result: QuotationResult =
        (q.outputsJson as unknown as QuotationResult) || computeQuotation(input);
      const guests = Math.max(1, q.guestCount || input?.guestCount || 1);
      const round2 = (n: number) => Math.round(n * 100) / 100;

      // Per-plate line items, mirroring createBookingInvoiceFromQuotation so the
      // invoice subtotal/tax/total reconstruct the quoted grand total exactly.
      const lineItems = result.lines
        .filter((l) => l.amount > 0)
        .flatMap((l) => {
          if (l.particulars === "Food Plan") {
            const totalPaise = Math.round(l.amount * 100);
            const unitPaise = Math.floor(totalPaise / guests);
            const remainderPaise = totalPaise - unitPaise * guests;
            const unit = round2(unitPaise / 100);
            const lines = [
              { description: `${l.particulars} — ${l.plan}`, quantity: guests, unitPrice: unit, amount: round2(unit * guests), order: 0 },
            ];
            if (remainderPaise > 0) {
              lines.push({
                description: `${l.particulars} — ${l.plan} (rounding adjustment)`,
                quantity: 1,
                unitPrice: round2(remainderPaise / 100),
                amount: round2(remainderPaise / 100),
                order: 0,
              });
            }
            return lines;
          }
          return [{ description: `${l.particulars} — ${l.plan}`, quantity: 1, unitPrice: l.amount, amount: l.amount, order: 0 }];
        });
      if (lineItems.length === 0) {
        await release();
        return { success: false, error: "Quotation has no line items to invoice." };
      }

      // GST from the quote's OWN frozen rate — the same rule as the rep's
      // "Generate proforma" (createBookingInvoiceFromQuotation): the property's
      // slab carries the exact CGST/SGST/IGST split; without one, halve the rate
      // the quotation was priced at. This used to hardcode 2.5% + 2.5%, so an
      // 18% hotel quote paid by one-tap was invoiced at 5%. Totals are computed
      // here so installments split off the INVOICE total (paise-exact).
      const subtotal = round2(lineItems.reduce((s, li) => s + li.amount, 0));
      const discountPct = Number(q.discountPct) || result.discountPct || 0;
      const discountAmount = round2((subtotal * discountPct) / 100);
      const taxable = round2(subtotal - discountAmount);
      const gst = await quoteGstSplit(q.taxSlabId, result, input);
      const cgst = round2((taxable * gst.cgstRate) / 100);
      const sgst = round2((taxable * gst.sgstRate) / 100);
      const igst = round2((taxable * gst.igstRate) / 100);
      const grand = round2(taxable + cgst + sgst + igst);

      const event = q.eventDate ? new Date(q.eventDate) : null;
      // Canonical PAYMENT_TERMS split + due dates (remainder carries to the last),
      // shared with the quotation and the direct invoice path so all three agree.
      const rmInstallments = buildPaymentSchedule(grand);
      const termRows = PAYMENT_TERMS.map((term, idx) => ({
        label: `${term.label} (${term.pct}%) — ${term.dueHint}`,
        amount: round2(rmInstallments[idx].amount),
        dueDate: installmentDueDate(term.daysBeforeEvent, event, 15 * (idx + 1)),
      }));
      const balanceDueDate = termRows[termRows.length - 1].dueDate;

      const invoiceNumber = await nextInvoiceNumber();
      const invoiceId = await prisma.$transaction(async (tx) => {
        const inv = await tx.invoice.create({
          data: {
            invoiceNumber,
            status: "SENT", // payable immediately (recordPayment rejects DRAFT)
            issueDate: new Date(),
            // The final instalment's date, like the rep's proforma path: a
            // tomorrow due date let the overdue job flip the WHOLE invoice
            // OVERDUE once the advance date passed, overstating receivables.
            // Each instalment carries its own due date.
            dueDate: balanceDueDate,
            subtotal: new Prisma.Decimal(subtotal),
            discountPercent: new Prisma.Decimal(discountPct),
            discountAmount: new Prisma.Decimal(discountAmount),
            cgstRate: new Prisma.Decimal(gst.cgstRate),
            sgstRate: new Prisma.Decimal(gst.sgstRate),
            igstRate: new Prisma.Decimal(gst.igstRate),
            cgstAmount: new Prisma.Decimal(cgst),
            sgstAmount: new Prisma.Decimal(sgst),
            igstAmount: new Prisma.Decimal(igst),
            totalAmount: new Prisma.Decimal(grand),
            paidAmount: new Prisma.Decimal(0),
            balanceDue: new Prisma.Decimal(grand),
            notes: `Booking-advance proforma from quotation ${q.quoteNumber} (one-tap share link).`,
            terms: PAYMENT_TERMS_SENTENCE,
            contactId,
            bookingId: q.bookingId ?? undefined,
            // Back-reference so quote edits sync into this invoice.
            salesQuotationId: q.id,
            quoteRevisionNo: q.revisionCount ?? 0,
            createdById: actorId,
            lineItems: {
              create: lineItems.map((li, i) => ({
                description: li.description,
                quantity: new Prisma.Decimal(li.quantity),
                unitPrice: new Prisma.Decimal(li.unitPrice),
                amount: new Prisma.Decimal(li.amount),
                order: i,
              })),
            },
            installments: {
              create: termRows.map((r, order) => ({
                label: r.label,
                amount: new Prisma.Decimal(r.amount),
                dueDate: r.dueDate,
                order,
              })),
            },
          },
          select: { id: true },
        });
        return inv.id;
      });

      // Replace the sentinel with the real invoice id + wire the link.
      await prisma.salesQuotation.update({ where: { id: quotationId }, data: { invoiceId } });
      await prisma.quoteShareLink.update({
        where: { id: shareLinkId },
        data: { payInvoiceId: invoiceId },
      });

      return { success: true, data: { invoiceId, advanceAmount: termRows[0].amount } };
    } catch (e) {
      await release();
      console.error("[ENSURE_PROFORMA_ERROR]", e);
      return { success: false, error: "Could not prepare your booking. Please try again." };
    }
  } catch (e) {
    console.error("[ENSURE_PROFORMA_OUTER_ERROR]", e);
    return { success: false, error: "Could not prepare your booking. Please try again." };
  }
}

/** False for a CANCELLED or missing invoice — one that can never take a payment. */
async function isUsableInvoice(invoiceId: string): Promise<boolean> {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { status: true } });
  return !!inv && inv.status !== "CANCELLED";
}

/** Detach a dead invoice from every quotation and share link still pointing at it. */
async function unlinkDeadInvoice(invoiceId: string): Promise<void> {
  await prisma.salesQuotation.updateMany({ where: { invoiceId }, data: { invoiceId: null } });
  await prisma.quoteShareLink.updateMany({
    where: { payInvoiceId: invoiceId },
    data: { payInvoiceId: null, paymentLinkUrl: null },
  });
}

/** First (booking-advance) installment amount in rupees; falls back to 20% of total. */
async function firstInstallmentAmount(invoiceId: string): Promise<number> {
  try {
    const first = await prisma.installment.findFirst({
      where: { invoiceId },
      orderBy: { order: "asc" },
      select: { amount: true },
    });
    if (first) return Math.round(Number(first.amount));
    const inv = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { totalAmount: true },
    });
    return inv ? Math.round(Number(inv.totalAmount) * 0.2) : 0;
  } catch {
    return 0;
  }
}

/**
 * The booking-advance (20%) figure for the Pay button label — reads the actual
 * first installment off the invoice (paise-exact), never recomputed client-side.
 */
export async function computeAdvanceAmount(invoiceId: string): Promise<number> {
  return firstInstallmentAmount(invoiceId);
}

// ============================================================
// finalizeOneTapBlock — after a captured payment, block the slot for the link's
// venue/date/slot (Serializable createBooking guard) and auto-confirm via the
// linked invoice. Idempotent: no-ops if the quotation already has a booking.
// Replicates blockSlotFromQuotation (which is auth-gated) under the system actor.
// ============================================================
/** Refusal shown to a customer who tries to pay online for an outside-venue quote. */
export const OUTSIDE_VENUE_PAY_ERROR =
  "Your event is at a venue outside our halls, so the advance isn't paid online here. Our team will share the payment details with you.";

/** True when the quote is for a venue outside our halls (no slot of ours to block). */
export async function isOutsideVenueQuote(quotationId: string | null | undefined): Promise<boolean> {
  if (!quotationId) return false;
  const q = await prisma.salesQuotation.findUnique({
    where: { id: quotationId },
    select: { venueId: true, customVenueName: true },
  });
  return !!q && !q.venueId && !!q.customVenueName;
}

export async function finalizeOneTapBlock(
  shareLinkId: string
): Promise<Result<{ bookingId: string; alreadyBlocked?: boolean; outsideVenue?: boolean }>> {
  try {
    const link = await prisma.quoteShareLink.findUnique({
      where: { id: shareLinkId },
      select: {
        id: true,
        primaryQuotationId: true,
        venueId: true,
        eventDate: true,
        timeSlot: true,
        payInvoiceId: true,
        createdById: true, // the rep who shared the link
      },
    });
    if (!link?.primaryQuotationId)
      return { success: false, error: "This link cannot be finalized." };

    const quotationId = link.primaryQuotationId;
    const q = await prisma.salesQuotation.findUnique({
      where: { id: quotationId },
      select: {
        id: true,
        status: true,
        bookingId: true,
        venueId: true,
        eventDate: true,
        timeSlot: true,
        guestCount: true,
        grandTotal: true,
        quoteNumber: true,
        occasion: true,
        clientName: true,
        clientPhone: true,
        clientEmail: true,
        contactId: true,
        invoiceId: true,
        createdById: true, // the quote's owner
        customVenueName: true,
      },
    });
    if (!q) return { success: false, error: "Quotation not found." };

    // An outside-venue quote has no slot of ours: a payment on its proforma is
    // just a payment. Nothing to block, and nothing for admins to fix by hand.
    if (!q.bookingId && !q.venueId && q.customVenueName) {
      return { success: true, data: { bookingId: "", outsideVenue: true } };
    }

    // Idempotent: already booked → confirm (best-effort) and return it.
    if (q.bookingId) {
      const invId = q.invoiceId && q.invoiceId !== PENDING ? q.invoiceId : link.payInvoiceId;
      if (invId) await maybeConfirmBookingOnPayment(invId).catch(() => {});
      return { success: true, data: { bookingId: q.bookingId, alreadyBlocked: true } };
    }
    if (!isBookableQuote(q.status, q.bookingId))
      return { success: false, error: "Only an approved quotation can block a slot." };

    const venueId = link.venueId || q.venueId;
    if (!venueId) return { success: false, error: "No venue to block." };

    const date =
      parseUTCDate(
        link.eventDate?.toISOString().slice(0, 10) ||
          q.eventDate?.toISOString().slice(0, 10) ||
          null
      );
    if (!date) return { success: false, error: "No event date to block." };
    const slot = resolveSlot(link.timeSlot || q.timeSlot);

    const grandTotal = Number(q.grandTotal) || 0;
    if (grandTotal <= 0) return { success: false, error: "Quotation has no grand total." };

    // Atomic claim so two concurrent finalizes can't both create a HOLD.
    const claim = await prisma.salesQuotation.updateMany({
      where: { id: quotationId, bookingId: null, status: { in: ["APPROVED", "SENT", "CONVERTED"] } },
      data: { slotBlockedAt: new Date() },
    });
    if (claim.count === 0) {
      const fresh = await prisma.salesQuotation.findUnique({
        where: { id: quotationId },
        select: { bookingId: true },
      });
      if (fresh?.bookingId) return { success: true, data: { bookingId: fresh.bookingId, alreadyBlocked: true } };
      return { success: false, error: "This quotation already has a booked slot." };
    }
    const releaseClaim = () =>
      prisma.salesQuotation
        .updateMany({ where: { id: quotationId, bookingId: null }, data: { slotBlockedAt: null } })
        .catch(() => {});

    // Resolve/mint a contact (reuse linked, else by email/phone, else mint).
    let contactId = q.contactId;
    let mintedContactId: string | null = null;
    if (!contactId) {
      const email = q.clientEmail?.trim() || null;
      const phone = q.clientPhone?.trim() || null;
      if (email || phone) {
        const existing = await prisma.contact.findFirst({
          where: { deletedAt: null, OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
          select: { id: true },
        });
        if (existing) contactId = existing.id;
      }
    }
    if (!contactId) {
      const name = (q.clientName || "Guest").trim();
      const [firstName, ...rest] = name.split(/\s+/);
      const created = await prisma.contact.create({
        data: {
          firstName: firstName || "Guest",
          lastName: rest.join(" ") || "",
          phone: q.clientPhone || null,
          email: q.clientEmail || null,
          enquirySource: "DIRECT", // staff-entered during one-tap finalise
        },
        select: { id: true },
      });
      contactId = created.id;
      mintedContactId = created.id;
    }
    await prisma.salesQuotation.update({ where: { id: quotationId }, data: { contactId } });

    const systemUserId = await getSystemUserId();
    if (!systemUserId) {
      await releaseClaim();
      return { success: false, error: "We can't finalize the booking right now. Please contact us." };
    }

    // Create the HOLD Booking inside a Serializable txn — same conflictOr +
    // utcDayRange bucket the internal createBooking + public-hold use. The
    // active-slot unique index (Booking_active_slot_key) means the loser of a
    // post-payment race gets a clean "slot taken" instead of a double-book.
    let bookingNumber = await generateBookingNumber();
    const { gte, lt, utcDay } = utcDayRange(date);
    const reqSlot = slot as unknown as TimeSlot;
    const conflictOr =
      reqSlot === "FULL_DAY"
        ? [
            { timeSlot: "FULL_DAY" as TimeSlot },
            { timeSlot: "MORNING" as TimeSlot },
            { timeSlot: "AFTERNOON" as TimeSlot },
            { timeSlot: "EVENING" as TimeSlot },
          ]
        : [{ timeSlot: reqSlot }, { timeSlot: "FULL_DAY" as TimeSlot }];

    // The customer has already paid. A lapsed hold on this slot (window passed,
    // no money against it) reads as free to the team and to customers, but its
    // row still occupies the slot and the unique index. Release it first with
    // the shared guarded cancel, as the configurator settle does. A hold that
    // gained money meanwhile is kept and the clash check below still refuses;
    // a failed release is logged, never thrown, so the slot-taken alert still runs.
    await releaseLapsedHoldsForSlot(venueId, date, reqSlot).catch((e) => {
      console.error("[FINALIZE_ONETAP_LAPSED_RELEASE_ERROR]", e);
    });

    // A serialization failure (P2034) or a booking-number collision is retried.
    // A clash, or a unique violation on the slot index, means the slot is taken.
    const ATTEMPTS = 3;
    let bookingId: string | null = null;
    let slotTaken = false;
    let failure: unknown = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const candidateNumber = bookingNumber;
      try {
        const booking = await prisma.$transaction(
          async (tx) => {
            const clashes = await tx.booking.findMany({
              where: { venueId, date: { gte, lt }, status: { notIn: ["CANCELLED"] }, OR: conflictOr },
              select: { id: true, date: true },
            });
            if (clashes.some((c) => new Date(c.date).getUTCDate() === utcDay)) {
              throw new Error("SLOT_TAKEN");
            }
            return tx.booking.create({
              data: {
                bookingNumber: candidateNumber,
                eventName: q.occasion ? `${q.occasion} — ${q.clientName ?? "Guest"}` : `Booking for ${q.quoteNumber}`,
                eventType: q.occasion || "Event",
                date,
                timeSlot: reqSlot,
                guestCount: Math.max(1, q.guestCount || 1),
                totalAmount: new Prisma.Decimal(grandTotal),
                internalNotes: `Auto-created from one-tap quote ${q.quoteNumber}.`,
                venueId,
                contactId: contactId as string,
                createdById: systemUserId,
                status: "HOLD",
              },
              select: { id: true },
            });
          },
          { isolationLevel: "Serializable" }
        );
        bookingId = booking.id;
        break;
      } catch (e) {
        const code = (e as { code?: string }).code;
        const target = (e as { meta?: { target?: unknown } }).meta?.target;
        const onBookingNumber = (Array.isArray(target) ? target.join(",") : String(target ?? "")).includes("bookingNumber");
        const canRetry = attempt < ATTEMPTS;
        if ((e instanceof Error && e.message === "SLOT_TAKEN") || (code === "P2002" && !onBookingNumber)) {
          slotTaken = true;
          break;
        }
        if (code === "P2002" && canRetry) {
          bookingNumber = await generateBookingNumber();
          continue;
        }
        if (code === "P2034") {
          if (canRetry) continue;
          slotTaken = true;
          break;
        }
        failure = e;
        break;
      }
    }

    if (!bookingId) {
      if (mintedContactId) {
        await prisma.contact.delete({ where: { id: mintedContactId } }).catch(() => {});
        await prisma.salesQuotation.update({ where: { id: quotationId }, data: { contactId: null } }).catch(() => {});
      }
      await releaseClaim();
      if (slotTaken) {
        // The advance is captured and stays recorded on its invoice; only the
        // booking could not be made, and nothing on the customer's side books
        // them. So tell the quote's owner and admins, once per payment however
        // many times this runs (verify call, webhook, re-delivery, a retried
        // confirm). Nothing is sent while the invoice has no completed payment.
        const paidInvoiceId = q.invoiceId && q.invoiceId !== PENDING ? q.invoiceId : link.payInvoiceId;
        if (paidInvoiceId) {
          await alertOneTapPaidSlotTaken({
            quotationId,
            quoteNumber: q.quoteNumber,
            customerName: q.clientName,
            invoiceId: paidInvoiceId,
            venueId,
            date,
            timeSlot: reqSlot,
            ownerIds: [q.createdById, link.createdById],
          });
        }
        return { success: false, error: "SLOT_TAKEN" };
      }
      console.error("[FINALIZE_ONETAP_BLOCK_ERROR]", failure);
      return { success: false, error: "Could not block the slot. Please contact us." };
    }

    // Link booking → quotation. If this fails, cancel the HOLD so it doesn't
    // orphan-block the slot.
    try {
      await prisma.salesQuotation.update({
        where: { id: quotationId },
        data: { bookingId, venueId, customVenueName: null, slotBlockedAt: new Date(), status: "CONVERTED" },
      });
      await prisma.salesQuotationTransition.create({
        data: {
          quotationId,
          fromStatus: q.status,
          toStatus: "CONVERTED",
          actorId: systemUserId,
          note: `Slot blocked via one-tap — ${SLOT_LABEL[slot]} (booking ${bookingNumber})`,
        },
      });
    } catch (e) {
      await prisma.booking.update({ where: { id: bookingId }, data: { status: "CANCELLED" } }).catch(() => {});
      await releaseClaim();
      console.error("[FINALIZE_ONETAP_LINK_ERROR]", e);
      return { success: false, error: "Could not finalize the slot block." };
    }

    // Vendor payment entries for the booked event (same as a rep's slot block).
    // Best-effort: the customer has paid and the slot is held, so a vendor
    // catalogue problem must not undo the booking; it re-syncs on the next edit.
    try {
      await prisma.$transaction(
        (tx) => syncVendorBillsFromQuotation(tx, { quotationId, actorId: systemUserId }),
        { isolationLevel: "Serializable", maxWait: 10_000, timeout: 30_000 }
      );
    } catch (e) {
      console.error("[FINALIZE_ONETAP_VENDOR_BILLS_ERROR]", quotationId, e instanceof Error ? e.message : e);
      await prisma.salesQuotationTransition
        .create({
          data: {
            quotationId,
            fromStatus: "CONVERTED",
            toStatus: "CONVERTED",
            actorId: systemUserId,
            note: "Vendor payment entries could not be created at one-tap booking — they will be created on the next quote edit, or ask Finance to check Vendor Payments.",
          },
        })
        .catch(() => {});
    }

    // Attach the advance invoice + auto-confirm if the 20% has cleared.
    const invId = q.invoiceId && q.invoiceId !== PENDING ? q.invoiceId : link.payInvoiceId;
    if (invId) {
      try {
        await prisma.invoice.update({ where: { id: invId }, data: { bookingId } });
        await maybeConfirmBookingOnPayment(invId);
      } catch (e) {
        // The advance is already captured and the HOLD booking exists, but
        // linking/confirming failed — the customer paid yet the slot isn't
        // confirmed. Don't fail silently: alert ops to confirm manually. (The
        // payment webhook re-invokes finalizeOneTapBlock, which hits the
        // idempotent "already booked → confirm" branch and retries the confirm.)
        console.error("[FINALIZE_ONETAP_CONFIRM_ERROR]", e);
        void reportSystemFailure({
          area: "One-tap booking",
          title: "Paid one-tap booking stuck in HOLD",
          detail: `Booking ${bookingId} (invoice ${invId}) was created + paid but auto-confirm failed: ${e instanceof Error ? e.message : "unknown"}. Confirm it manually.`,
          actionUrl: `/bookings/${bookingId}`,
        });
      }
    }

    return { success: true, data: { bookingId } };
  } catch (e) {
    console.error("[FINALIZE_ONETAP_OUTER_ERROR]", e);
    return { success: false, error: "Could not finalize the booking." };
  }
}

/**
 * Public-safe per-slot availability for the link's venue+date. Replicates the
 * conflict logic of checkAvailability (bookings + blackouts + FULL_DAY) WITHOUT
 * auth and WITHOUT leaking any booking identity — returns FREE/BUSY only.
 */
export async function publicSlotScarcity(
  venueId: string,
  date: Date
): Promise<Array<{ slot: TimeSlotEnum; label: string; free: boolean }>> {
  const slots: TimeSlotEnum[] = ["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"];
  const { gte, lt, utcDay } = utcDayRange(date);
  const [bookings, blackouts] = await Promise.all([
    prisma.booking.findMany({
      where: { venueId, date: { gte, lt }, status: { notIn: ["CANCELLED"] } },
      // id/status/holdExpiresAt only decide lapsed holds; nothing about a booking leaves this function.
      select: { id: true, date: true, timeSlot: true, status: true, holdExpiresAt: true },
    }),
    prisma.blackoutDate.findMany({
      where: { venueId, date: { gte, lt } },
      select: { date: true, timeSlot: true },
    }),
  ]);
  // A lapsed hold (window passed, no money against it) does not make a slot
  // busy: the same decision as the team's availability board and booking form
  // (src/lib/holds/lapsed-hold.ts). If that lookup fails, holds stay busy.
  const dayRows = bookings.filter((b) => new Date(b.date).getUTCDate() === utcDay);
  const dayBookings = withoutLapsedHolds(dayRows, await findLapsedHoldIds(dayRows));
  const dayBlackouts = blackouts.filter((b) => new Date(b.date).getUTCDate() === utcDay);
  const fullDayBooking = dayBookings.some((b) => b.timeSlot === "FULL_DAY");
  const fullDayBlackout = dayBlackouts.some((b) => b.timeSlot === null);
  const anyPartialBooking = dayBookings.some((b) => b.timeSlot !== "FULL_DAY");
  const anyPartialBlackout = dayBlackouts.some((b) => b.timeSlot !== null);

  return slots.map((slot) => {
    let busy: boolean;
    if (slot === "FULL_DAY") {
      busy = fullDayBlackout || fullDayBooking || anyPartialBooking || anyPartialBlackout;
    } else {
      busy =
        fullDayBlackout ||
        fullDayBooking ||
        dayBookings.some((b) => b.timeSlot === slot) ||
        dayBlackouts.some((b) => b.timeSlot === slot);
    }
    return { slot, label: SLOT_LABEL[slot], free: !busy };
  });
}
