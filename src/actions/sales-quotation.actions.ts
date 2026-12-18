"use server";

import { auth } from "@/../auth";
import { awardVelos } from "@/lib/velos/award";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import { notify } from "@/lib/notify";
import { logActivity } from "@/lib/activity-logger";
import { sendEmail } from "@/lib/email";
import { hasPermission } from "@/lib/permissions";
import {
  computeQuotation,
  validateQuotationInput,
  type QuotationInput,
} from "@/lib/sales/quotation-calc";
import { updateLeadStatus } from "@/actions/lead.actions";
import { updateDeal } from "@/actions/pipeline.actions";
import { validatePackageLinesAgainstCatalog } from "@/actions/quote-packages.actions";
import {
  clientFromLead,
  freezeVendorCosts,
  headline,
  resolveQuoteTax,
  type QuotationMeta,
} from "@/lib/sales/quote-pricing";
import { stripVendorCosts } from "@/lib/sales/quote-revision";
import { ensureQuoteShareLink, quotationPdfShareUrl } from "@/lib/quote-radar/share-link";
import { canonicalPhone } from "@/lib/phone";
import { Prisma } from "@prisma/client";
// CRM venue scope: a no-op for every role except CUSTOMER_RELATIONSHIP_MANAGER.
import { contactInScope, leadInScope, quotationInScope, quotationScopeWhere, venueScopeFor } from "@/lib/crm-venue/scope";
import { resolveScopedVenue, withScope } from "@/lib/crm-venue-sales/guards";
import {
  OUTSIDE_VENUE_SCOPED,
  customVenueNeedsRateError,
  nextVenueFields,
  outsideVenueTax,
  withTaxRate,
} from "@/lib/sales/custom-venue";
import {
  BLOCKING_QUOTE_STATUSES,
  SEPARATE_EVENT_NOTE_PREFIX,
  checkSeparateEventReason,
  duplicateQuoteMessage,
} from "@/lib/sales/quote-duplicates";

type Result<T> = { success: true; data: T } | { success: false; error: string; code?: number };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; name?: string | null; role?: string };
}

function can(role: string | undefined, perm: string) {
  return !!role && hasPermission(role, perm);
}
function isAdmin(role?: string) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

// CRM venue scope: true when this quotation is outside the caller's venues
// (always false for unscoped roles, with no query). Callers answer "not found".
async function quoteOutOfScope(user: { id: string; role?: string }, quotationId: string): Promise<boolean> {
  return !(await quotationInScope(await venueScopeFor(user), quotationId));
}

// Escape user-controlled values before interpolating into HTML email bodies.
function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Customer + context metadata captured alongside the calculator inputs. The
// shape and the pricing helpers live in lib/sales/quote-pricing.ts so the
// in-place revision action prices a quote exactly the same way.

// Quote -> pipeline bridge. When a quote is approved/sent or its slot is
// blocked, push the quote economics into the linked lead's deal and advance
// the lead status so the funnel reflects the proposal. Best-effort: a quote
// with no lead, or a lead with no deal, must never fail the quote operation.
async function syncLeadFromQuotation(
  leadId: string | null | undefined,
  grandTotal: Prisma.Decimal | number | null | undefined
): Promise<void> {
  if (!leadId) return;
  try {
    const value = Number(grandTotal ?? 0);
    // Mirror the quote total onto the lead's deal (deal.leadId is @unique).
    const deal = await prisma.deal.findUnique({ where: { leadId }, select: { id: true } });
    if (deal && value > 0) {
      await updateDeal(deal.id, { value });
    }
    // Advance the lead to PROPOSAL_SENT (no-op if already there or further).
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true } });
    const FUNNEL_ORDER = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"];
    const cur = lead ? FUNNEL_ORDER.indexOf(lead.status) : -1;
    const target = FUNNEL_ORDER.indexOf("PROPOSAL_SENT");
    if (cur >= 0 && cur < target) {
      await updateLeadStatus(leadId, "PROPOSAL_SENT" as never, undefined, "quotation");
    }
  } catch (e) {
    console.error("[QUOTE_LEAD_SYNC_ERROR]", e);
  }
}

function isSerializationFailure(e: unknown): boolean {
  const code = !!e && typeof e === "object" ? (e as { code?: string }).code : undefined;
  return code === "P2034" || code === "P2002"; // write conflict / serialization / unique
}

// Allocate the next number AND create the row inside a single Serializable
// transaction so two concurrent creates can't read the same max and collide.
// The loser hits a serialization failure and retries with the next number.
// (No @unique on quoteNumber — that would make `prisma db push` destructive.)
async function createQuotationRow(
  buildData: (quoteNumber: string) => Prisma.SalesQuotationUncheckedCreateInput,
  /** Extra writes that must commit with the new row (or not at all). */
  afterCreate?: (tx: Prisma.TransactionClient, row: { id: string; quoteNumber: string }) => Promise<void>,
  /**
   * A check that must hold at the moment the row is written (it runs inside the
   * same Serializable transaction, so two concurrent creates can't both pass).
   * Throw a QuoteCreateRefused to refuse.
   */
  beforeCreate?: (tx: Prisma.TransactionClient) => Promise<void>
): Promise<{ id: string; quoteNumber: string }> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          if (beforeCreate) await beforeCreate(tx);
          const last = await tx.salesQuotation.findFirst({
            where: { quoteNumber: { startsWith: "VG-Q-" } },
            orderBy: { quoteNumber: "desc" },
            select: { quoteNumber: true },
          });
          const lastSeq = last ? parseInt(last.quoteNumber.split("-").pop() || "0", 10) : 0;
          const quoteNumber = `VG-Q-${String(lastSeq + 1).padStart(5, "0")}`;
          const row = await tx.salesQuotation.create({
            data: buildData(quoteNumber),
            select: { id: true, quoteNumber: true },
          });
          if (afterCreate) await afterCreate(tx, row);
          return row;
        },
        { isolationLevel: "Serializable" }
      );
    } catch (e) {
      if (isSerializationFailure(e) && attempt < 5) continue;
      throw e;
    }
  }
  throw new Error("Could not allocate a unique quotation number.");
}

/** A create refused by its beforeCreate check; the message goes to the user. */
class QuoteCreateRefused extends Error {}

// ------------------------------------------------------------
// List / get
// ------------------------------------------------------------
export async function getSalesQuotations(filter?: {
  leadId?: string;
  status?: string;
}): Promise<Result<unknown[]>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:read")) return { success: false, error: "Unauthorized" };
  // CRM venue scope: only quotations at the CRM's venues (or venue-less ones on its leads).
  const scopeWhere = quotationScopeWhere(await venueScopeFor(user));
  const rows = await prisma.salesQuotation.findMany({
    where: withScope<Prisma.SalesQuotationWhereInput>(
      {
        ...(filter?.leadId ? { leadId: filter.leadId } : {}),
        ...(filter?.status ? { status: filter.status as never } : {}),
      },
      scopeWhere,
    ),
    include: {
      createdBy: { select: { name: true } },
      submittedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      lead: { select: { id: true, title: true } },
      contact: { select: { id: true, firstName: true, lastName: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  // The vendor cost frozen on package lines is internal to Finance; nothing a
  // list or detail screen renders needs it, so it never leaves the server here.
  const safe = rows.map((r) => ({ ...r, inputsJson: stripVendorCosts(r.inputsJson as unknown as QuotationInput) }));
  return { success: true, data: serialize(safe) as unknown[] };
}

export async function getSalesQuotation(id: string): Promise<Result<unknown>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:read")) return { success: false, error: "Unauthorized" };
  const row = await prisma.salesQuotation.findUnique({
    where: { id },
    include: {
      createdBy: { select: { name: true } },
      submittedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      sentBy: { select: { name: true } },
      lead: { select: { id: true, title: true } },
      contact: {
        select: {
          id: true, firstName: true, lastName: true, email: true, phone: true,
          address: true, city: true, state: true, pincode: true,
        },
      },
      venue: { select: { id: true, name: true } },
      transitions: {
        orderBy: { createdAt: "asc" },
        include: { actor: { select: { name: true } } },
      },
    },
  });
  if (!row) return { success: false, error: "Quotation not found" };
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  // Vendor cost stays on the server (Vendor Payments reads it itself, gated on
  // payouts:read); the editor never needs it — every save re-freezes it.
  return { success: true, data: serialize({ ...row, inputsJson: stripVendorCosts(row.inputsJson as unknown as QuotationInput) }) };
}

// ------------------------------------------------------------
// Pending quote approvals (for the /approvals queue).
// Quote approvals live as a SalesQuotation status (PENDING_APPROVAL) with
// transitions — NOT as generic ApprovalRequest rows — so the generic approvals
// queue can't see them. This surfaces them for anyone who can approve quotes.
// ------------------------------------------------------------
export interface PendingQuoteApproval {
  id: string;
  quoteNumber: string;
  version: number;
  clientName: string | null;
  occasion: string | null;
  eventDate: string | null;
  grandTotal: number;
  submittedAt: string | null;
  submittedByName: string | null;
  submittedById: string | null;
}

export async function getPendingQuoteApprovals(): Promise<Result<PendingQuoteApproval[]>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:approve")) {
    // Not an approver — nothing to surface (don't error; this runs alongside the generic queue).
    return { success: true, data: [] };
  }
  const rows = await prisma.salesQuotation.findMany({
    where: { status: "PENDING_APPROVAL" },
    include: { submittedBy: { select: { id: true, name: true } } },
    orderBy: { submittedAt: "desc" },
  });
  const data: PendingQuoteApproval[] = rows.map((r) => ({
    id: r.id,
    quoteNumber: r.quoteNumber,
    version: r.version,
    clientName: r.clientName,
    occasion: r.occasion,
    eventDate: r.eventDate ? r.eventDate.toISOString() : null,
    grandTotal: Number(r.grandTotal),
    submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
    submittedByName: r.submittedBy?.name ?? null,
    submittedById: r.submittedById,
  }));
  return { success: true, data };
}

// ------------------------------------------------------------
// Create draft
// ------------------------------------------------------------
export async function createSalesQuotation(
  input: QuotationInput,
  meta: QuotationMeta = {},
  opts: {
    /**
     * The lead already has a live quote and this one is for a genuinely
     * separate event. Needs quotes:approve; kept as the creation note.
     */
    separateEventReason?: string | null;
    /** A Good-Better-Best option of an existing quote (quote-tiers.actions). */
    tierOf?: { quotationId: string; quoteGroupId: string; label: string } | null;
  } = {}
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:create")) return { success: false, error: "Unauthorized" };

  // CRM venue scope: a CRM's quote carries one of its venues (defaulted when it
  // owns exactly one), and may only be raised on a lead it can see.
  const scope = await venueScopeFor(user);
  // Our hall, or an outside venue typed by hand — never both.
  const place = nextVenueFields(meta);
  if (scope.scoped) {
    // A CRM quotes its own venues only; its venue must never be filled in
    // under a quote labelled with somebody else's hall.
    if (place.customVenueName) return { success: false, error: OUTSIDE_VENUE_SCOPED };
    const v = resolveScopedVenue(scope, meta.venueId, { required: true });
    if (!v.ok) return { success: false, error: v.error };
    meta = { ...meta, venueId: v.venueId ?? null };
    place.venueId = v.venueId ?? null;
    if (meta.leadId && !(await leadInScope(scope, meta.leadId))) return { success: false, error: "Lead not found" };
    // A quote for a bare customer (no lead): only one it can already see.
    if (!meta.leadId && meta.contactId && !(await contactInScope(scope, meta.contactId)))
      return { success: false, error: "Contact not found" };
  }

  const errs = validateQuotationInput(input);
  if (errs.length) return { success: false, error: errs.join(" ") };
  // DB-authoritative min-pax + max-discount cap check on vendor-package lines.
  // The returned `lines` carry the catalog unit price / min-pax (never the
  // client's), so the stored snapshot and headline totals can't be forged.
  const { errors: pkgErrs, lines: safeLines } = await validatePackageLinesAgainstCatalog(input.packageLines, meta.venueId ?? null);
  if (pkgErrs.length) return { success: false, error: pkgErrs.join(" ") };
  // Vendor cost is frozen by the server at approval, never taken from the form.
  const baseInput: QuotationInput = stripVendorCosts(input.packageLines ? { ...input, packageLines: safeLines } : input);

  const tax = place.customVenueName
    ? outsideVenueTax(meta.customTaxRate)
    : await resolveQuoteTax(place.venueId, meta.taxSlabId);
  const safeInput: QuotationInput = place.customVenueName
    ? withTaxRate(baseInput, tax.taxRate)
    : tax.taxRate != null
      ? { ...baseInput, taxRate: tax.taxRate }
      : baseInput;

  // One live quotation per lead (lib/sales/quote-duplicates.ts). A tier option
  // belongs to its original's event; anything else needs a separate-event
  // reason from someone who can approve quotes.
  const leadId = meta.leadId || null;
  let tier: { quoteGroupId: string; tierLabel: string } | null = null;
  if (opts.tierOf) {
    const base = await prisma.salesQuotation.findUnique({
      where: { id: opts.tierOf.quotationId },
      select: { leadId: true, quoteGroupId: true, status: true, supersededById: true, tierLabel: true },
    });
    const label = opts.tierOf.label.trim();
    if (
      !base ||
      !label ||
      (base.leadId ?? null) !== leadId ||
      base.quoteGroupId !== opts.tierOf.quoteGroupId ||
      (base.status !== "APPROVED" && base.status !== "SENT") ||
      base.supersededById ||
      base.tierLabel
    )
      return { success: false, error: "This tier no longer matches its original quotation." };
    tier = { quoteGroupId: opts.tierOf.quoteGroupId, tierLabel: label };
  }
  let separateEvent: string | null = null;
  if (leadId && !tier && opts.separateEventReason != null) {
    if (!can(user.role, "quotes:approve"))
      return { success: false, error: "Only a Sales Head can start a quotation for a separate event." };
    const r = checkSeparateEventReason(opts.separateEventReason);
    if (!r.ok) return { success: false, error: r.error };
    separateEvent = r.reason;
  }
  const canRevise = can(user.role, "quotes:revise");
  const guard =
    leadId && !tier && !separateEvent
      ? async (tx: Prisma.TransactionClient) => {
          const existing = await tx.salesQuotation.findFirst({
            where: {
              leadId,
              supersededById: null,
              tierLabel: null,
              status: { in: [...BLOCKING_QUOTE_STATUSES] },
            },
            orderBy: { createdAt: "desc" },
            select: { quoteNumber: true, status: true },
          });
          if (existing)
            throw new QuoteCreateRefused(duplicateQuoteMessage(existing.quoteNumber, canRevise, existing.status));
        }
      : undefined;

  const fromLead = await clientFromLead(meta.leadId);
  let row: { id: string; quoteNumber: string };
  try {
    row = await createQuotationRow((quoteNumber) => ({
      quoteNumber,
      status: "DRAFT",
      inputsJson: safeInput as unknown as Prisma.InputJsonValue,
      leadId: meta.leadId || null,
      contactId: fromLead?.contactId || meta.contactId || null,
      venueId: place.venueId,
      customVenueName: place.customVenueName,
      taxSlabId: tax.taxSlabId,
      createdById: user.id,
      ...headline(safeInput, {
        ...meta,
        clientAddress: meta.clientAddress?.trim() || fromLead?.address || undefined,
      }),
      ...(tier ?? {}),
      }),
      undefined,
      guard
    );
  } catch (e) {
    if (e instanceof QuoteCreateRefused) return { success: false, error: e.message, code: 409 };
    throw e;
  }
  await prisma.salesQuotationTransition.create({
    data: {
      quotationId: row.id,
      fromStatus: null,
      toStatus: "DRAFT",
      actorId: user.id,
      note: separateEvent
        ? `${SEPARATE_EVENT_NOTE_PREFIX} ${separateEvent} (${row.quoteNumber} created)`
        : `${row.quoteNumber} created`,
    },
  });
  revalidatePath("/quotations");
  if (meta.leadId) revalidatePath(`/leads/${meta.leadId}`);
  return { success: true, data: { id: row.id } };
}

// ------------------------------------------------------------
// Edit draft (DRAFT only)
// ------------------------------------------------------------
export async function updateSalesQuotation(
  id: string,
  input: QuotationInput,
  meta: QuotationMeta = {}
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:update")) return { success: false, error: "Unauthorized" };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope: only its own quotes, kept on one of its venues and its leads.
  const scope = await venueScopeFor(user);
  // Our hall, or an outside venue typed by hand — never both.
  const place = nextVenueFields(meta, row);
  if (scope.scoped) {
    if (!(await quotationInScope(scope, row.id))) return { success: false, error: "Quotation not found" };
    if (place.customVenueName) return { success: false, error: OUTSIDE_VENUE_SCOPED };
    const nextVenue = meta.venueId !== undefined ? meta.venueId : row.venueId;
    const v = resolveScopedVenue(scope, nextVenue, { required: true });
    if (!v.ok) return { success: false, error: v.error };
    meta = { ...meta, venueId: v.venueId ?? null };
    place.venueId = v.venueId ?? null;
    if (meta.leadId && meta.leadId !== row.leadId && !(await leadInScope(scope, meta.leadId)))
      return { success: false, error: "Lead not found" };
    if (meta.contactId && meta.contactId !== row.contactId && !(await contactInScope(scope, meta.contactId)))
      return { success: false, error: "Contact not found" };
  }
  if (row.status !== "DRAFT")
    return { success: false, error: "Only a draft quotation can be edited. Create a new version instead.", code: 409 };

  const errs = validateQuotationInput(input);
  if (errs.length) return { success: false, error: errs.join(" ") };
  const { errors: pkgErrs, lines: safeLines } = await validatePackageLinesAgainstCatalog(input.packageLines, place.venueId);
  if (pkgErrs.length) return { success: false, error: pkgErrs.join(" ") };
  const baseInput: QuotationInput = stripVendorCosts(input.packageLines ? { ...input, packageLines: safeLines } : input);

  // An outside venue keeps the rate already chosen for it unless a new one is
  // sent; it only inherits a stored rate when it was already outside.
  const storedRate = (row.inputsJson as unknown as QuotationInput | null)?.taxRate;
  const tax = place.customVenueName
    ? outsideVenueTax(
        meta.customTaxRate !== undefined
          ? meta.customTaxRate
          : row.customVenueName && !row.venueId
            ? storedRate
            : null
      )
    : await resolveQuoteTax(place.venueId, meta.taxSlabId !== undefined ? meta.taxSlabId : row.taxSlabId);
  const safeInput: QuotationInput = place.customVenueName
    ? withTaxRate(baseInput, tax.taxRate)
    : tax.taxRate != null
      ? { ...baseInput, taxRate: tax.taxRate }
      : baseInput;

  // (Audit fix) Guarded write: the DRAFT check above is a plain read, so a
  // concurrent submit could land between check and write and the edit would
  // mutate a quotation already under review. updateMany with the status in the
  // WHERE makes check-and-write atomic — count 0 ⇒ it left DRAFT, reject.
  // `undefined` = key omitted (keep current); explicit null = clear it.
  const leadId = meta.leadId !== undefined ? meta.leadId || null : row.leadId;
  // One live quotation per lead: linking a draft to a lead that already has
  // one is the same duplicate as creating it there (lib/sales/quote-duplicates.ts).
  if (leadId && leadId !== row.leadId && !row.tierLabel) {
    const existing = await prisma.salesQuotation.findFirst({
      where: {
        leadId,
        id: { not: id },
        supersededById: null,
        tierLabel: null,
        status: { in: [...BLOCKING_QUOTE_STATUSES] },
      },
      orderBy: { createdAt: "desc" },
      select: { quoteNumber: true, status: true },
    });
    if (existing)
      return {
        success: false,
        error: duplicateQuoteMessage(existing.quoteNumber, can(user.role, "quotes:revise"), existing.status),
        code: 409,
      };
  }
  const fromLead = await clientFromLead(leadId);
  const { count: updated } = await prisma.salesQuotation.updateMany({
    where: { id, status: "DRAFT" },
    data: {
      inputsJson: safeInput as unknown as Prisma.InputJsonValue,
      leadId,
      contactId:
        fromLead?.contactId ||
        (meta.contactId !== undefined ? meta.contactId || null : row.contactId),
      venueId: place.venueId,
      customVenueName: place.customVenueName,
      taxSlabId: tax.taxSlabId,
      ...headline(safeInput, {
        clientName: meta.clientName ?? row.clientName ?? undefined,
        clientPhone: meta.clientPhone ?? row.clientPhone ?? undefined,
        clientEmail: meta.clientEmail ?? row.clientEmail ?? undefined,
        clientAddress:
          (meta.clientAddress ?? row.clientAddress)?.trim() || fromLead?.address || undefined,
        occasion: meta.occasion ?? row.occasion ?? undefined,
        eventDate: meta.eventDate ?? row.eventDate,
        timeSlot: meta.timeSlot ?? row.timeSlot ?? undefined,
        notes: meta.notes ?? row.notes ?? undefined,
      }),
    },
  });
  if (updated === 0)
    return { success: false, error: "Only a draft quotation can be edited. Create a new version instead.", code: 409 };
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  return { success: true, data: { id } };
}

// ------------------------------------------------------------
// Submit for approval (DRAFT -> PENDING_APPROVAL)
// ------------------------------------------------------------
export async function submitSalesQuotation(id: string): Promise<Result<{ status: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:create")) return { success: false, error: "Unauthorized" };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  if (row.status !== "DRAFT") return { success: false, error: `Cannot submit from ${row.status}.`, code: 409 };

  const errs = validateQuotationInput(row.inputsJson as unknown as QuotationInput);
  if (errs.length) return { success: false, error: errs.join(" ") };

  // A quote sent at the wrong GST rate is a number the customer has already
  // agreed to, and correcting it afterwards means reissuing the quote or
  // absorbing the difference. So an undecided rate stops here, not later.
  const storedInput = row.inputsJson as unknown as QuotationInput;
  if (storedInput.taxRate == null && !row.venueId && row.customVenueName) {
    return { success: false, error: customVenueNeedsRateError(row.customVenueName, "sending it for approval") };
  }
  if (storedInput.taxRate == null) {
    const tax = await resolveQuoteTax(row.venueId, row.taxSlabId);
    if (tax.mustAsk) {
      const names = tax.options.map((o) => `${o.name} (${o.total}%)`).join(" or ");
      return {
        success: false,
        error: `This property charges more than one GST rate. Choose ${names} on the quotation before sending it for approval.`,
      };
    }
  }

  const guarded = await prisma.$transaction(async (tx) => {
    const { count } = await tx.salesQuotation.updateMany({
      where: { id, status: "DRAFT" },
      data: { status: "PENDING_APPROVAL", submittedById: user.id, submittedAt: new Date(), rejectedReason: null },
    });
    if (count === 0) return false;
    await tx.salesQuotationTransition.create({
      data: { quotationId: id, fromStatus: "DRAFT", toStatus: "PENDING_APPROVAL", actorId: user.id },
    });
    return true;
  });
  if (!guarded) return { success: false, error: `Cannot submit from ${row.status}.`, code: 409 };

  // Notify approvers (anyone with quotes:approve — typically sales manager/head + admins).
  const candidates = await prisma.user.findMany({
    where: { isActive: true },
    select: { id: true, role: true },
  });
  for (const c of candidates) {
    if (can(c.role, "quotes:approve")) {
      notify({
        userId: c.id,
        type: "SYSTEM",
        title: "Quotation awaiting approval",
        message: `Quotation ${row.quoteNumber} (₹${row.grandTotal}) needs your approval.`,
        actionUrl: `/quotations/${id}`,
      });
    }
  }
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  return { success: true, data: { status: "PENDING_APPROVAL" } };
}

// ------------------------------------------------------------
// Approve (PENDING_APPROVAL -> APPROVED) — freezes the snapshot.
// ------------------------------------------------------------
export async function approveSalesQuotation(id: string): Promise<Result<{ status: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:approve"))
    return { success: false, error: "Only a sales manager / head can approve quotations." };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  if (row.status !== "PENDING_APPROVAL")
    return { success: false, error: `Cannot approve from ${row.status}.`, code: 409 };

  // Segregation of duties: nobody may approve a quotation they submitted — a
  // different approver must sign off (SCRM-007). Exception: SUPER_ADMIN is never
  // gated by the approval process and may self-approve.
  if (row.submittedById === user.id && user.role !== "SUPER_ADMIN") {
    return { success: false, error: "You submitted this quotation — a different approver must approve it." };
  }

  // Freeze the snapshot: recompute the full result server-side from stored inputs.
  const input = row.inputsJson as unknown as QuotationInput;
  // Re-check vendor-package lines against the LIVE catalog at freeze time — a
  // package archived, re-priced or re-capped since the draft was created must
  // not be frozen in unchecked. Block on errors; freeze with the authoritative
  // (re-priced) lines so the stored input and frozen output agree.
  const { errors: pkgErrs, lines: safeLines } = await validatePackageLinesAgainstCatalog(input.packageLines, row.venueId);
  if (pkgErrs.length) return { success: false, error: pkgErrs.join(" ") };
  // Freeze the vendor behind each package and its per-unit vendor cost
  // (VendorPackage.vendorPrice) now, so a later catalogue change can't alter
  // what we owe the vendor for this event. Internal only.
  const withLines: QuotationInput = input.packageLines
    ? { ...input, packageLines: await freezeVendorCosts(safeLines) }
    : input;
  // The rate stored on the draft wins. Only a draft raised before rates existed
  // has none, and for that one the property decides at freeze time.
  if (withLines.taxRate == null && !row.venueId && row.customVenueName) {
    return { success: false, error: customVenueNeedsRateError(row.customVenueName, "approving it") };
  }
  const frozenTax =
    withLines.taxRate != null
      ? { taxRate: withLines.taxRate, taxSlabId: row.taxSlabId }
      : await resolveQuoteTax(row.venueId, row.taxSlabId).then((t) => ({
          taxRate: t.taxRate,
          taxSlabId: t.taxSlabId,
        }));
  const frozenInput: QuotationInput =
    frozenTax.taxRate != null ? { ...withLines, taxRate: frozenTax.taxRate } : withLines;
  const out = computeQuotation(frozenInput);

  const guarded = await prisma.$transaction(async (tx) => {
    const { count } = await tx.salesQuotation.updateMany({
      where: { id, status: "PENDING_APPROVAL" },
      data: {
        status: "APPROVED",
        approvedById: user.id,
        approvedAt: new Date(),
        inputsJson: frozenInput as unknown as Prisma.InputJsonValue,
        outputsJson: out as unknown as Prisma.InputJsonValue,
        // (Audit fix) The freeze re-prices lines against the live catalog, so
        // the denormalized headline totals MUST be refreshed with it — the
        // booking amount, 20% advance gate and send-email all read these
        // columns, and a vendor re-price between draft and approval previously
        // left them stale while the frozen output/PDF showed the new figures.
        subtotal: new Prisma.Decimal(out.subtotal),
        discountPct: new Prisma.Decimal(out.discountPct),
        taxAmount: new Prisma.Decimal(out.tax),
        grandTotal: new Prisma.Decimal(out.grandTotal),
        taxSlabId: frozenTax.taxSlabId,
        pdfUrl: `/api/quotations/${id}/pdf`,
      },
    });
    if (count === 0) return false;
    await tx.salesQuotationTransition.create({
      data: { quotationId: id, fromStatus: "PENDING_APPROVAL", toStatus: "APPROVED", actorId: user.id },
    });
    return true;
  });
  if (!guarded) return { success: false, error: `Cannot approve from ${row.status}.`, code: 409 };

  if (row.submittedById) {
    notify({
      userId: row.submittedById,
      type: "SYSTEM",
      title: "Quotation approved",
      message: `Quotation ${row.quoteNumber} was approved and is ready to send to the customer.`,
      actionUrl: `/quotations/${id}`,
    });
  }
  // Flow quote economics into the pipeline and advance the lead (best-effort).
  await syncLeadFromQuotation(row.leadId, out.grandTotal);
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  if (row.leadId) revalidatePath(`/leads/${row.leadId}`);
  return { success: true, data: { status: "APPROVED" } };
}

// ------------------------------------------------------------
// Reject (PENDING_APPROVAL -> DRAFT) with a required comment.
// ------------------------------------------------------------
/**
 * Reopen an APPROVED/SENT quotation back to DRAFT so it can be edited.
 * Approver-gated (quotes:approve): an approved commercial document must not be
 * silently editable by its author. The re-edited quote goes through submit →
 * approve again. A quote with a booked slot or a live invoice is refused —
 * re-approval never touches either, so they would drift from the quote; Edit
 * quote (quotes:revise) changes the quote in place and keeps them in step.
 */
export async function reopenSalesQuotation(id: string): Promise<Result<{ status: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:approve"))
    return { success: false, error: "Only a sales manager / head can reopen an approved quotation." };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  if (row.status !== "APPROVED" && row.status !== "SENT" && row.status !== "CONVERTED")
    return { success: false, error: `Cannot reopen from ${row.status}.`, code: 409 };
  // A booked quote owns its invoice and vendor payments; sending it back to
  // Draft would leave both pointing at a quote nobody can see the final figures
  // of. "Edit quote" changes it in place and keeps the invoice in step.
  if (row.bookingId)
    return {
      success: false,
      error: "This quote's slot is booked, so it can't go back to draft. Use Edit quote instead — it updates the linked invoice too.",
      code: 409,
    };
  if (row.supersededById)
    return { success: false, error: "A newer version of this quote exists. Open the latest version instead.", code: 409 };
  // Same for a quote that already has an invoice: Draft → edit → re-approve
  // never touches the invoice, so the bill would keep the old figures while the
  // quote showed new ones. Edit quote changes both together.
  if (row.invoiceId === "__pending__")
    return { success: false, error: "An invoice is being raised from this quote right now. Try again in a minute.", code: 409 };
  if (row.invoiceId) {
    const inv = await prisma.invoice.findUnique({
      where: { id: row.invoiceId },
      select: { invoiceNumber: true, status: true },
    });
    if (inv && inv.status !== "CANCELLED")
      return {
        success: false,
        error: `This quote already has invoice ${inv.invoiceNumber}, so it can't go back to draft. Use Edit quote instead — it updates the invoice too.`,
        code: 409,
      };
  }

  // The customer's live /q links for this quote. Left live, a customer could pay
  // the advance while the quote is being re-edited (the slot block then refuses a
  // DRAFT, so they pay and nothing is held), and after re-approval Share/Send
  // reused the same link with the OLD hall, date and slot. Stop every link no
  // money has been taken on; the next Share/Send after re-approval makes a fresh
  // one from the edited quote. A link the customer already paid on stays as it
  // is — that payment is handled on the invoice/booking.
  const revokeLinks = await unpaidLiveLinks(id);
  const revokeLinkIds = revokeLinks.map((l) => l.id);

  const fromStatus = row.status;
  const guarded = await prisma.$transaction(async (tx) => {
    const { count } = await tx.salesQuotation.updateMany({
      where: { id, status: fromStatus },
      data: {
        status: "DRAFT",
        // Clear the approval so the resubmit → approve cycle runs clean.
        approvedById: null,
        approvedAt: null,
        rejectedReason: null,
      },
    });
    if (count === 0) return false;
    if (revokeLinkIds.length) {
      await tx.quoteShareLink.updateMany({
        where: { id: { in: revokeLinkIds }, status: "ACTIVE" },
        data: { status: "REVOKED" },
      });
      await tx.salesQuotation.updateMany({
        where: { id, shareLinkToken: { in: revokeLinks.map((l) => l.token) } },
        data: { shareLinkToken: null },
      });
    }
    await tx.salesQuotationTransition.create({
      data: {
        quotationId: id,
        fromStatus,
        toStatus: "DRAFT",
        actorId: user.id,
        note: "Reopened for editing after approval",
      },
    });
    return true;
  });
  if (!guarded) return { success: false, error: `Cannot reopen from ${row.status}.`, code: 409 };
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  return { success: true, data: { status: "DRAFT" } };
}

export async function rejectSalesQuotation(id: string, reason: string): Promise<Result<{ status: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:approve"))
    return { success: false, error: "Only a sales manager / head can reject quotations." };
  if (!reason?.trim()) return { success: false, error: "A rejection comment is required." };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  if (row.status !== "PENDING_APPROVAL")
    return { success: false, error: `Cannot reject from ${row.status}.`, code: 409 };

  const guarded = await prisma.$transaction(async (tx) => {
    const { count } = await tx.salesQuotation.updateMany({
      where: { id, status: "PENDING_APPROVAL" },
      data: { status: "DRAFT", rejectedReason: reason.trim() },
    });
    if (count === 0) return false;
    await tx.salesQuotationTransition.create({
      data: { quotationId: id, fromStatus: "PENDING_APPROVAL", toStatus: "DRAFT", actorId: user.id, note: reason.trim() },
    });
    return true;
  });
  if (!guarded) return { success: false, error: `Cannot reject from ${row.status}.`, code: 409 };
  if (row.submittedById) {
    notify({
      userId: row.submittedById,
      type: "SYSTEM",
      title: "Quotation returned for changes",
      message: `Your quotation ${row.quoteNumber} was returned: ${reason.trim()}`,
      actionUrl: `/quotations/${id}`,
    });
  }
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  return { success: true, data: { status: "DRAFT" } };
}

// ------------------------------------------------------------
// Send (APPROVED -> SENT). Renders from the frozen snapshot.
// ------------------------------------------------------------
export async function sendSalesQuotation(
  id: string,
  opts: { method: "EMAIL" | "WHATSAPP" | "MANUAL_DOWNLOAD"; to?: string; subject?: string; body?: string }
): Promise<Result<{ status: string; whatsappUrl?: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:send")) return { success: false, error: "Unauthorized" };

  const row = await prisma.salesQuotation.findUnique({
    where: { id },
    include: { contact: { select: { email: true, phone: true, firstName: true } } },
  });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  if (row.status !== "APPROVED" && row.status !== "SENT")
    return { success: false, error: "A quotation can only be sent after it is approved.", code: 409 };
  if (row.supersededById)
    return { success: false, error: "A newer version of this quote exists. Send the latest version instead.", code: 409 };

  const email = opts.to?.trim() || row.clientEmail || row.contact?.email || "";
  if (opts.method === "EMAIL" && !email)
    return { success: false, error: "No customer email on file — enter a recipient." };

  // Compose the email before anything is recorded. Its PDF link has to open for
  // a customer who isn't signed in, and the printout allows that only with
  // ?token= of a live share link (access.ts next to /api/quotations/[id]/pdf),
  // so reuse the quotation's live link or mint one. If that fails the send
  // fails too: no email with a link that opens nothing, no SENT without a send.
  let message: { subject: string; html: string } | null = null;
  let shareLinkId: string | null = null;
  if (opts.method === "EMAIL") {
    let html = opts.body?.trim();
    if (!html) {
      let pdfLink: string;
      try {
        const link = await ensureQuoteShareLink(prisma, row, { actorId: user.id });
        shareLinkId = link.id;
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://app.theveloriagrand.com";
        pdfLink = quotationPdfShareUrl(appUrl, id, link.token);
      } catch (e) {
        console.error("[QUOTATION_SHARE_LINK_ERROR]", e);
        return {
          success: false,
          error: "Couldn't create the customer's link to this quotation, so it wasn't sent. Please try again.",
        };
      }
      const greetingName = escapeHtml(row.clientName || row.contact?.firstName || "Guest");
      html = `Dear ${greetingName},<br/><br/>Thank you for considering Veloria Grand. Please find your event quotation below.<br/><br/><a href="${escapeHtml(pdfLink)}">View / download your quotation (PDF)</a><br/><br/>Grand total: ₹${escapeHtml(String(row.grandTotal))}<br/><br/>Warm regards,<br/>Veloria Grand`;
    }
    message = { subject: opts.subject?.trim() || `Your Veloria Grand Quotation — ${row.quoteNumber}`, html };
  }

  // WhatsApp: this used to only record the quote as Sent and message nobody.
  // Now it hands back a wa.me link that opens the rep's WhatsApp on the
  // customer's chat with their live quote link (/q/<token>) ready to send.
  let whatsappUrl: string | undefined;
  if (opts.method === "WHATSAPP") {
    const phone = row.clientPhone || row.contact?.phone || "";
    const digits = phone ? canonicalPhone(phone).replace(/\D/g, "") : "";
    if (!digits) return { success: false, error: "No customer phone on file — add one to the quotation first." };
    try {
      const link = await ensureQuoteShareLink(prisma, row, { actorId: user.id });
      shareLinkId = link.id;
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://app.theveloriagrand.com").replace(/\/$/, "");
      const name = row.clientName || row.contact?.firstName || "";
      const text = `Hi${name ? ` ${name}` : ""}, here is your Veloria Grand quotation (${row.quoteNumber}): ${appUrl}/q/${link.token}`;
      whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    } catch (e) {
      console.error("[QUOTATION_SHARE_LINK_ERROR]", e);
      return { success: false, error: "Couldn't create the customer's link to this quotation, so it wasn't sent. Please try again." };
    }
  }

  // Email: send it FIRST and wait for the result. sendEmail never throws — it
  // returns { success: false } when no provider is configured or the provider
  // refuses — so the old fire-and-forget after() marked the quote SENT and told
  // the rep "Quotation sent" while nothing went out. Only a delivered email may
  // record SENT; otherwise the rep sees the real reason and the status stays.
  if (message) {
    const sent = await sendEmail({ to: email, ...message }).catch((e: unknown) => ({
      success: false as const,
      error: e instanceof Error ? e.message : "Email failed",
    }));
    if (!sent.success) {
      const reason = ("error" in sent && sent.error) || "the email service refused it";
      console.error("[QUOTATION_EMAIL_ERROR]", reason);
      return {
        success: false,
        error: `Email not sent: ${reason}. The quote was not marked as sent. Try again, or send it by WhatsApp instead.`,
      };
    }
  }

  await prisma.$transaction([
    prisma.salesQuotation.update({
      where: { id },
      data: {
        status: "SENT",
        sendMethod: opts.method,
        sentChannel: opts.method.toLowerCase(),
        sentTo: opts.method === "EMAIL" ? email : opts.method === "WHATSAPP" ? row.clientPhone || row.contact?.phone || null : null,
        sentById: user.id,
        sentAt: new Date(),
      },
    }),
    prisma.salesQuotationTransition.create({
      data: { quotationId: id, fromStatus: row.status, toStatus: "SENT", actorId: user.id, note: opts.method },
    }),
  ]);

  logActivity({
    userId: user.id,
    action: "QUOTATION_SENT",
    entityType: "SalesQuotation",
    entityId: id,
    changes: { method: opts.method, ...(shareLinkId ? { shareLinkId } : {}) },
  });
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  // "Quote sent" has been worth 20 points in VELOS_DEFAULTS since the engine
  // shipped, and nothing ever awarded it. Keyed on the quotation id with no
  // suffix, so re-sending the same quote does not pay twice.
  await awardVelos(prisma, {
    userId: user.id,
    eventType: "quote_sent",
    entityType: "quotation",
    entityId: id,
  }).catch(() => {
    /* never fail a send because the ledger did not move */
  });

  return { success: true, data: { status: "SENT", ...(whatsappUrl ? { whatsappUrl } : {}) } };
}

// ------------------------------------------------------------
// New version: clone an APPROVED/SENT quotation into a fresh DRAFT.
//
// The source is marked superseded in the same transaction, so the event never
// shows two live quotes (the old "₹10k + ₹10k = ₹20k" double count): the old
// copy drops out of every quoted-value total, can't be sent or paid, and its
// unpaid customer links stop working. A quote that already has a booked slot
// or an invoice must be changed with "Edit quote" instead — a fresh copy would
// leave that invoice (and the money on it) attached to the old one.
// ------------------------------------------------------------
class VersionConflictError extends Error {}

/** ACTIVE customer links for a quote that no money has been taken on. */
async function unpaidLiveLinks(quotationId: string): Promise<{ id: string; token: string }[]> {
  const liveLinks = await prisma.quoteShareLink.findMany({
    where: { status: "ACTIVE", OR: [{ primaryQuotationId: quotationId }, { tiers: { some: { quotationId } } }] },
    select: { id: true, token: true, payInvoiceId: true },
  });
  const linkInvoiceIds = liveLinks
    .map((l) => l.payInvoiceId)
    .filter((v): v is string => !!v && v !== "__pending__");
  const paidInvoiceIds = new Set(
    linkInvoiceIds.length
      ? (
          await prisma.invoice.findMany({
            where: { id: { in: linkInvoiceIds }, paidAmount: { gt: 0 } },
            select: { id: true },
          })
        ).map((i) => i.id)
      : []
  );
  return liveLinks
    .filter((l) => !l.payInvoiceId || !paidInvoiceIds.has(l.payInvoiceId))
    .map((l) => ({ id: l.id, token: l.token }));
}

export async function newSalesQuotationVersion(id: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:create")) return { success: false, error: "Unauthorized" };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  // Outside-venue quotes are the Sales team's: a CRM can't copy one into a new version.
  if (!row.venueId && row.customVenueName && (await venueScopeFor(user)).scoped)
    return { success: false, error: OUTSIDE_VENUE_SCOPED };
  if (row.status !== "APPROVED" && row.status !== "SENT")
    return { success: false, error: "Only an approved or sent quotation can be versioned." };
  if (row.supersededById) {
    const newer = await prisma.salesQuotation.findUnique({
      where: { id: row.supersededById },
      select: { quoteNumber: true },
    });
    return {
      success: false,
      error: `A newer version of this quote already exists${newer ? ` (${newer.quoteNumber})` : ""}. Open that one instead.`,
    };
  }
  if (row.bookingId)
    return {
      success: false,
      error: "This quote's slot is already booked. Use Edit quote to change it — the linked invoice is updated with it.",
    };
  if (row.invoiceId === "__pending__")
    return { success: false, error: "An invoice is being raised from this quote right now. Try again in a minute." };
  if (row.invoiceId) {
    const inv = await prisma.invoice.findUnique({
      where: { id: row.invoiceId },
      select: { invoiceNumber: true, status: true },
    });
    if (inv && inv.status !== "CANCELLED")
      return {
        success: false,
        error: `This quote already has invoice ${inv.invoiceNumber}. Use Edit quote so the invoice changes with it, or cancel the invoice first.`,
      };
  }

  const revokeLinks = await unpaidLiveLinks(id);
  const fromLead = await clientFromLead(row.leadId);
  let clone: { id: string; quoteNumber: string };
  try {
    clone = await createQuotationRow(
      (quoteNumber) => ({
        quoteNumber,
        version: row.version + 1,
        status: "DRAFT",
        // A draft carries no vendor cost; approval freezes it again from the catalogue.
        inputsJson: stripVendorCosts(row.inputsJson as unknown as QuotationInput) as unknown as Prisma.InputJsonValue,
        clientName: row.clientName,
        clientPhone: row.clientPhone,
        clientEmail: row.clientEmail,
        clientAddress: row.clientAddress || fromLead?.address || null,
        occasion: row.occasion,
        eventDate: row.eventDate,
        timeSlot: row.timeSlot,
        guestCount: row.guestCount,
        subtotal: row.subtotal,
        discountPct: row.discountPct,
        taxAmount: row.taxAmount,
        grandTotal: row.grandTotal,
        notes: row.notes,
        leadId: row.leadId,
        contactId: fromLead?.contactId || row.contactId,
        venueId: row.venueId,
        customVenueName: row.venueId ? null : row.customVenueName,
        // A revision keeps the rate the previous version was built on; the stored
        // input carries the same number, so the two cannot drift apart.
        taxSlabId: row.taxSlabId,
        createdById: user.id,
      }),
      async (tx, created) => {
        // Guarded: only a still-live, unbooked, not-yet-superseded source can be
        // replaced; a concurrent "New version" or slot block makes this 0. The
        // copy was built from `row`, so an in-place edit or a proforma raised
        // since we read it also makes this 0 (no stale copy, no invoice left
        // behind on a superseded quote).
        const { count } = await tx.salesQuotation.updateMany({
          where: {
            id,
            supersededById: null,
            bookingId: null,
            status: { in: ["APPROVED", "SENT"] },
            revisionCount: row.revisionCount,
            invoiceId: row.invoiceId,
          },
          data: { supersededById: created.id, supersededAt: new Date() },
        });
        if (count === 0) throw new VersionConflictError();
        if (revokeLinks.length) {
          await tx.quoteShareLink.updateMany({
            where: { id: { in: revokeLinks.map((l) => l.id) }, status: "ACTIVE" },
            data: { status: "REVOKED" },
          });
          await tx.salesQuotation.updateMany({
            where: { id, shareLinkToken: { in: revokeLinks.map((l) => l.token) } },
            data: { shareLinkToken: null },
          });
        }
        // The "<new> from <old>" note is also how quotes copied before supersede
        // tracking are recognised as replaced (lib/sales/quote-revision.ts).
        await tx.salesQuotationTransition.create({
          data: {
            quotationId: created.id,
            fromStatus: null,
            toStatus: "DRAFT",
            actorId: user.id,
            note: `${created.quoteNumber} from ${row.quoteNumber}`,
          },
        });
        await tx.salesQuotationTransition.create({
          data: {
            quotationId: id,
            fromStatus: row.status,
            toStatus: row.status,
            actorId: user.id,
            note: `Replaced by newer version ${created.quoteNumber}`,
          },
        });
      }
    );
  } catch (e) {
    if (e instanceof VersionConflictError)
      return {
        success: false,
        error: "This quote changed while you were working (it was edited, invoiced, booked or a newer version was made). Refresh and try again.",
      };
    throw e;
  }
  logActivity({
    userId: user.id,
    action: "QUOTATION_VERSIONED",
    entityType: "SalesQuotation",
    entityId: id,
    changes: { newQuotationId: clone.id, newQuoteNumber: clone.quoteNumber },
  });
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${id}`);
  if (row.leadId) revalidatePath(`/leads/${row.leadId}`);
  return { success: true, data: { id: clone.id } };
}

// ------------------------------------------------------------
// Delete a draft (housekeeping).
// ------------------------------------------------------------
export async function deleteSalesQuotation(id: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:delete")) return { success: false, error: "Unauthorized" };
  const row = await prisma.salesQuotation.findUnique({ where: { id } });
  if (!row) return { success: false, error: "Quotation not found" };
  // CRM venue scope.
  if (await quoteOutOfScope(user, row.id)) return { success: false, error: "Quotation not found" };
  // A quotation with a blocked slot owns a booking — deleting it would orphan
  // that booking (and leave the slot held). Refuse for everyone, admins included.
  if (row.bookingId)
    return { success: false, error: "This quotation has a blocked slot — cancel the booking before deleting." };
  if (row.status !== "DRAFT" && !isAdmin(user.role))
    return { success: false, error: "Only a draft quotation can be deleted." };
  // Deleting a newer version hands the event back to the quote it replaced.
  await prisma.$transaction([
    prisma.salesQuotation.updateMany({
      where: { supersededById: id },
      data: { supersededById: null, supersededAt: null },
    }),
    prisma.salesQuotationTransition.deleteMany({ where: { quotationId: id } }),
    prisma.salesQuotation.delete({ where: { id } }),
  ]);
  revalidatePath("/quotations");
  return { success: true, data: { id } };
}
