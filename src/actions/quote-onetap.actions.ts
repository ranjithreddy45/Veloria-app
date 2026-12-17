"use server";

// ============================================================
// Quote One-Tap Pay — PUBLIC (no-auth) actions for /q/<token>.
// ------------------------------------------------------------
// Mirrors the security posture of public-hold.actions.ts: the unguessable
// QuoteShareLink.token is the only access control; every action returns ONLY
// payer-safe fields and is IP-rate-limited to blunt slot-squatting / order-spam.
//
// Flow the OneTapPay client drives:
//   1. getPublicQuoteForPay(token)  → payer-safe summary
//   2. getPublicSlotScarcity(token) → live FREE/BUSY + scarcity copy
//   3. startOneTapAdvance(token)    → ensures the proforma, returns {invoiceId, amount}
//   4. (client) createPublicRazorpayOrder → Razorpay checkout → verifyPublicRazorpayPayment
//   5. confirmOneTapAndBlock(token) → blocks the slot + auto-confirms
//
// The heavy lifting (proforma + slot block + auto-confirm) lives in the shared
// helper src/lib/sales/quote-onetap.ts so the gated internal actions are never
// invoked from this public context.
// ============================================================

import { prisma } from "@/lib/prisma";
import { headers } from "next/headers";
import { z } from "zod";
import { clientIpOfHeaders } from "@/lib/hr/geo";
import {
  ensureProformaForShareLink,
  finalizeOneTapBlock,
  computeAdvanceAmount,
  publicSlotScarcity,
  isOutsideVenueQuote,
  OUTSIDE_VENUE_PAY_ERROR,
} from "@/lib/sales/quote-onetap";
import { SLOT_LABEL, plannerSlotToEnum } from "@/lib/sales/slot";
import {
  resolveQuotationResult,
  type PrimaryQuotationForView,
} from "@/lib/quote-radar/build-public-view";
import type { QuotationResult } from "@/lib/sales/quotation-calc";
// The single typed contract between this public action and the /q page + its
// components. Returning these exact shapes keeps the page render in lockstep.
import type {
  PublicQuoteView,
  PublicSlotScarcity,
} from "@/app/(public)/q/[token]/_components/public-quote-types";

type Result<T> = { success: true; data: T } | { success: false; error: string };

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

// ------------------------------------------------------------
// Per-instance IP rate limiter (mirrors public-hold.actions.ts). Best-effort.
// ------------------------------------------------------------
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const ipHits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_LIMIT) {
    ipHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  ipHits.set(ip, hits);
  return false;
}

async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    return clientIpOfHeaders(h) || "unknown";
  } catch {
    return "unknown";
  }
}

/** Format a @db.Date (UTC-midnight) to YYYY-MM-DD without TZ drift. */
function toUTCDateISO(d: Date | null): string | null {
  if (!d) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function isInvoicePaid(invoiceId: string | null): Promise<boolean> {
  if (!invoiceId || invoiceId === "__pending__") return false;
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { status: true, balanceDue: true },
  });
  return !!inv && (inv.status === "PAID" || Number(inv.balanceDue) <= 0);
}

// ============================================================
// getPublicQuoteForPay — payer-safe summary (no internal data).
// ============================================================
export interface PublicQuoteForPay {
  token: string;
  clientFirstName: string;
  occasion: string | null;
  eventDateISO: string | null;
  slotLabel: string | null;
  guestCount: number | null;
  grandTotal: number;
  advanceAmount: number | null;
  payInvoiceId: string | null;
  venueId: string | null;
  status: "ACTIVE" | "REVOKED" | "EXPIRED";
  paid: boolean;
  blocked: boolean;
  showSocialProof: boolean;
  currency: string;
}

export async function getPublicQuoteForPay(token: string): Promise<Result<PublicQuoteView>> {
  try {
    if (!tokenSchema.safeParse(token).success)
      return { success: false, error: "This link is not valid." };

    const link = await prisma.quoteShareLink.findUnique({
      where: { token },
      select: {
        token: true,
        status: true,
        clientName: true,
        occasion: true,
        eventDate: true,
        timeSlot: true,
        grandTotal: true,
        currency: true,
        venueId: true,
        payInvoiceId: true,
        showSocialProof: true,
        expiresAt: true,
        primaryQuotationId: true,
        // Good-Better-Best links carry one QuoteTier row per priced option.
        tiers: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            quotationId: true,
            displayName: true,
            order: true,
            grandTotal: true,
            isRecommended: true,
            isSelected: true,
          },
        },
      },
    });
    if (!link) return { success: false, error: "This link is not valid." };

    const expired = !!link.expiresAt && link.expiresAt.getTime() < Date.now();
    if (link.status !== "ACTIVE" || expired)
      return { success: false, error: "This quote link has expired or is no longer available." };

    // Guest count + advance + booked-state from the frozen snapshot (price is
    // never recomputed). One read covers all three.
    let advanceAmount: number | null = null;
    let blocked = false;
    let guestCount: number | null = null;
    let result: QuotationResult | null = null;
    let notes: string | null = null;
    // An outside venue typed on the quote (customer-facing, safe to show).
    let outsideVenueName: string | null = null;
    if (link.primaryQuotationId) {
      const q = await prisma.salesQuotation.findUnique({
        where: { id: link.primaryQuotationId },
        select: {
          guestCount: true,
          inputsJson: true,
          outputsJson: true,
          bookingId: true,
          notes: true,
          venueId: true,
          customVenueName: true,
        },
      });
      if (q) {
        result = resolveQuotationResult(q as PrimaryQuotationForView);
        advanceAmount = result?.paymentSchedule?.[0]?.amount ?? null;
        // "blocked" = the quotation already has a HOLD/CONFIRMED booking.
        blocked = !!q.bookingId;
        guestCount = q.guestCount ?? null;
        // Rep's customer-facing notes/details — surfaced on the public quote.
        notes = q.notes?.trim() || null;
        if (!q.venueId && !link.venueId) outsideVenueName = q.customVenueName?.trim() || null;
      }
    }

    // Public-safe venue name (never the internal id) so the client can confirm
    // the quote is for the right hall. Best-effort — a lookup miss just omits it.
    let venueName: string | null = null;
    if (link.venueId) {
      const v = await prisma.venue.findUnique({
        where: { id: link.venueId },
        select: { name: true },
      });
      venueName = v?.name ?? null;
    }
    if (!venueName && outsideVenueName) venueName = outsideVenueName;
    // Prefer the actual first installment amount when an invoice already exists.
    if (link.payInvoiceId && link.payInvoiceId !== "__pending__") {
      const fromInvoice = await computeAdvanceAmount(link.payInvoiceId);
      if (fromInvoice > 0) advanceAmount = fromInvoice;
    }

    const paid = await isInvoicePaid(link.payInvoiceId);

    const firstName = (link.clientName ?? "").trim().split(/\s+/)[0] || "there";
    const slotLabel = link.timeSlot ? SLOT_LABEL[plannerSlotToEnum(link.timeSlot)] : null;

    // Single-tier link: project the frozen result into ONE Good-Better-Best tier
    // (multi-tier links are served by the tiers feature; this public payload
    // always carries at least one). Price comes ONLY from the frozen snapshot.
    const headlineTotal = result ? result.grandTotal : Number(link.grandTotal);

    // Good-Better-Best link: show every published option side by side, each
    // priced from its OWN frozen snapshot (selectTier invoices that same
    // snapshot). This page used to project only the headline quote, so a
    // published tier link showed the customer a single option.
    if (link.tiers.length > 1) {
      const tierQuotes = await prisma.salesQuotation.findMany({
        where: { id: { in: link.tiers.map((t) => t.quotationId) } },
        select: { id: true, inputsJson: true, outputsJson: true },
      });
      const byId = new Map(tierQuotes.map((q) => [q.id, q]));
      const settled = paid || blocked;
      const chosen = link.tiers.find((t) => t.isSelected);
      // Once the advance is paid (or the slot blocked) only the chosen option is
      // shown, as secured. Before that, a selection is just the last option the
      // customer started paying for, not a secured date.
      const shown = settled && chosen ? [chosen] : link.tiers;
      const tiers: PublicQuoteView["tiers"] = [];
      for (const t of shown) {
        const r = resolveQuotationResult((byId.get(t.quotationId) ?? null) as PrimaryQuotationForView | null);
        const total = r ? r.grandTotal : Number(t.grandTotal);
        let advance = r?.paymentSchedule?.[0]?.amount ?? null;
        if (t.quotationId === link.primaryQuotationId && link.payInvoiceId && link.payInvoiceId !== "__pending__") {
          const fromInvoice = await computeAdvanceAmount(link.payInvoiceId);
          if (fromInvoice > 0) advance = fromInvoice;
        }
        tiers.push({
          id: t.id,
          quotationId: t.quotationId,
          displayName: t.displayName,
          order: t.order,
          grandTotal: total,
          advanceAmount: advance ?? Math.round(total * 0.2),
          isRecommended: t.isRecommended,
          isSelected: settled && t.isSelected,
          lines: r ? r.lines.map((l) => ({ sl: l.sl, particulars: l.particulars, plan: l.plan, amount: l.amount })) : [],
          subtotal: r ? r.subtotal : total,
          discountAmount: r ? r.discountAmount : 0,
          tax: r ? r.tax : 0,
          paymentSchedule: r
            ? r.paymentSchedule.map((p) => ({ label: p.label, pct: p.pct, amount: p.amount, dueHint: p.dueHint }))
            : [],
        });
      }
      const headline = tiers.find((t) => t.isRecommended) ?? tiers[0];
      return {
        success: true,
        data: {
          token: link.token,
          clientFirstName: firstName,
          occasion: link.occasion,
          eventDate: toUTCDateISO(link.eventDate),
          slotLabel,
          currency: link.currency || "INR",
          grandTotal: headline?.grandTotal ?? headlineTotal,
          tiers,
          showSocialProof: link.showSocialProof,
          paid,
          blocked,
          eventType: link.occasion,
          venueId: link.venueId,
          guestCount,
          venueName,
          notes,
          needsDateConfirmation: !link.venueId || !link.eventDate,
          outsideVenue: !!outsideVenueName,
        },
      };
    }

    const tier: PublicQuoteView["tiers"][number] = {
      id: link.primaryQuotationId ?? link.token,
      quotationId: link.primaryQuotationId ?? "",
      displayName: link.occasion ? `${link.occasion} package` : "Your package",
      order: 0,
      grandTotal: headlineTotal,
      advanceAmount: advanceAmount ?? Math.round(headlineTotal * 0.2),
      isRecommended: true,
      isSelected: false,
      lines: result
        ? result.lines.map((l) => ({ sl: l.sl, particulars: l.particulars, plan: l.plan, amount: l.amount }))
        : [],
      subtotal: result ? result.subtotal : headlineTotal,
      discountAmount: result ? result.discountAmount : 0,
      tax: result ? result.tax : 0,
      paymentSchedule: result
        ? result.paymentSchedule.map((p) => ({ label: p.label, pct: p.pct, amount: p.amount, dueHint: p.dueHint }))
        : [],
    };

    return {
      success: true,
      data: {
        token: link.token,
        clientFirstName: firstName,
        occasion: link.occasion,
        eventDate: toUTCDateISO(link.eventDate),
        slotLabel,
        currency: link.currency || "INR",
        grandTotal: headlineTotal,
        tiers: [tier],
        showSocialProof: link.showSocialProof,
        paid,
        blocked,
        eventType: link.occasion,
        venueId: link.venueId,
        guestCount,
        venueName,
        notes,
        needsDateConfirmation: !link.venueId || !link.eventDate,
        outsideVenue: !!outsideVenueName,
      },
    };
  } catch (e) {
    console.error("[GET_PUBLIC_QUOTE_FOR_PAY_ERROR]", e);
    return { success: false, error: "We couldn't load this quote. Please try again." };
  }
}

// ============================================================
// getPublicSlotScarcity — live FREE/BUSY + scarcity copy (zero identities).
// ============================================================
export async function getPublicSlotScarcity(token: string): Promise<Result<PublicSlotScarcity>> {
  try {
    if (!tokenSchema.safeParse(token).success)
      return { success: false, error: "This link is not valid." };

    const link = await prisma.quoteShareLink.findUnique({
      where: { token },
      select: { status: true, venueId: true, eventDate: true, timeSlot: true, expiresAt: true },
    });
    if (!link) return { success: false, error: "This link is not valid." };
    const expired = !!link.expiresAt && link.expiresAt.getTime() < Date.now();
    if (link.status !== "ACTIVE" || expired)
      return { success: false, error: "This quote link is no longer available." };
    // No hall or no event date on the quote: there is no slot to check. This
    // used to answer "slot not free", so the customer saw a disabled "This slot
    // was just taken" button. Report it as unavailable instead; the page asks
    // the customer to confirm their date with us (needsDateConfirmation).
    if (!link.venueId || !link.eventDate)
      return { success: false, error: "The date for this quote isn't fixed yet." };

    const cells = await publicSlotScarcity(link.venueId, link.eventDate);
    // Partial slots only (FULL_DAY is a different sell unit) drive scarcity copy.
    const partials = cells.filter((c) => c.slot !== "FULL_DAY");
    const freePartials = partials.filter((c) => c.free);

    let scarcityMessage: string | null = null;
    if (freePartials.length === 1) {
      scarcityMessage = `Only ${freePartials[0].label} left for this date — book now`;
    } else if (freePartials.length === 0) {
      scarcityMessage = "This date is almost fully booked — talk to us about alternatives";
    } else if (freePartials.length === 2) {
      scarcityMessage = "Filling up — only a couple of slots left for this date";
    }

    // Is the quote's OWN slot still free? Drives the "your date is still open"
    // reassurance vs the urgency banner. FULL_DAY links fall back to "any partial".
    const ownSlot = link.timeSlot ? plannerSlotToEnum(link.timeSlot) : null;
    const selectedSlotFree = ownSlot
      ? (cells.find((c) => c.slot === ownSlot)?.free ?? false)
      : freePartials.length > 0;

    return {
      success: true,
      data: {
        chips: cells.map((c) => ({ slot: c.slot, slotLabel: c.label, free: c.free })),
        message: scarcityMessage,
        selectedSlotFree,
      },
    };
  } catch (e) {
    console.error("[GET_PUBLIC_SLOT_SCARCITY_ERROR]", e);
    return { success: false, error: "Could not load availability." };
  }
}

// ============================================================
// startOneTapAdvance — ensure the proforma, return {invoiceId, amount}.
// ============================================================
export async function startOneTapAdvance(
  token: string
): Promise<Result<{ invoiceId: string; amount: number }>> {
  try {
    if (!tokenSchema.safeParse(token).success)
      return { success: false, error: "This link is not valid." };

    const ip = await clientIp();
    if (rateLimited(ip))
      return { success: false, error: "Too many requests. Please try again in a little while." };

    const link = await prisma.quoteShareLink.findUnique({
      where: { token },
      select: {
        id: true,
        status: true,
        payInvoiceId: true,
        expiresAt: true,
        venueId: true,
        eventDate: true,
        primaryQuotationId: true,
      },
    });
    if (!link) return { success: false, error: "This link is not valid." };
    const expired = !!link.expiresAt && link.expiresAt.getTime() < Date.now();
    if (link.status !== "ACTIVE" || expired)
      return { success: false, error: "This quote link has expired or is no longer available." };
    // The chosen quote may be for a venue outside our halls (a tier link keeps
    // the headline tier's hall): no online advance, there is no slot to block.
    if (await isOutsideVenueQuote(link.primaryQuotationId))
      return { success: false, error: OUTSIDE_VENUE_PAY_ERROR };
    // Never take an advance that can't block anything: the slot block after
    // payment needs a hall and a date (finalizeOneTapBlock refuses without them).
    if (!link.venueId || !link.eventDate)
      return {
        success: false,
        error: "Your hall and date aren't confirmed on this quote yet. Please contact us to confirm them before paying.",
      };

    // Already paid → nothing to start.
    if (await isInvoicePaid(link.payInvoiceId))
      return { success: false, error: "This date is already secured." };

    // Idempotent: reuse an existing invoice, else mint the proforma (system actor).
    const proforma = await ensureProformaForShareLink(link.id);
    if (!proforma.success) return { success: false, error: proforma.error };

    const amount = proforma.data.advanceAmount > 0
      ? proforma.data.advanceAmount
      : await computeAdvanceAmount(proforma.data.invoiceId);
    if (!(amount >= 1))
      return { success: false, error: "Could not work out the booking advance. Please contact us." };

    return { success: true, data: { invoiceId: proforma.data.invoiceId, amount } };
  } catch (e) {
    console.error("[START_ONE_TAP_ADVANCE_ERROR]", e);
    return { success: false, error: "Could not start your payment. Please try again." };
  }
}

// ============================================================
// confirmOneTapAndBlock — after capture, block the slot + auto-confirm.
// Razorpay may fire both the client handler AND a webhook; the underlying
// applyCapture + maybeConfirm + slot block are all idempotent, so a double call
// is safe and returns the same booking.
// ============================================================
export async function confirmOneTapAndBlock(
  token: string
): Promise<Result<{ bookingId: string; secured: boolean; slotTaken?: boolean }>> {
  try {
    if (!tokenSchema.safeParse(token).success)
      return { success: false, error: "This link is not valid." };

    // C2: NEVER rate-limit this endpoint. It runs strictly AFTER the customer's
    // money has been captured, and finalizeOneTapBlock is idempotent (safe to
    // re-run). Blocking a payer here would take their money and refuse to secure
    // the date — the exact failure this must avoid. The pre-payment limiter lives
    // on startOneTapAdvance, which is enough to blunt slot-squatting / order-spam.
    const link = await prisma.quoteShareLink.findUnique({
      where: { token },
      select: { id: true, status: true, payInvoiceId: true },
    });
    if (!link) return { success: false, error: "This link is not valid." };
    // A REVOKED/EXPIRED link must not be finalizable, but if the customer
    // already paid we should still try to secure the slot (don't strand a payer).
    const paid = await isInvoicePaid(link.payInvoiceId);
    if (link.status !== "ACTIVE" && !paid)
      return { success: false, error: "This quote link is no longer available." };

    const res = await finalizeOneTapBlock(link.id);
    if (!res.success) {
      // The "pay-then-lose" race: the advance is already captured but the slot
      // was just grabbed. Surface a graceful message; ops will reconcile.
      if (res.error === "SLOT_TAKEN") {
        return {
          success: true,
          data: {
            bookingId: "",
            secured: false,
            slotTaken: true,
          },
        };
      }
      return { success: false, error: res.error };
    }
    if (res.data.outsideVenue) return { success: true, data: { bookingId: "", secured: false } };
    return { success: true, data: { bookingId: res.data.bookingId, secured: true } };
  } catch (e) {
    console.error("[CONFIRM_ONE_TAP_AND_BLOCK_ERROR]", e);
    return { success: false, error: "Payment received — we'll confirm your date shortly." };
  }
}
