"use server";

// ============================================================
// Edit an approved / sent / booked quotation IN PLACE.
// ------------------------------------------------------------
// Owner's rule: Sales Head, Admin and Finance (quotes:revise) change the SAME
// quote with a reason — no re-approval, no second copy — so an event never
// shows two live quotes. Every edit:
//   1. re-prices the quote on the server with the same engine, catalogue
//      checks (min pax, discount caps) and frozen GST rate as approval;
//   2. freezes the vendor cost on new / switched package lines (internal
//      only) — a line that is still the same line keeps its frozen vendor
//      terms and its agreed customer price (keepFrozenLineTerms);
//   3. in ONE Serializable transaction updates the quote, writes a
//      SalesQuotationRevision row, syncs the linked invoice (refusing the
//      whole edit when the invoice can't take it, e.g. the new total is below
//      what the customer already paid) and, for a booked quote, refreshes the
//      vendor payment entries.
// A booked quote's date, hall and slot belong to the booking: move the booking
// instead. Sales reps (no quotes:revise) still edit drafts only.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { hasPermission } from "@/lib/permissions";
import { quotationInScope, venueInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { OUT_OF_SCOPE_VENUE } from "@/lib/crm-venue-sales/guards";
import {
  OUTSIDE_VENUE_SCOPED,
  customVenueNeedsRateError,
  nextVenueFields,
  outsideVenueTax,
  quoteHallLabel,
} from "@/lib/sales/custom-venue";
import { notify } from "@/lib/notify";
import { logActivity } from "@/lib/activity-logger";
import { updateDeal } from "@/actions/pipeline.actions";
import { validatePackageLinesAgainstCatalog } from "@/actions/quote-packages.actions";
import {
  computeQuotation,
  quotationResultFor,
  validateQuotationInput,
  type QuotationInput,
  type QuotationResult,
} from "@/lib/sales/quotation-calc";
import {
  freezeVendorCosts,
  headline,
  packageDiscountCaps,
  resolveQuoteTax,
  type QuotationMeta,
} from "@/lib/sales/quote-pricing";
import {
  MIN_REVISION_REASON_LENGTH,
  REVISABLE_QUOTE_STATUSES,
  bookedFieldChanges,
  buildChangeSummary,
  joinWords,
  keepFrozenLineTerms,
  keptPriceFloorErrors,
  stripVendorCosts,
} from "@/lib/sales/quote-revision";
import { syncInvoiceFromQuotation } from "@/lib/finance/quote-invoice-sync";
import { syncVendorBillsFromQuotation } from "@/lib/finance/vendor-payables";

type Result<T> = { success: true; data: T } | { success: false; error: string; code?: number };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; name?: string | null; role?: string };
}

function can(role: string | undefined, perm: string) {
  return !!role && hasPermission(role, perm);
}

/** Thrown inside the transaction to abort it with a plain-English message. */
class RevisionAbort extends Error {}

function isSerializationFailure(e: unknown): boolean {
  const code = !!e && typeof e === "object" ? (e as { code?: string }).code : undefined;
  return code === "P2034";
}

export interface ReviseQuotationResult {
  revisionNo: number;
  grandTotal: number;
  changeSummary: string;
  invoiceSyncStatus: string;
  invoiceSyncNote: string;
  /**
   * Plain-English notes from refreshing the vendor payment entries (booked
   * quotes). Empty for users without payouts:read — the notes carry vendor cost.
   */
  vendorNotes: string[];
}

/**
 * Edit an APPROVED / SENT / CONVERTED quotation in place.
 * `input` and `meta` are what the quote editor holds; nothing in them is
 * trusted for money — the server re-prices everything.
 */
export async function reviseSalesQuotation(
  id: string,
  input: QuotationInput,
  reason: string,
  meta: QuotationMeta = {}
): Promise<Result<ReviseQuotationResult>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:revise"))
    return { success: false, error: "Only a sales head, an admin or Finance can edit an approved quote." };

  const why = (reason ?? "").trim();
  if (why.length < MIN_REVISION_REASON_LENGTH)
    return { success: false, error: "Write a short reason for the change (at least 5 characters)." };
  if (why.length > 2000) return { success: false, error: "Keep the reason under 2,000 characters." };

  const row = await prisma.salesQuotation.findUnique({
    where: { id },
    include: { venue: { select: { name: true } } },
  });
  if (!row) return { success: false, error: "Quotation not found." };
  // CRM venue scope (quotes:revise is not a CRM permission today; kept fail-closed
  // should it ever be granted): only its own quotes, never moved to another venue.
  const scope = await venueScopeFor(user);
  if (scope.scoped) {
    if (!(await quotationInScope(scope, row.id))) return { success: false, error: "Quotation not found." };
    const nextVenue = meta.venueId !== undefined ? meta.venueId : row.venueId;
    if (!venueInScope(scope, nextVenue)) return { success: false, error: OUT_OF_SCOPE_VENUE };
  }
  if (row.supersededById) {
    const newer = await prisma.salesQuotation.findUnique({
      where: { id: row.supersededById },
      select: { quoteNumber: true },
    });
    return {
      success: false,
      error: `This quote was replaced by a newer version${newer ? ` (${newer.quoteNumber})` : ""}. Edit the latest version instead.`,
      code: 409,
    };
  }
  if (!REVISABLE_QUOTE_STATUSES.has(row.status)) {
    const error =
      row.status === "DRAFT"
        ? "This quote is still a draft — edit it directly on the quote page."
        : row.status === "PENDING_APPROVAL"
          ? "This quote is waiting for approval. Approve it or return it for changes first."
          : "A rejected quote can't be edited.";
    return { success: false, error, code: 409 };
  }
  if (row.invoiceId === "__pending__")
    return { success: false, error: "An invoice is being raised from this quote right now. Try again in a minute.", code: 409 };
  // blockSlotFromQuotation claims the quote (slotBlockedAt) and then builds the
  // booking from the figures it read; editing in that window would book the
  // old total / date. Same 10-minute staleness rule the slot block uses.
  if (!row.bookingId && row.slotBlockedAt && row.slotBlockedAt.getTime() > Date.now() - 10 * 60 * 1000)
    return { success: false, error: "The slot for this quote is being blocked right now. Try again in a minute.", code: 409 };

  const errs = validateQuotationInput(input);
  if (errs.length) return { success: false, error: errs.join(" ") };

  // Where the event happens. The lead / customer link is not editable here.
  // Our hall or an outside venue typed by hand — never both.
  const place = nextVenueFields(meta, row);
  const venueId = place.venueId;
  const customVenueName = place.customVenueName;
  const storedCustomVenue = row.venueId ? null : row.customVenueName ?? null;
  if (scope.scoped && customVenueName && customVenueName !== storedCustomVenue)
    return { success: false, error: OUTSIDE_VENUE_SCOPED };
  // A booked slot is at one of our halls; the quote can't be moved to an
  // outside venue (bookedFieldChanges below only sees venueId).
  if (row.bookingId && customVenueName !== storedCustomVenue)
    return {
      success: false,
      error: "This quote's slot is booked, so its venue can't be changed here. Move the booking instead, then edit the quote for anything else.",
    };
  const eventDate = meta.eventDate !== undefined ? meta.eventDate || null : row.eventDate;
  const timeSlot = meta.timeSlot !== undefined ? meta.timeSlot?.trim() || null : row.timeSlot;
  if (row.bookingId) {
    const moved = bookedFieldChanges(
      { eventDate: row.eventDate, venueId: row.venueId, timeSlot: row.timeSlot },
      { eventDate, venueId, timeSlot }
    );
    if (moved.length)
      return {
        success: false,
        error: `This quote's slot is booked, so its ${joinWords(moved)} can't be changed here. Move the booking instead, then edit the quote for anything else.`,
      };
  }

  const storedInput = row.inputsJson as unknown as QuotationInput;

  // Same authoritative pricing as approval: catalogue-checked package lines
  // (min pax, discount caps, hall scope), then the vendor cost frozen.
  // A line that will keep its agreed price (keepFrozenLineTerms) has its
  // discount capped against THAT price below, exactly as at approval — so the
  // catalogue check sees it undiscounted (it still checks availability, hall,
  // quantity and min pax). Capping it against today's catalogue price instead
  // would refuse an unrelated edit once the catalogue rose (a % discount on the
  // higher price can pass a rupee cap the agreed price never broke).
  const pkgInput = Array.isArray(input.packageLines) ? input.packageLines.filter((p) => p && p.vendorPackageId) : null;
  const keepsPrice = new Set(
    pkgInput ? keepFrozenLineTerms(pkgInput, storedInput?.packageLines).keptPriceIndexes : []
  );
  const { errors: pkgErrs, lines: checkedLines } = await validatePackageLinesAgainstCatalog(
    pkgInput
      ? pkgInput.map((l, i) => (keepsPrice.has(i) ? { ...l, discountType: undefined, discountValue: undefined } : l))
      : input.packageLines,
    venueId
  );
  if (pkgErrs.length) return { success: false, error: pkgErrs.join(" ") };
  // No errors → the catalogue check returned one line per input line, in order.
  if (pkgInput && checkedLines.length !== pkgInput.length)
    return { success: false, error: "Some package lines couldn't be checked against the catalogue. Refresh and try again." };
  const safeLines = pkgInput
    ? checkedLines.map((l, i) =>
        keepsPrice.has(i) ? { ...l, discountType: pkgInput[i].discountType, discountValue: pkgInput[i].discountValue } : l
      )
    : checkedLines;
  // The GST rate is decided below from the quote / property, never the form:
  // left in, a forged `taxRate: 0` would survive whenever the property has no
  // rate of its own.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { taxRate: _clientTaxRate, ...cleanInput } = stripVendorCosts(input);
  let withLines: QuotationInput = cleanInput;
  if (cleanInput.packageLines) {
    // A line that is still the same line (same stable key as the vendor
    // payables, same package) keeps what was agreed: its frozen vendor / cost —
    // so an unrelated edit can't re-price accrued vendor bills or move them to
    // another vendor — and, with no revised price, its stored customer
    // unitPrice instead of today's catalogue rate. Catalogue values only for
    // new lines, switched packages and legacy lines never frozen.
    const kept = keepFrozenLineTerms((await freezeVendorCosts(safeLines)) ?? [], storedInput?.packageLines);
    // A line that keeps its agreed price has its discount capped against that
    // price (the catalogue check above saw it undiscounted). keepsPrice and
    // keptPriceIndexes match (the catalogue check keeps ids, packages and the
    // revised-price rule); the union makes sure no discount goes unchecked.
    const discounted = Array.from(new Set([...kept.keptPriceIndexes, ...keepsPrice]))
      .sort((a, b) => a - b)
      .filter((i) => (kept.lines[i]?.discountValue ?? 0) > 0);
    if (discounted.length) {
      const caps = await packageDiscountCaps(discounted.map((i) => kept.lines[i].vendorPackageId));
      const floorErrs = keptPriceFloorErrors(kept.lines, discounted, caps);
      if (floorErrs.length) return { success: false, error: floorErrs.join(" ") };
    }
    withLines = { ...cleanInput, packageLines: kept.lines };
  }

  // GST: the rate frozen on the quote stays unless the hall or the chosen rate
  // changes. A property with several rates still has to have one picked.
  // The rate the customer was actually quoted. A quote approved before
  // property rates existed carries no taxRate in its input — its frozen output
  // (5% fallback) is the rate it went out at, and an unrelated edit must not
  // silently re-price it at whatever the property charges today.
  const frozenOutputs = row.outputsJson as unknown as QuotationResult | null;
  const frozenRate =
    storedInput?.taxRate != null
      ? storedInput.taxRate
      : typeof frozenOutputs?.taxRate === "number" && Number.isFinite(frozenOutputs.taxRate)
        ? frozenOutputs.taxRate
        : undefined;
  const requestedSlab = meta.taxSlabId !== undefined ? meta.taxSlabId || null : row.taxSlabId;
  const wasOutside = !row.venueId && !!row.customVenueName;
  const sameTaxBasis = venueId === row.venueId && requestedSlab === row.taxSlabId && !!customVenueName === wasOutside;
  let taxRate: number | undefined;
  let taxSlabId: string | null = row.taxSlabId;
  if (customVenueName) {
    // An outside venue: the rep's chosen rate. Kept from the quote while it
    // stays outside and no new rate is sent; required when it becomes outside.
    const chosen =
      meta.customTaxRate !== undefined && meta.customTaxRate !== null
        ? outsideVenueTax(meta.customTaxRate).taxRate
        : wasOutside
          ? frozenRate ?? null
          : null;
    if (chosen == null)
      return { success: false, error: customVenueNeedsRateError(customVenueName, "saving") };
    taxRate = chosen;
    taxSlabId = null;
  } else if (sameTaxBasis && frozenRate != null) {
    taxRate = frozenRate;
  } else {
    const tax = await resolveQuoteTax(venueId, requestedSlab);
    if (tax.mustAsk) {
      const names = tax.options.map((o) => `${o.name} (${o.total}%)`).join(" or ");
      return { success: false, error: `This property charges more than one GST rate. Choose ${names} before saving.` };
    }
    taxSlabId = tax.taxSlabId;
    taxRate = tax.taxRate ?? (venueId === row.venueId ? frozenRate : undefined);
  }
  const finalInput: QuotationInput = taxRate != null ? { ...withLines, taxRate } : withLines;
  const out: QuotationResult = computeQuotation(finalInput);
  if (!(out.grandTotal > 0)) return { success: false, error: "The edited quote comes to ₹0. Add at least one priced line." };

  const mergedMeta: QuotationMeta = {
    clientName: meta.clientName ?? row.clientName ?? undefined,
    clientPhone: meta.clientPhone ?? row.clientPhone ?? undefined,
    clientEmail: meta.clientEmail ?? row.clientEmail ?? undefined,
    clientAddress: meta.clientAddress ?? row.clientAddress ?? undefined,
    occasion: meta.occasion ?? row.occasion ?? undefined,
    eventDate,
    timeSlot: timeSlot ?? undefined,
    notes: meta.notes ?? row.notes ?? undefined,
  };
  const head = headline(finalInput, mergedMeta);

  const venueName =
    venueId === row.venueId && venueId
      ? row.venue?.name ?? null
      : venueId
        ? (await prisma.venue.findUnique({ where: { id: venueId }, select: { name: true } }))?.name ?? null
        : customVenueName;

  const beforeResult = quotationResultFor({
    status: row.status,
    outputsJson: row.outputsJson as unknown as QuotationResult | null,
    inputsJson: storedInput,
  });
  const beforeMeta = {
    clientName: row.clientName,
    clientPhone: row.clientPhone,
    clientEmail: row.clientEmail,
    clientAddress: row.clientAddress,
    occasion: row.occasion,
    eventDate: row.eventDate,
    timeSlot: row.timeSlot,
    venueName: quoteHallLabel(row),
    notes: row.notes,
  };
  const afterMeta = {
    clientName: head.clientName,
    clientPhone: head.clientPhone,
    clientEmail: head.clientEmail,
    clientAddress: head.clientAddress,
    occasion: head.occasion,
    eventDate: head.eventDate,
    timeSlot: head.timeSlot,
    venueName,
    notes: head.notes,
  };
  const changeSummary = buildChangeSummary(
    { input: storedInput, result: beforeResult, meta: beforeMeta },
    { input: finalInput, result: out, meta: afterMeta }
  );
  if (!changeSummary) return { success: false, error: "Nothing has changed. Edit the quote before saving." };

  const grandTotalBefore = Number(row.grandTotal);
  const snapshot = (input_: QuotationInput, result: QuotationResult, m: Record<string, unknown>, extra: Record<string, unknown>) =>
    JSON.parse(JSON.stringify({ input: input_, output: result, meta: m, ...extra })) as Prisma.InputJsonValue;
  const beforeJson = snapshot(storedInput, beforeResult, beforeMeta, {
    venueId: row.venueId,
    customVenueName: row.customVenueName,
    taxSlabId: row.taxSlabId,
  });
  const afterJson = snapshot(finalInput, out, afterMeta, { venueId, customVenueName, taxSlabId });

  let attempt = 0;
  for (;;) {
    try {
      const data = await prisma.$transaction(
        async (tx) => {
          // Optimistic guard: the quote must still be the one we priced against
          // (same status, same revision count, still not superseded) and its
          // invoice link must not have moved — a proforma claimed ("being
          // raised") after we read the quote would otherwise be built from the
          // old figures while this edit's invoice sync found nothing to update.
          const { count } = await tx.salesQuotation.updateMany({
            where: {
              id,
              status: row.status,
              revisionCount: row.revisionCount,
              supersededById: null,
              invoiceId: row.invoiceId,
              // ...and no slot block may have started since we read it.
              slotBlockedAt: row.slotBlockedAt,
            },
            data: {
              inputsJson: finalInput as unknown as Prisma.InputJsonValue,
              outputsJson: out as unknown as Prisma.InputJsonValue,
              venueId,
              customVenueName,
              taxSlabId,
              ...head,
              revisionCount: { increment: 1 },
              lastRevisedAt: new Date(),
            },
          });
          if (count === 0)
            throw new RevisionAbort("Someone else changed this quote while you were editing. Refresh and try again.");
          const revisionNo = row.revisionCount + 1;

          // The invoice follows the quote. BLOCKED (e.g. the new total is below
          // what the customer has already paid) cancels the whole edit.
          const sync = await syncInvoiceFromQuotation(tx, { quotationId: id, revisionNo, actorId: user.id });
          if (sync.status === "BLOCKED") throw new RevisionAbort(sync.note || "The linked invoice can't take this change.");

          await tx.salesQuotationRevision.create({
            data: {
              quotationId: id,
              revisionNo,
              reason: why,
              editedById: user.id,
              statusAtEdit: row.status,
              beforeJson,
              afterJson,
              grandTotalBefore: new Prisma.Decimal(grandTotalBefore),
              grandTotalAfter: new Prisma.Decimal(out.grandTotal),
              guestsBefore: row.guestCount,
              guestsAfter: head.guestCount,
              changeSummary,
              invoiceSyncStatus: sync.status,
              invoiceSyncNote: sync.note,
            },
          });

          // Booked: the vendor payment entries follow the new lines / costs.
          // The notes quote vendor amounts ("₹90,000 → ₹1,00,000"), which only
          // Finance / Admin (payouts:read) may see — a Sales Head can revise
          // but must not get vendor cost back in the response.
          let vendorNotes: string[] = [];
          if (row.status === "CONVERTED") {
            const v = await syncVendorBillsFromQuotation(tx, { quotationId: id, actorId: user.id });
            vendorNotes = can(user.role, "payouts:read") ? v.notes ?? [] : [];
          }

          // The customer's live link shows the quote's frozen snapshot; keep
          // its denormalised headline (WhatsApp caption, reminders) in step.
          await tx.quoteShareLink.updateMany({
            where: { primaryQuotationId: id, status: "ACTIVE" },
            data: {
              grandTotal: new Prisma.Decimal(out.grandTotal),
              clientName: head.clientName,
              clientPhone: head.clientPhone,
              occasion: head.occasion,
              eventDate: head.eventDate,
              timeSlot: head.timeSlot,
              venueId,
            },
          });
          await tx.quoteTier.updateMany({
            where: { quotationId: id, shareLink: { status: "ACTIVE" } },
            data: { grandTotal: new Prisma.Decimal(out.grandTotal) },
          });

          await tx.salesQuotationTransition.create({
            data: {
              quotationId: id,
              fromStatus: row.status,
              toStatus: row.status,
              actorId: user.id,
              note: `Edited (revision ${revisionNo}): ${why}`,
            },
          });

          return {
            revisionNo,
            grandTotal: out.grandTotal,
            changeSummary,
            invoiceSyncStatus: sync.status,
            invoiceSyncNote: sync.note,
            vendorNotes,
          } satisfies ReviseQuotationResult;
        },
        { isolationLevel: "Serializable", maxWait: 10_000, timeout: 30_000 }
      );

      logActivity({
        userId: user.id,
        action: "QUOTATION_REVISED",
        entityType: "SalesQuotation",
        entityId: id,
        changes: {
          revisionNo: data.revisionNo,
          reason: why,
          summary: changeSummary,
          grandTotalBefore,
          grandTotalAfter: out.grandTotal,
          invoiceSync: data.invoiceSyncStatus,
        },
      });

      // Tell the rep who raised it (best-effort).
      if (row.createdById && row.createdById !== user.id) {
        notify({
          userId: row.createdById,
          type: "SYSTEM",
          title: "Quotation edited",
          message: `${row.quoteNumber} was edited by ${user.name ?? "a manager"}: ${changeSummary}`,
          actionUrl: `/quotations/${id}`,
        });
      }

      // The lead's deal mirrors the quote value (best-effort, never fails the edit).
      if (row.leadId) {
        try {
          const deal = await prisma.deal.findUnique({ where: { leadId: row.leadId }, select: { id: true } });
          if (deal && out.grandTotal > 0) await updateDeal(deal.id, { value: out.grandTotal });
        } catch (e) {
          console.error("[QUOTE_REVISION_DEAL_SYNC]", e);
        }
      }

      revalidatePath("/quotations");
      revalidatePath(`/quotations/${id}`);
      revalidatePath("/invoices");
      if (row.invoiceId) revalidatePath(`/invoices/${row.invoiceId}`);
      if (row.bookingId) revalidatePath(`/bookings/${row.bookingId}`);
      if (row.leadId) revalidatePath(`/leads/${row.leadId}`);
      revalidatePath("/payouts/vendor-payments");
      return { success: true, data };
    } catch (e) {
      if (e instanceof RevisionAbort) return { success: false, error: e.message, code: 409 };
      if (isSerializationFailure(e) && attempt < 2) {
        attempt += 1;
        continue;
      }
      console.error("[QUOTE_REVISION_ERROR]", e instanceof Error ? e.message : e);
      return { success: false, error: "The quote couldn't be saved. Nothing was changed — please try again." };
    }
  }
}

export interface QuotationRevisionRow {
  id: string;
  revisionNo: number;
  reason: string;
  editedByName: string | null;
  statusAtEdit: string;
  grandTotalBefore: number;
  grandTotalAfter: number;
  guestsBefore: number;
  guestsAfter: number;
  changeSummary: string | null;
  invoiceSyncStatus: string | null;
  invoiceSyncNote: string | null;
  createdAt: string;
}

/** The in-place edit history of a quotation, newest first (for the quote page). */
export async function getQuotationRevisions(id: string): Promise<Result<QuotationRevisionRow[]>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:read")) return { success: false, error: "Unauthorized" };
  // CRM venue scope: no history for another venue's quotation.
  if (!(await quotationInScope(await venueScopeFor(user), id))) return { success: false, error: "Quotation not found." };
  // Only the summary columns: before/after JSON carries internal vendor cost.
  const rows = await prisma.salesQuotationRevision.findMany({
    where: { quotationId: id },
    orderBy: { revisionNo: "desc" },
    select: {
      id: true,
      revisionNo: true,
      reason: true,
      editedById: true,
      statusAtEdit: true,
      grandTotalBefore: true,
      grandTotalAfter: true,
      guestsBefore: true,
      guestsAfter: true,
      changeSummary: true,
      invoiceSyncStatus: true,
      invoiceSyncNote: true,
      createdAt: true,
    },
  });
  const editorIds = Array.from(new Set(rows.map((r) => r.editedById)));
  const editors = editorIds.length
    ? await prisma.user.findMany({ where: { id: { in: editorIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(editors.map((u) => [u.id, u.name]));
  return {
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      revisionNo: r.revisionNo,
      reason: r.reason,
      editedByName: nameById.get(r.editedById) ?? null,
      statusAtEdit: r.statusAtEdit,
      grandTotalBefore: Number(r.grandTotalBefore),
      grandTotalAfter: Number(r.grandTotalAfter),
      guestsBefore: r.guestsBefore,
      guestsAfter: r.guestsAfter,
      changeSummary: r.changeSummary,
      invoiceSyncStatus: r.invoiceSyncStatus,
      invoiceSyncNote: r.invoiceSyncNote,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** Shortest / longest message on a revision request. */
const MIN_REQUEST_LENGTH = 10;
const MAX_REQUEST_LENGTH = 500;
/** One request per person per quote in this window (the heads were already told). */
const REQUEST_COOLDOWN_MS = 30 * 60 * 1000;
const REQUEST_NOTE_PREFIX = "Revision requested";

/**
 * Ask for an approved / sent / booked quote to be changed. For people who can
 * see a quote but not edit it (owner decision, 17 Dec 2026: Sales Execs request,
 * the Sales Head edits). Changes nothing on the quote: it records the request
 * in the quote's history and tells the Sales Heads (Admins when there are none).
 */
export async function requestQuoteRevision(id: string, message: string): Promise<Result<{ notified: number }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:read")) return { success: false, error: "Unauthorized" };
  if (can(user.role, "quotes:revise"))
    return { success: false, error: "You can edit this quote yourself: use Edit quote." };
  const text = (message ?? "").replace(/\s+/g, " ").trim();
  if (text.length < MIN_REQUEST_LENGTH)
    return { success: false, error: `Say what should change (at least ${MIN_REQUEST_LENGTH} characters).` };
  if (text.length > MAX_REQUEST_LENGTH)
    return { success: false, error: `Keep it under ${MAX_REQUEST_LENGTH} characters.` };

  if (!(await quotationInScope(await venueScopeFor(user), id))) return { success: false, error: "Quotation not found." };
  const row = await prisma.salesQuotation.findUnique({
    where: { id },
    select: { id: true, quoteNumber: true, status: true, supersededById: true, clientName: true, leadId: true },
  });
  if (!row) return { success: false, error: "Quotation not found." };
  if (row.supersededById) return { success: false, error: "A newer version of this quote exists. Open that one." };
  if (!REVISABLE_QUOTE_STATUSES.has(row.status))
    return { success: false, error: "Only an approved, sent or booked quotation can be revised." };

  const recent = await prisma.salesQuotationTransition.findFirst({
    where: {
      quotationId: id,
      actorId: user.id,
      note: { startsWith: REQUEST_NOTE_PREFIX },
      createdAt: { gte: new Date(Date.now() - REQUEST_COOLDOWN_MS) },
    },
    select: { id: true },
  });
  if (recent) return { success: false, error: "You already asked for a revision of this quote. The Sales Head has it." };

  await prisma.salesQuotationTransition.create({
    data: {
      quotationId: id,
      fromStatus: row.status,
      toStatus: row.status,
      actorId: user.id,
      note: `${REQUEST_NOTE_PREFIX} by ${user.name ?? "a team member"}: ${text}`,
    },
  });

  let heads = await prisma.user.findMany({
    where: { role: "SALES_HEAD", isActive: true },
    select: { id: true },
    take: 20,
  });
  if (heads.length === 0)
    heads = await prisma.user.findMany({
      where: { role: { in: ["ADMIN", "SUPER_ADMIN"] }, isActive: true },
      select: { id: true },
      take: 20,
    });
  for (const h of heads) {
    if (h.id === user.id) continue;
    notify({
      userId: h.id,
      type: "SYSTEM",
      title: `Revision requested: ${row.quoteNumber}`,
      message: `${user.name ?? "A team member"} asked for ${row.quoteNumber}${row.clientName ? ` (${row.clientName})` : ""} to be changed: ${text}`,
      actionUrl: `/quotations/${id}`,
    });
  }
  logActivity({
    userId: user.id,
    action: "QUOTE_REVISION_REQUESTED",
    entityType: "SalesQuotation",
    entityId: id,
    changes: { quoteNumber: row.quoteNumber, message: text },
  });
  revalidatePath(`/quotations/${id}`);
  return { success: true, data: { notified: heads.filter((h) => h.id !== user.id).length } };
}
