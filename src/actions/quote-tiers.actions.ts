"use server";

// ============================================================
// Quote Tiers (Good-Better-Best) — INTERNAL rep builder actions.
// ------------------------------------------------------------
// A rep clones an APPROVED/SENT base quotation into 2-3 priced sibling variants
// sharing a quoteGroupId, then bundles them under one QuoteShareLink with a
// QuoteTier row per APPROVED sibling and shares /q/<token>.
//
// REUSE, don't fork: cloning + pricing go through the existing
// createSalesQuotation / submitSalesQuotation / approveSalesQuotation engine
// (single source of truth for VG-Q numbering, snapshot freeze, segregation of
// duties). This file only adds the group glue + the share-link publish.
//
// RBAC: build actions gate quotes:create; publish gates the same permissions as
// sharing a single quote link (quotes:send / publicquotes:manage /
// quotes:create). Segregation of duties on approve still applies: the builder
// SUBMITS the tiers, a different approver approves them in the normal queue,
// and the rep then publishes from the quote page (getTierGroupForQuotation
// feeds that re-entry point). Only SUPER_ADMIN may submit-and-approve in one go.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { Prisma, type QuoteTierLabel } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { hasPermission } from "@/lib/permissions";
import { quotationInScope, quotationScopeWhere, venueScopeFor, type VenueScope } from "@/lib/crm-venue/scope";
import { shareLinkIdInScope } from "@/lib/crm-venue-sales/share-link-scope";
import { logActivity } from "@/lib/activity-logger";
import { serialize } from "@/lib/utils";
import {
  createSalesQuotation,
  submitSalesQuotation,
  approveSalesQuotation,
} from "@/actions/sales-quotation.actions";
import { type QuotationInput, type QuotationResult } from "@/lib/sales/quotation-calc";
import {
  genQuoteToken,
  TIER_PRESETS,
  resolveTierLabel,
  buildTierComparison,
  buildTierShareCaption,
  type TierWithOutputs,
} from "@/lib/sales/quote-tiers";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; name?: string | null; role?: string };
}

function can(role: string | undefined, perm: string): boolean {
  return !!role && hasPermission(role, perm);
}

// CRM venue scope: a tier group is in scope only when it has options and every
// one of them is (tiers copy the base quote's venue). Always true, with no
// query, for unscoped roles.
async function tierGroupInScope(scope: VenueScope, quoteGroupId: string): Promise<boolean> {
  if (!scope.scoped) return true;
  const [all, inScope] = await Promise.all([
    prisma.salesQuotation.count({ where: tierSiblingsWhere(quoteGroupId) }),
    prisma.salesQuotation.count({ where: { AND: [tierSiblingsWhere(quoteGroupId), quotationScopeWhere(scope)] } }),
  ]);
  return all > 0 && all === inScope;
}

/** Who may publish a tier link: the same people who may share one quote link. */
const PUBLISH_PERMS = ["publicquotes:manage", "quotes:send", "quotes:create"];
function canPublish(role: string | undefined): boolean {
  return PUBLISH_PERMS.some((p) => can(role, p));
}

/** The priced tier options of a group (the original quote carries no tierLabel). */
function tierSiblingsWhere(quoteGroupId: string): Prisma.SalesQuotationWhereInput {
  return { quoteGroupId, tierLabel: { not: null } };
}

function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "https://app.theveloriagrand.com";
}

const PRESET_BY_ORDER = ["SILVER", "GOLD", "PLATINUM"] as const;

interface CaptionSibling {
  id: string;
  tierLabel: string | null;
  outputsJson: unknown;
  clientName: string | null;
  occasion: string | null;
  eventDate: Date | null;
}

/** The WhatsApp caption for a tier set's link (siblings in creation order). */
function tierCaption(siblings: CaptionSibling[], url: string): string {
  const headline = siblings[0];
  return buildTierShareCaption(
    { clientName: headline?.clientName ?? null, occasion: headline?.occasion ?? null, eventDate: headline?.eventDate ?? null, url },
    buildTierComparison(
      siblings.map((s, i) => {
        const preset = TIER_PRESETS[PRESET_BY_ORDER[Math.min(i, 2)]];
        return {
          quotationId: s.id,
          label: resolveTierLabel(s.tierLabel ?? preset.label),
          displayName: s.tierLabel || preset.displayName,
          order: i,
          isRecommended: preset.isRecommended,
          isSelected: false,
          outputs: (s.outputsJson as unknown as QuotationResult) ?? null,
        } as TierWithOutputs;
      })
    )
  );
}

export interface TierSpec {
  /** "SILVER" | "GOLD" | "PLATINUM" | "CUSTOM" (free displayName allowed). */
  label?: string;
  displayName?: string;
  /** The calculator inputs for this tier (priced via computeQuotation). */
  input: QuotationInput;
  isRecommended?: boolean;
}

// ============================================================
// createTierGroup — clone the base into N DRAFT siblings under one quoteGroupId.
// ============================================================
export async function createTierGroup(
  baseQuotationId: string,
  tiers: TierSpec[],
  opts?: { startOver?: boolean }
): Promise<Result<{ quoteGroupId: string; quotationIds: string[] }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:create"))
    return { success: false, error: "You don't have permission to build quote tiers." };
  if (!tiers || tiers.length < 1) return { success: false, error: "Add at least one tier." };
  if (tiers.length > 4) return { success: false, error: "A tier group can have at most 4 tiers." };

  const base = await prisma.salesQuotation.findUnique({
    where: { id: baseQuotationId },
    select: {
      id: true,
      status: true,
      quoteGroupId: true,
      clientName: true,
      clientPhone: true,
      clientEmail: true,
      clientAddress: true,
      occasion: true,
      eventDate: true,
      timeSlot: true,
      leadId: true,
      contactId: true,
      venueId: true,
      customVenueName: true,
      inputsJson: true,
      notes: true,
      tierLabel: true,
      supersededById: true,
    },
  });
  if (!base) return { success: false, error: "Base quotation not found." };
  // CRM venue scope.
  if (!(await quotationInScope(await venueScopeFor(user), base.id)))
    return { success: false, error: "Base quotation not found." };
  if (base.supersededById)
    return { success: false, error: "A newer version of this quote exists. Build tiers from the latest version." };
  if (base.status !== "APPROVED" && base.status !== "SENT")
    return { success: false, error: "Only an approved or sent quotation can seed a tier group." };
  if (base.tierLabel)
    return {
      success: false,
      error: "This quote is one option of a tier set. Open the original quote to build tiers.",
    };

  // The original quote carries its group id, so the quote page can find the
  // tiers it seeded and publish them once they are approved. Clicking Create
  // again used to mint a brand-new group every time (another 2-4 quotes in the
  // approvals queue); now an existing set must be published, or replaced on
  // purpose with startOver.
  if (base.quoteGroupId && !opts?.startOver) {
    const existing = await prisma.salesQuotation.count({ where: tierSiblingsWhere(base.quoteGroupId) });
    if (existing > 0)
      return {
        success: false,
        error: "This quote already has a tier set. Publish it below, or choose Start a new set.",
      };
  }
  const quoteGroupId =
    base.quoteGroupId && !opts?.startOver ? base.quoteGroupId : `qg_${genQuoteToken().slice(0, 18)}`;
  const quotationIds: string[] = [];

  try {
    // Stamp the original first, so even a half-built set stays visible (and
    // replaceable) on its page.
    if (base.quoteGroupId !== quoteGroupId) {
      await prisma.salesQuotation.update({ where: { id: baseQuotationId }, data: { quoteGroupId } });
    }
    // Loop SEQUENTIALLY (not Promise.all) — each createSalesQuotation allocates a
    // VG-Q number inside its own Serializable txn; concurrency would thrash retries.
    for (const t of tiers) {
      const meta = {
        clientName: base.clientName ?? undefined,
        clientPhone: base.clientPhone ?? undefined,
        clientEmail: base.clientEmail ?? undefined,
        clientAddress: base.clientAddress ?? undefined,
        occasion: base.occasion ?? undefined,
        eventDate: base.eventDate ?? undefined,
        timeSlot: base.timeSlot ?? undefined,
        notes: base.notes ?? undefined,
        leadId: base.leadId ?? undefined,
        contactId: base.contactId ?? undefined,
        venueId: base.venueId ?? undefined,
        // An outside venue: every tier keeps its name and the GST rate chosen
        // on the original (the server ignores a rate sent with the tier input).
        ...(!base.venueId && base.customVenueName
          ? {
              customVenueName: base.customVenueName,
              customTaxRate: (base.inputsJson as { taxRate?: number } | null)?.taxRate ?? null,
            }
          : {}),
      };
      // A tier is an option of the original's event, so the one-quote-per-lead
      // rule lets it through; the group + label are written with the row.
      const label = resolveTierLabel(t.label ?? t.displayName);
      const created = await createSalesQuotation(t.input, meta, {
        tierOf: { quotationId: baseQuotationId, quoteGroupId, label: t.displayName?.trim() || label },
      });
      if (!created.success) return { success: false, error: created.error };
      const newId = created.data.id;
      quotationIds.push(newId);
    }

    after(() =>
      logActivity({
        userId: user.id,
        action: "QUOTE_TIER_GROUP_CREATED",
        entityType: "SalesQuotation",
        entityId: baseQuotationId,
        changes: { quoteGroupId, tierCount: quotationIds.length },
      })
    );

    revalidatePath(`/quotations/${baseQuotationId}`);
    return { success: true, data: { quoteGroupId, quotationIds } };
  } catch (e) {
    console.error("[CREATE_TIER_GROUP_ERROR]", e);
    return { success: false, error: "Could not build the tier group. Please try again." };
  }
}

// ============================================================
// submitAndApproveTier — send ONE sibling for approval, and approve it straight
// away only where segregation of duties allows (approveSalesQuotation refuses
// the submitter unless SUPER_ADMIN). This used to try to self-approve for every
// approver and report failure, so the builder never reached publish. A tier
// left PENDING_APPROVAL is a normal outcome, not an error: a manager approves it
// in the queue and the rep publishes from the quote page.
// ============================================================
export async function submitAndApproveTier(
  quotationId: string
): Promise<Result<{ status: "APPROVED" | "PENDING_APPROVAL" }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:create"))
    return { success: false, error: "Unauthorized" };

  const q = await prisma.salesQuotation.findUnique({
    where: { id: quotationId },
    select: { status: true },
  });
  if (!q) return { success: false, error: "Tier quotation not found." };
  // CRM venue scope.
  if (!(await quotationInScope(await venueScopeFor(user), quotationId)))
    return { success: false, error: "Tier quotation not found." };
  if (q.status === "APPROVED" || q.status === "SENT") return { success: true, data: { status: "APPROVED" } };

  if (q.status === "DRAFT") {
    const submitted = await submitSalesQuotation(quotationId);
    if (!submitted.success) return { success: false, error: submitted.error };
  }
  const now = await prisma.salesQuotation.findUnique({
    where: { id: quotationId },
    select: { status: true, submittedById: true },
  });
  const mayApprove =
    can(user.role, "quotes:approve") &&
    now?.status === "PENDING_APPROVAL" &&
    (now.submittedById !== user.id || user.role === "SUPER_ADMIN");
  if (mayApprove) {
    const approved = await approveSalesQuotation(quotationId);
    if (approved.success) return { success: true, data: { status: "APPROVED" } };
    console.error("[TIER_APPROVE_ERROR]", approved.error);
  }
  return { success: true, data: { status: "PENDING_APPROVAL" } };
}

// ============================================================
// setRecommendedTier — flag one published tier as the anchor (presentational).
// ============================================================
export async function setRecommendedTier(
  shareLinkId: string,
  quotationId: string
): Promise<Result<{ updated: boolean }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "publicquotes:manage"))
    return { success: false, error: "Unauthorized" };
  // CRM venue scope.
  if (!(await shareLinkIdInScope(await venueScopeFor(user), shareLinkId)))
    return { success: false, error: "Share link not found." };
  try {
    await prisma.$transaction([
      prisma.quoteTier.updateMany({ where: { shareLinkId }, data: { isRecommended: false } }),
      prisma.quoteTier.updateMany({ where: { shareLinkId, quotationId }, data: { isRecommended: true } }),
    ]);
    return { success: true, data: { updated: true } };
  } catch (e) {
    console.error("[SET_RECOMMENDED_TIER_ERROR]", e);
    return { success: false, error: "Could not update the recommended tier." };
  }
}

// ============================================================
// removeTier — drop a tier row from a published link (does not delete the quote).
// ============================================================
export async function removeTier(
  shareLinkId: string,
  quotationId: string
): Promise<Result<{ removed: boolean }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "publicquotes:manage"))
    return { success: false, error: "Unauthorized" };
  // CRM venue scope.
  if (!(await shareLinkIdInScope(await venueScopeFor(user), shareLinkId)))
    return { success: false, error: "Share link not found." };
  try {
    await prisma.quoteTier.deleteMany({ where: { shareLinkId, quotationId } });
    return { success: true, data: { removed: true } };
  } catch (e) {
    console.error("[REMOVE_TIER_ERROR]", e);
    return { success: false, error: "Could not remove the tier." };
  }
}

// ============================================================
// publishTierShareLink — mint a QuoteShareLink for the group + one QuoteTier per
// APPROVED sibling. Requires every included sibling to be APPROVED/SENT (frozen
// outputsJson) so the public page + selectTier price from the snapshot, never a
// recompute.
// ============================================================
export interface PublishTierOptions {
  /** override the auto preset display names / order / recommended flag. */
  tierMeta?: { quotationId: string; displayName?: string; order?: number; isRecommended?: boolean }[];
  showSocialProof?: boolean;
  expiresAt?: string | null;
}

export async function publishTierShareLink(
  quoteGroupId: string,
  opts?: PublishTierOptions
): Promise<Result<{ shareLinkId: string; token: string; url: string; caption: string }>> {
  const user = await requireUser();
  if (!user || !canPublish(user.role))
    return { success: false, error: "You don't have permission to publish a tier link." };
  // CRM venue scope.
  if (!(await tierGroupInScope(await venueScopeFor(user), quoteGroupId)))
    return { success: false, error: "No tiers found for this group." };

  const siblings = await prisma.salesQuotation.findMany({
    where: tierSiblingsWhere(quoteGroupId),
    select: {
      id: true,
      status: true,
      tierLabel: true,
      grandTotal: true,
      outputsJson: true,
      clientName: true,
      clientPhone: true,
      occasion: true,
      eventDate: true,
      timeSlot: true,
      leadId: true,
      contactId: true,
      venueId: true,
    },
    orderBy: { createdAt: "asc" },
  });
  if (siblings.length === 0) return { success: false, error: "No tiers found for this group." };

  const notReady = siblings.filter((s) => s.status !== "APPROVED" && s.status !== "SENT");
  if (notReady.length > 0)
    return {
      success: false,
      error: `${notReady.length} tier(s) still need approval before publishing.`,
    };

  const headline = siblings[0];
  const presetByOrder = PRESET_BY_ORDER;
  const captionFor = (url: string) => tierCaption(siblings, url);

  // Idempotent: a second Publish click hands back the live link instead of
  // minting another one for the same set.
  const existing = await prisma.quoteShareLink.findFirst({
    where: { quoteGroupId, status: "ACTIVE", tiers: { some: {} } },
    orderBy: { createdAt: "desc" },
    select: { id: true, token: true, expiresAt: true },
  });
  if (existing && (!existing.expiresAt || existing.expiresAt.getTime() > Date.now())) {
    const url = `${appUrl()}/q/${existing.token}`;
    return { success: true, data: { shareLinkId: existing.id, token: existing.token, url, caption: captionFor(url) } };
  }

  const anyRecommendedOverride = !!opts?.tierMeta?.some((m) => m.isRecommended);
  try {
    const token = genQuoteToken();
    const result = await prisma.$transaction(async (tx) => {
      const link = await tx.quoteShareLink.create({
        data: {
          token,
          status: "ACTIVE",
          quoteGroupId,
          primaryQuotationId: headline.id,
          leadId: headline.leadId || null,
          contactId: headline.contactId || null,
          venueId: headline.venueId || null,
          clientName: headline.clientName || null,
          clientPhone: headline.clientPhone || null,
          occasion: headline.occasion || null,
          eventDate: headline.eventDate || null,
          timeSlot: headline.timeSlot || null,
          grandTotal: headline.grandTotal ?? new Prisma.Decimal(0),
          showSocialProof: opts?.showSocialProof ?? true,
          expiresAt: opts?.expiresAt ? new Date(opts.expiresAt) : null,
          createdById: user.id,
        },
        select: { id: true },
      });

      for (let i = 0; i < siblings.length; i++) {
        const s = siblings[i];
        const override = opts?.tierMeta?.find((m) => m.quotationId === s.id);
        const preset = TIER_PRESETS[presetByOrder[Math.min(i, 2)]];
        const label: QuoteTierLabel = resolveTierLabel(s.tierLabel ?? preset.label);
        await tx.quoteTier.create({
          data: {
            shareLinkId: link.id,
            label,
            displayName: override?.displayName?.trim() || s.tierLabel || preset.displayName,
            order: override?.order ?? i,
            quotationId: s.id,
            grandTotal: s.grandTotal ?? new Prisma.Decimal(0),
            // A rep-chosen recommended option replaces the preset one.
            isRecommended: override?.isRecommended ?? (anyRecommendedOverride ? false : preset.isRecommended),
          },
        });
      }
      return link;
    });

    // Stamp the headline quotation so the rep UI shows "shared".
    await prisma.salesQuotation
      .update({ where: { id: headline.id }, data: { shareLinkToken: token } })
      .catch(() => {});

    // Build the WhatsApp caption from the published comparison (best-effort).
    const url = `${appUrl()}/q/${token}`;
    const caption = captionFor(url);

    after(() =>
      logActivity({
        userId: user.id,
        action: "QUOTE_TIER_LINK_PUBLISHED",
        entityType: "QuoteShareLink",
        entityId: result.id,
        changes: { quoteGroupId, token, tierCount: siblings.length },
      })
    );

    const original = await prisma.salesQuotation.findFirst({
      where: { quoteGroupId, tierLabel: null },
      select: { id: true },
    });
    if (original) revalidatePath(`/quotations/${original.id}`);
    revalidatePath(`/quotations/${headline.id}`);
    return { success: true, data: { shareLinkId: result.id, token, url, caption } };
  } catch (e) {
    console.error("[PUBLISH_TIER_SHARE_LINK_ERROR]", e);
    return { success: false, error: "Could not publish the tier link. Please try again." };
  }
}

// ============================================================
// getTierGroup — rep builder data (siblings + any published link).
// ============================================================
export async function getTierGroup(quoteGroupId: string): Promise<Result<unknown>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:read")) return { success: false, error: "Unauthorized" };
  // CRM venue scope.
  if (!(await tierGroupInScope(await venueScopeFor(user), quoteGroupId)))
    return { success: false, error: "Could not load the tier group." };
  try {
    const [siblings, link] = await Promise.all([
      prisma.salesQuotation.findMany({
        where: tierSiblingsWhere(quoteGroupId),
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quoteNumber: true,
          status: true,
          tierLabel: true,
          grandTotal: true,
          guestCount: true,
          outputsJson: true,
        },
      }),
      prisma.quoteShareLink.findFirst({
        where: { quoteGroupId, status: "ACTIVE", tiers: { some: {} } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          token: true,
          status: true,
          viewCount: true,
          firstViewedAt: true,
          lastViewedAt: true,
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
      }),
    ]);
    return {
      success: true,
      data: serialize({
        quoteGroupId,
        siblings,
        link: link ? { ...link, url: `${appUrl()}/q/${link.token}` } : null,
      }),
    };
  } catch (e) {
    console.error("[GET_TIER_GROUP_ERROR]", e);
    return { success: false, error: "Could not load the tier group." };
  }
}

// ============================================================
// getTierGroupForQuotation — the quote page's view of the tier set it seeded:
// each option's status and the live link, so the rep can publish once a
// manager has approved the options (the re-entry point the builder lacked).
// ============================================================
export interface TierGroupSummary {
  quoteGroupId: string;
  /** True when this quote is itself one option of the set (not the original). */
  isTierOption: boolean;
  tiers: { id: string; quoteNumber: string; status: string; tierLabel: string | null; grandTotal: number }[];
  link: { id: string; url: string; caption: string } | null;
}

export async function getTierGroupForQuotation(
  quotationId: string
): Promise<Result<TierGroupSummary | null>> {
  const user = await requireUser();
  if (!user || !can(user.role, "quotes:read")) return { success: false, error: "Unauthorized" };
  try {
    const q = await prisma.salesQuotation.findUnique({
      where: { id: quotationId },
      select: { quoteGroupId: true, tierLabel: true },
    });
    if (!q?.quoteGroupId) return { success: true, data: null };
    const quoteGroupId = q.quoteGroupId;
    // CRM venue scope: nothing for another venue's quote.
    if (!(await tierGroupInScope(await venueScopeFor(user), quoteGroupId))) return { success: true, data: null };
    const [siblings, link] = await Promise.all([
      prisma.salesQuotation.findMany({
        where: tierSiblingsWhere(quoteGroupId),
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quoteNumber: true,
          status: true,
          tierLabel: true,
          grandTotal: true,
          outputsJson: true,
          clientName: true,
          occasion: true,
          eventDate: true,
        },
      }),
      prisma.quoteShareLink.findFirst({
        where: { quoteGroupId, status: "ACTIVE", tiers: { some: {} } },
        orderBy: { createdAt: "desc" },
        select: { id: true, token: true, expiresAt: true },
      }),
    ]);
    if (siblings.length === 0) return { success: true, data: null };
    const live = link && (!link.expiresAt || link.expiresAt.getTime() > Date.now()) ? link : null;
    const url = live ? `${appUrl()}/q/${live.token}` : null;
    return {
      success: true,
      data: {
        quoteGroupId,
        isTierOption: !!q.tierLabel,
        tiers: siblings.map((s) => ({
          id: s.id,
          quoteNumber: s.quoteNumber,
          status: s.status,
          tierLabel: s.tierLabel,
          grandTotal: Number(s.grandTotal ?? 0),
        })),
        link: live && url ? { id: live.id, url, caption: tierCaption(siblings, url) } : null,
      },
    };
  } catch (e) {
    console.error("[GET_TIER_GROUP_FOR_QUOTATION_ERROR]", e);
    return { success: false, error: "Could not load the tier set." };
  }
}

// ============================================================
// revokeTierShareLink — REVOKE a published tier link.
// ============================================================
export async function revokeTierShareLink(shareLinkId: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !can(user.role, "publicquotes:manage"))
    return { success: false, error: "Unauthorized" };
  try {
    const link = await prisma.quoteShareLink.findUnique({
      where: { id: shareLinkId },
      select: { id: true, status: true, primaryQuotationId: true, token: true },
    });
    if (!link) return { success: false, error: "Share link not found." };
    // CRM venue scope.
    if (!(await shareLinkIdInScope(await venueScopeFor(user), shareLinkId)))
      return { success: false, error: "Share link not found." };
    if (link.status !== "REVOKED")
      await prisma.quoteShareLink.update({ where: { id: shareLinkId }, data: { status: "REVOKED" } });
    if (link.primaryQuotationId)
      await prisma.salesQuotation
        .updateMany({
          where: { id: link.primaryQuotationId, shareLinkToken: link.token },
          data: { shareLinkToken: null },
        })
        .catch(() => {});
    return { success: true, data: { id: shareLinkId } };
  } catch (e) {
    console.error("[REVOKE_TIER_SHARE_LINK_ERROR]", e);
    return { success: false, error: "Could not revoke the tier link." };
  }
}
