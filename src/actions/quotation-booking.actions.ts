"use server";

import { fillLeadValue } from "@/lib/sales-ops/status-gate.server";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { notify } from "@/lib/notify";
import { hasPermission } from "@/lib/permissions";
import { quotationInScope, venueInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { OUT_OF_SCOPE_VENUE } from "@/lib/crm-venue-sales/guards";
import { checkAvailability, createBooking } from "@/actions/booking.actions";
import { maybeConfirmBookingOnPayment } from "@/lib/sales/confirm-booking";
import { updateLeadStatus } from "@/actions/lead.actions";
import { updateDeal } from "@/actions/pipeline.actions";
import { syncVendorBillsFromQuotation } from "@/lib/finance/vendor-payables";
import { BOOKABLE_SLOTS, SLOT_LABEL, plannerSlotToEnum, type TimeSlotEnum } from "@/lib/sales/slot";
import {
  BOOKING_ADVANCE_PCT,
  REDUCED_ADVANCE_PCT,
  bookingAdvanceMet,
  reducedAdvanceMet,
  isBookableQuote,
} from "@/lib/sales/quotation-calc";

// Push quote economics into the linked lead's deal and advance the lead to
// PROPOSAL_SENT. Best-effort: a quote with no lead / no deal never fails the op.
async function syncLeadFromQuotation(
  leadId: string | null | undefined,
  grandTotal: unknown
): Promise<void> {
  if (!leadId) return;
  try {
    const value = Number(grandTotal ?? 0);
    const deal = await prisma.deal.findUnique({ where: { leadId }, select: { id: true } });
    if (deal && value > 0) await updateDeal(deal.id, { value });
    await fillLeadValue(leadId);
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true } });
    const FUNNEL_ORDER = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"];
    const cur = lead ? FUNNEL_ORDER.indexOf(lead.status) : -1;
    if (cur >= 0 && cur < FUNNEL_ORDER.indexOf("PROPOSAL_SENT")) {
      await updateLeadStatus(leadId, "PROPOSAL_SENT" as never, undefined, "quotation");
    }
  } catch (e) {
    console.error("[QUOTE_LEAD_SYNC_ERROR]", e);
  }
}

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; role?: string };
}

// Parse a YYYY-MM-DD string into LOCAL midnight (matching how booking.actions
// normalizes @db.Date with setHours). `new Date("2026-09-01")` parses as UTC
// midnight and would shift the day on a non-UTC server — this avoids that.
function parseLocalDate(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  // UTC midnight (not local) so the stored @db.Date day and the utcDayRange
  // conflict window agree on any server timezone (see utcDayRange).
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Date(iso);
}

export interface SlotAvailability {
  slot: TimeSlotEnum;
  label: string;
  available: boolean;
  reason: string | null;
}

/**
 * Per-slot availability for a venue on a given day — drives the
 * "slot taken → suggest alternates" UX. Reuses booking.checkAvailability
 * (bookings + blackouts + FULL_DAY conflict logic).
 */
export async function getDaySlotAvailability(
  venueId: string,
  dateISO: string
): Promise<Result<SlotAvailability[]>> {
  const user = await requireUser();
  if (!user || !hasPermission(user.role ?? "", "bookings:read"))
    return { success: false, error: "Unauthorized" };
  if (!venueId || !dateISO) return { success: false, error: "Venue and date are required." };
  // CRM venue scope: availability only for the CRM's own venues.
  if (!venueInScope(await venueScopeFor(user), venueId)) return { success: false, error: OUT_OF_SCOPE_VENUE };

  const date = parseLocalDate(dateISO);
  if (Number.isNaN(date.getTime())) return { success: false, error: "Invalid date." };

  const out: SlotAvailability[] = [];
  for (const s of BOOKABLE_SLOTS) {
    const res = await checkAvailability(venueId, date, s.value);
    if (res.success && res.data) {
      out.push({ slot: s.value, label: s.label, available: res.data.available, reason: res.data.reason });
    } else {
      out.push({ slot: s.value, label: s.label, available: false, reason: "Could not check availability." });
    }
  }
  return { success: true, data: out };
}

/**
 * Block the venue+date+slot for an APPROVED/SENT quotation by creating a
 * HOLD booking (BookMyShow-style: the @@unique(venueId,date,timeSlot)
 * constraint guarantees no double-booking). Links the booking back to the
 * quotation. Resolves (or creates) a contact from the quotation.
 */
export async function blockSlotFromQuotation(
  quotationId: string,
  opts: { venueId: string; dateISO: string; timeSlot?: TimeSlotEnum }
): Promise<Result<{ bookingId: string }>> {
  const user = await requireUser();
  const role = user?.role ?? "";
  // Finance blocks slots on the reduced advance, but must not gain general
  // booking-creation rights, so either permission opens the door here.
  const mayUseReducedAdvance = hasPermission(role, "bookings:block-reduced-advance");
  if (!user || !(hasPermission(role, "bookings:create") || mayUseReducedAdvance))
    return { success: false, error: "You don't have permission to block slots." };

  const q = await prisma.salesQuotation.findUnique({
    where: { id: quotationId },
    include: { contact: { select: { id: true } } },
  });
  if (!q) return { success: false, error: "Quotation not found." };
  // CRM venue scope: its own quotes only, and the slot only at one of its venues
  // (opts.venueId comes from the client and overwrites the quote's venue).
  const scope = await venueScopeFor(user);
  if (scope.scoped) {
    if (!(await quotationInScope(scope, q.id))) return { success: false, error: "Quotation not found." };
    if (opts.venueId && !venueInScope(scope, opts.venueId)) return { success: false, error: OUT_OF_SCOPE_VENUE };
  }
  // CONVERTED without a booking = a quote stranded by the old proforma button
  // (it set CONVERTED on raising the invoice); it may still block its slot.
  if (!isBookableQuote(q.status, q.bookingId))
    return { success: false, error: "Only an approved quotation can block a slot." };
  if (q.bookingId) return { success: false, error: "This quotation already has a booked slot." };
  // One event, one live quote: a copy replaced by a newer version can't book.
  if (q.supersededById)
    return { success: false, error: "A newer version of this quote exists. Block the slot from the latest version." };
  // An outside venue has no slot of ours. Booking one of our halls instead
  // means a different price basis (our hall's GST, our rent), so the quote is
  // edited to that hall and re-approved first, never silently moved here.
  if (!q.venueId && q.customVenueName)
    return {
      success: false,
      error: `This quote is for an outside venue (${q.customVenueName}), so there is no slot of ours to block. To book one of our halls, edit the quote to that hall first.`,
    };
  if (!opts.venueId) return { success: false, error: "Select a venue to block." };

  // Advance-payment gate, two tiers:
  //   Sales  — needs the full booking advance (BOOKING_ADVANCE_PCT, from
  //            PAYMENT_TERMS). It was a hardcoded 20% here while the quote
  //            printed 30%, so slots were held on less than the document said.
  //   Finance — bookings:block-reduced-advance, may commit the slot from
  //            REDUCED_ADVANCE_PCT, but never on nothing at all.
  // Anchored on the invoice total (what the first installment was computed
  // from) when an invoice exists, else on the quotation grand total.
  const gateGrandTotal = Number(q.grandTotal) || 0;
  const zeroValue = gateGrandTotal <= 0; // a ₹0 quote can't be advance-gated
  let advanceMet = zeroValue;
  let reducedMet = zeroValue;
  let paidPct = 0;
  if (!zeroValue && q.invoiceId && q.invoiceId !== "__pending__") {
    const inv = await prisma.invoice.findUnique({
      where: { id: q.invoiceId },
      select: { paidAmount: true, totalAmount: true },
    });
    if (inv) {
      const paid = Number(inv.paidAmount);
      const total = Number(inv.totalAmount);
      advanceMet = bookingAdvanceMet(paid, total);
      reducedMet = reducedAdvanceMet(paid, total);
      paidPct = total > 0 ? Math.floor((paid / total) * 100) : 0;
    }
  }
  if (!advanceMet) {
    // Sales must collect the full advance. Finance may commit the slot on the
    // reduced one — but not on nothing: there has to be real money against the
    // booking, so a Finance user with 0% paid is refused just like Sales.
    if (!mayUseReducedAdvance) {
      return {
        success: false,
        error: `Advance payment is below ${BOOKING_ADVANCE_PCT}%. Collect the booking advance first, or ask Finance to block the slot — Finance can block it from ${REDUCED_ADVANCE_PCT}%.`,
      };
    }
    if (!reducedMet) {
      return {
        success: false,
        error: `Only ${paidPct}% has been received. Even Finance needs at least ${REDUCED_ADVANCE_PCT}% against the booking before the slot can be blocked.`,
      };
    }
  }

  // Atomically claim the quotation before doing any booking work, so two
  // concurrent calls can't both pass the bookingId guard above and create two
  // HOLD bookings (orphaning the first when the second overwrites bookingId).
  // The conditional updateMany only succeeds for the first caller; the rest get
  // count === 0 and bail out cleanly.
  // (Audit fix) `slotBlockedAt: null` in the WHERE is the actual mutex: without
  // it, a second concurrent call still matched `bookingId: null` (the first
  // caller hasn't created its booking yet) and both proceeded — two HOLDs, one
  // orphaned. Now only the first caller flips the null; the rest get count 0.
  // A claim is only held for the seconds this function runs; one older than
  // 10 minutes with still no booking is a crashed/legacy orphan and may be
  // re-claimed (self-heals the pre-fix orphans instead of locking them forever).
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000);
  const claim = await prisma.salesQuotation.updateMany({
    where: {
      id: quotationId,
      bookingId: null,
      supersededById: null,
      // The booking below is built from `q` (total, date, client): an in-place
      // edit that landed after we read it must fail the claim, not be booked
      // at the pre-edit figures. (reviseSalesQuotation, in turn, refuses while
      // this claim is fresh.)
      revisionCount: q.revisionCount,
      status: { in: ["APPROVED", "SENT", "CONVERTED"] },
      OR: [{ slotBlockedAt: null }, { slotBlockedAt: { lt: staleBefore } }],
    },
    data: { slotBlockedAt: new Date() },
  });
  if (claim.count === 0)
    return { success: false, error: "This quotation already has a booked slot or one is being created — refresh and check." };
  // Any failure after this point must release the claim so a retry can proceed.
  const releaseClaim = () =>
    prisma.salesQuotation
      .updateMany({ where: { id: quotationId, bookingId: null }, data: { slotBlockedAt: null } })
      .catch(() => {});

  // A zero/blank grand total would mint a ₹0 (previously ₹1) booking that
  // pollutes revenue — refuse it outright.
  const grandTotal = Number(q.grandTotal) || 0;
  if (grandTotal <= 0) {
    // (Audit fix) release the claim like every other post-claim failure path,
    // or the quotation stays flagged "slot blocked" with no booking.
    await releaseClaim();
    return { success: false, error: "This quotation has no grand total — recompute it before blocking a slot." };
  }

  const dateStr = opts.dateISO || (q.eventDate ? q.eventDate.toISOString().slice(0, 10) : "");
  const date = parseLocalDate(dateStr);
  if (Number.isNaN(date.getTime())) {
    await releaseClaim();
    return { success: false, error: "Select a valid event date." };
  }
  const timeSlot = opts.timeSlot ?? plannerSlotToEnum(q.timeSlot);

  // Pre-check (createBooking re-checks atomically, but this gives a clean message).
  const avail = await checkAvailability(opts.venueId, date, timeSlot);
  if (avail.success && avail.data && !avail.data.available) {
    await releaseClaim();
    return { success: false, error: avail.data.reason || "That slot is already taken." };
  }

  // Resolve a contact: use the linked one, else mint a light contact from the
  // quote. Track whether we minted one so we can roll it back if the booking
  // then fails (otherwise an orphan contact would linger on the quotation).
  let contactId = q.contact?.id ?? null;
  let mintedContactId: string | null = null;
  if (!contactId) {
    // Reuse an existing non-deleted contact matching the quote's email/phone
    // before minting a new one, so we don't spawn duplicate/zombie contacts.
    const email = q.clientEmail?.trim() || null;
    const phone = q.clientPhone?.trim() || null;
    if (email || phone) {
      const existing = await prisma.contact.findFirst({
        where: {
          deletedAt: null,
          OR: [
            ...(email ? [{ email }] : []),
            ...(phone ? [{ phone }] : []),
          ],
        },
        select: { id: true },
      });
      if (existing) {
        contactId = existing.id;
        await prisma.salesQuotation.update({ where: { id: quotationId }, data: { contactId } });
      }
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
        enquirySource: "DIRECT", // staff-entered during quotation conversion
      },
      select: { id: true },
    });
    contactId = created.id;
    mintedContactId = created.id;
    await prisma.salesQuotation.update({ where: { id: quotationId }, data: { contactId } });
  }

  const res = await createBooking({
    eventName: q.occasion ? `${q.occasion} — ${q.clientName ?? "Guest"}` : `Booking for ${q.quoteNumber}`,
    eventType: q.occasion || "Event",
    venueId: opts.venueId,
    contactId,
    date,
    timeSlot,
    guestCount: Math.max(1, q.guestCount || 1),
    totalAmount: grandTotal,
    internalNotes: `Auto-created from quotation ${q.quoteNumber}.`,
  });

  if (!res.success || !res.data) {
    // Roll back a freshly-minted contact so it isn't orphaned on the quote.
    if (mintedContactId) {
      await prisma.salesQuotation.update({ where: { id: quotationId }, data: { contactId: null } }).catch(() => {});
      await prisma.contact.delete({ where: { id: mintedContactId } }).catch(() => {});
    }
    await releaseClaim();
    return { success: false, error: res.error || "Could not create the booking." };
  }
  const bookingId = res.data.id;

  // Link the booking to the quotation. If this fails the HOLD booking would be
  // orphaned (blocking the slot with nothing pointing at it), so cancel it and
  // surface the error rather than leaving a ghost hold.
  // The link and its history entry commit together (a link without the entry,
  // or the reverse, would misreport when the slot was blocked).
  const bookingNumber = res.data.bookingNumber ?? bookingId;
  try {
    await prisma.$transaction([
      prisma.salesQuotation.update({
        where: { id: quotationId },
        // The quote is now converted into a booking.
        data: { bookingId, venueId: opts.venueId, customVenueName: null, slotBlockedAt: new Date(), status: "CONVERTED" },
      }),
      prisma.salesQuotationTransition.create({
        data: {
          quotationId,
          fromStatus: q.status,
          toStatus: "CONVERTED",
          actorId: user.id,
          note: `Slot blocked — ${SLOT_LABEL[timeSlot]} on ${date.toLocaleDateString("en-IN", { timeZone: "UTC" })} (booking ${bookingNumber})`,
        },
      }),
    ]);
  } catch (e) {
    await prisma.booking.update({ where: { id: bookingId }, data: { status: "CANCELLED" } }).catch(() => {});
    await releaseClaim();
    console.error("[BLOCK_SLOT_LINK_ERROR]", e);
    return { success: false, error: "Could not finalize the slot block — please try again." };
  }

  // Vendor payment entries are created now that the slot is held (owner's
  // rule: before this the quote only previews them). Deliberately AFTER the
  // booking commits, in its own transaction: the slot is the customer's and
  // money has usually been taken, so a vendor-catalogue problem (say a package
  // with no vendor price) must not cancel the booking. The sync is idempotent
  // and runs again on every quote edit; a failure is logged and written to the
  // quote's history so Finance can see it.
  try {
    const vendor = await prisma.$transaction(
      (tx) => syncVendorBillsFromQuotation(tx, { quotationId, actorId: user.id }),
      { isolationLevel: "Serializable", maxWait: 10_000, timeout: 30_000 }
    );
    if (vendor.notes?.length) console.info("[BLOCK_SLOT_VENDOR_BILLS]", quotationId, vendor.notes.join(" | "));
  } catch (e) {
    console.error("[BLOCK_SLOT_VENDOR_BILLS_ERROR]", quotationId, e instanceof Error ? e.message : e);
    await prisma.salesQuotationTransition
      .create({
        data: {
          quotationId,
          fromStatus: "CONVERTED",
          toStatus: "CONVERTED",
          actorId: user.id,
          note: "Vendor payment entries could not be created at slot block — they will be created on the next quote edit, or ask Finance to check Vendor Payments.",
        },
      })
      .catch(() => {});
  }

  // Proforma-first flow: if the advance invoice was already raised (and likely
  // paid), attach it to this new booking and auto-confirm if the 20% advance has
  // cleared — so blocking the slot AFTER payment immediately confirms it (+ ops
  // handoff). Best-effort; the HOLD simply stays pending if the advance isn't paid.
  if (q.invoiceId && q.invoiceId !== "__pending__") {
    try {
      await prisma.invoice.update({ where: { id: q.invoiceId }, data: { bookingId } });
      await maybeConfirmBookingOnPayment(q.invoiceId);
    } catch (e) {
      console.error("[BLOCK_SLOT_INVOICE_LINK_ERROR]", e);
    }
  }

  notify({
    userId: user.id,
    type: "BOOKING_CREATED",
    title: "Slot blocked",
    message: `Slot held for ${q.clientName ?? "the customer"} — ${SLOT_LABEL[timeSlot]} on ${date.toLocaleDateString("en-IN", { timeZone: "UTC" })}.`,
    actionUrl: `/bookings/${bookingId}`,
  });

  // Flow quote economics into the pipeline + advance the lead (best-effort).
  await syncLeadFromQuotation(q.leadId, q.grandTotal);

  revalidatePath(`/quotations/${quotationId}`);
  revalidatePath("/payouts/vendor-payments");
  revalidatePath("/availability");
  if (q.leadId) revalidatePath(`/leads/${q.leadId}`);
  return { success: true, data: { bookingId } };
}
