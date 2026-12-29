"use server";

import { auth } from "@/../auth";
import { Prisma } from "@prisma/client";
import { closedDays, closedOnForWin, closedOnToSave } from "@/lib/crm/closed-days.server";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

import { guardLeadStatusChange } from "@/lib/crm/lead-status";
import { recordLeadChange } from "@/lib/crm/lead-history";
import { LOST_REASON_NEEDED, lostHistoryNote, lostLeadData, lostReasonOf, reopenedLeadData } from "@/lib/crm/lost-reasons";
import { stampsForStatus, WON_BOOKING_GAP } from "@/lib/marketing/lead-status-rules";
import { salesStatusProblems, saveUnpaidReason, wonNeedsReason } from "@/lib/sales-ops/status-gate.server";
import { wonBookingError, wonBookingLeadData, type WonBookingInput } from "@/lib/crm/won-booking";
import { serialize } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import { requestApprovalIfNeeded } from "@/lib/approval-engine";
import { velosOnDealStage } from "@/lib/velos/triggers";
import { calculateLeadScore } from "@/lib/lead-scoring";
import { utcDayRange } from "@/lib/sales/slot-util";
import { releaseLapsedHoldsForSlot } from "@/lib/holds/release-lapsed-holds";
import { resolveTeamView } from "@/lib/crm/lead-filters";
import { leadViewer } from "@/lib/crm/lead-viewer";
import { UNSORTED } from "@/lib/crm/sales-team";
import { isVenueScopedRole } from "@/lib/roles";
import { venueScopeFor, venueInScope, leadInScope, leadScopeWhere } from "@/lib/crm-venue/scope";
import { CRM_OUT_OF_SCOPE_VENUE } from "@/lib/crm-venue-leads/guards";
import { dealScopeWhere } from "@/lib/crm-venue-leads/where";
import { dealInScope } from "@/lib/crm-venue-leads/ids";

/**
 * The deal filter for one sales team's board: a rep in a team sees only their
 * team's deals; a manager sees the team they picked (or every deal); a rep in
 * no team keeps the whole board as before. Returns the resolved team too.
 */
async function pipelineTeamScope(
  user: { id?: string | null; role?: string | null },
  requested?: string | null,
): Promise<{ team: string | null; dealWhere: Prisma.DealWhereInput }> {
  // CRM venue scope: a venue-scoped user's board is their venues' deals (and
  // their own), never a sales team's and never the whole company's.
  const scope = await venueScopeFor(user);
  // A hidden or trashed lead takes its deal off the board with it.
  const live: Prisma.DealWhereInput = { lead: { deletedAt: null } };
  if (scope.scoped) return { team: null, dealWhere: { AND: [live, dealScopeWhere(scope)] } };
  const team = resolveTeamView(await leadViewer(user), requested);
  if (!team) return { team: null, dealWhere: live };
  return { team, dealWhere: { lead: { deletedAt: null, salesTeam: team === UNSORTED ? null : team } } };
}

// ============================================================
// Open-funnel status ordering (mirrors the LeadStatus enum). Used to avoid
// backward-clobbering a lead's status when a deal is created/moved/deleted.
// ============================================================

const STATUS_ORDER = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
] as const;

function statusRank(status: string | null | undefined): number {
  const i = STATUS_ORDER.indexOf((status ?? "") as (typeof STATUS_ORDER)[number]);
  return i === -1 ? 0 : i;
}

// Map an open (non-won/non-lost) pipeline stage to a sensible lead status by its
// position in the pipeline: early stages → QUALIFIED, later stages → PROPOSAL_SENT
// / NEGOTIATION. Used so dragging a deal forward/backward labels the lead sanely.
function openStageToLeadStatus(
  stageOrder: number,
  totalOpenStages: number
): "QUALIFIED" | "PROPOSAL_SENT" | "NEGOTIATION" {
  if (totalOpenStages <= 0) return "QUALIFIED";
  const frac = stageOrder / Math.max(totalOpenStages - 1, 1);
  if (frac >= 0.66) return "NEGOTIATION";
  if (frac >= 0.33) return "PROPOSAL_SENT";
  return "QUALIFIED";
}

// Recompute and persist a lead's score for a (possibly) new status, matching the
// calculateLeadScore input shape used in lead.actions.ts.
async function recomputeLeadScore(
  tx: Prisma.TransactionClient,
  leadId: string,
  status: string
) {
  const lead = await tx.lead.findUnique({ where: { id: leadId } });
  if (!lead) return;
  const score = calculateLeadScore({
    estimatedValue: lead.estimatedValue ? Number(lead.estimatedValue) : null,
    eventDate: lead.eventDate as Date | null,
    followUpDate: lead.followUpDate as Date | null,
    source: lead.source as string | null,
    guestCount: lead.guestCount as number | null,
    status,
    createdAt: lead.createdAt as Date | null,
  });
  await tx.lead.update({ where: { id: leadId }, data: { score } });
}

// ============================================================
// Types
// ============================================================

type CreateDealInput = {
  title: string;
  leadId: string;
  stageId: string;
  value: number;
  probability?: number;
  expectedCloseDate?: Date | null;
  assignedToId?: string | null;
  notes?: string | null;
};

type UpdateDealInput = {
  title?: string;
  value?: number;
  probability?: number;
  expectedCloseDate?: Date | null;
  assignedToId?: string | null;
  notes?: string | null;
  lostReason?: string | null;
};

type CreateStageInput = {
  name: string;
  color?: string;
  isWonStage?: boolean;
  isLostStage?: boolean;
};

type UpdateStageInput = {
  name?: string;
  color?: string;
};

// ============================================================
// Get Pipeline Stages (with Deals)
// ============================================================

export async function getPipelineStages(opts?: { team?: string | null }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const { team, dealWhere } = await pipelineTeamScope(session.user, opts?.team);
    const stages = await prisma.pipelineStage.findMany({
      orderBy: { order: "asc" },
      include: {
        deals: {
          where: dealWhere,
          orderBy: { orderInStage: "asc" },
          include: {
            lead: {
              select: {
                id: true,
                title: true,
                source: true,
                eventType: true,
                eventDate: true,
                guestCount: true,
                estimatedValue: true,
                // Pull the contact in the SAME query — previously this was a
                // separate findUnique per deal (a classic N+1 on the board).
                contact: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    phone: true,
                    company: true,
                  },
                },
              },
            },
            assignedTo: {
              select: {
                id: true,
                name: true,
                email: true,
                image: true,
              },
            },
            stage: {
              select: {
                id: true,
                name: true,
                color: true,
                isWonStage: true,
                isLostStage: true,
              },
            },
          },
        },
      },
    });

    // "Won" on a card is the day the lead closed, as on the Leads page.
    const closed = await closedDays(stages.flatMap((st) => st.deals.flatMap((d) => (d.wonDate ? [d.leadId] : []))));

    // Reshape in memory — the contact now arrives via the lead include above.
    const stagesWithContacts = stages.map((stage) => ({
      ...stage,
      deals: stage.deals.map((deal) => {
        const { contact, ...leadRest } = deal.lead ?? { contact: null };
        return {
          ...deal,
          lead: deal.lead ? leadRest : deal.lead,
          value: Number(deal.value),
          wonDate: closed.get(deal.leadId)?.at ?? deal.wonDate,
          contact: contact ?? null,
          aiScore: deal.aiScore ?? null,
          aiScoreReason: deal.aiScoreReason ?? null,
          aiFactors: deal.aiFactors ?? null,
          aiScoredAt: deal.aiScoredAt ?? null,
        };
      }),
    }));

    return { success: true as const, data: serialize(stagesWithContacts), team };
  } catch (error) {
    console.error("[GET_PIPELINE_STAGES_ERROR]", error);
    return { success: false as const, error: "Failed to fetch pipeline stages" };
  }
}

// ============================================================
// Create Deal
// ============================================================

export async function createDeal(data: CreateDealInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // Validate lead exists and is not already converted
    const lead = await prisma.lead.findUnique({
      where: { id: data.leadId },
      include: { deal: { select: { id: true } } },
    });

    if (!lead) {
      return { success: false as const, error: "Lead not found" };
    }

    // CRM venue scope: only on a lead they can see, and owned by themselves
    // (no deal reassigning without leads:assign). No-op for other roles.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (!(await leadInScope(scope, data.leadId))) {
        return { success: false as const, error: "Lead not found" };
      }
      if (data.assignedToId && data.assignedToId !== session.user.id && !hasPermission(role, "leads:assign")) {
        return { success: false as const, error: "Only a Sales Head can reassign leads." };
      }
    }

    if (lead.deal) {
      return {
        success: false as const,
        error: "This lead already has an associated deal",
      };
    }

    // Validate stage exists
    const stage = await prisma.pipelineStage.findUnique({
      where: { id: data.stageId },
    });

    if (!stage) {
      return { success: false as const, error: "Pipeline stage not found" };
    }

    // Get the highest orderInStage for the target stage
    const lastDeal = await prisma.deal.findFirst({
      where: { stageId: data.stageId },
      orderBy: { orderInStage: "desc" },
      select: { orderInStage: true },
    });

    const newOrder = (lastDeal?.orderInStage ?? -1) + 1;

    const deal = await prisma.deal.create({
      data: {
        title: data.title,
        leadId: data.leadId,
        stageId: data.stageId,
        value: data.value,
        probability: data.probability ?? 50,
        expectedCloseDate: data.expectedCloseDate ?? null,
        assignedToId: data.assignedToId ?? session.user.id as string,
        notes: data.notes ?? null,
        orderInStage: newOrder,
      },
      include: {
        lead: {
          select: {
            id: true,
            title: true,
            source: true,
            eventType: true,
            eventDate: true,
            contact: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                company: true,
              },
            },
          },
        },
        assignedTo: {
          select: { id: true, name: true, email: true, image: true },
        },
        stage: {
          select: {
            id: true,
            name: true,
            color: true,
            isWonStage: true,
            isLostStage: true,
          },
        },
      },
    });

    // Update lead status to reflect pipeline entry — but only advance it. If the
    // lead is already further along (PROPOSAL_SENT / NEGOTIATION / WON), don't
    // clobber it backward to QUALIFIED. Recompute the score on any change.
    if (statusRank(lead.status) < statusRank("QUALIFIED")) {
      // Creating a deal no longer qualifies a lead by itself. Qualified is a
      // claim we send to Google Ads, so it needs the three facts behind it; a
      // lead without them keeps its current status and the deal is still
      // created — refusing the deal would punish the user for a different rule.
      // Checked inside the transaction, so history names the status it replaces.
      await prisma.$transaction(async (tx) => {
        const guard = await guardLeadStatusChange(tx, data.leadId, "QUALIFIED");
        if (!guard.ok) return;
        await tx.lead.update({
          where: { id: data.leadId },
          data: { status: "QUALIFIED", ...guard.stamps },
        });
        await recordLeadChange(tx, {
          leadId: data.leadId,
          before: { status: guard.from },
          after: { status: "QUALIFIED" },
          via: "pipeline",
          actorId: session.user.id,
          actorName: session.user.name,
        });
        await recomputeLeadScore(tx, data.leadId, "QUALIFIED");
      });
    }

    revalidatePath("/pipeline");
    revalidatePath("/leads");
    return { success: true as const, data: serialize({ ...deal, value: Number(deal.value) }) };
  } catch (error) {
    console.error("[CREATE_DEAL_ERROR]", error);
    return { success: false as const, error: "Failed to create deal" };
  }
}

// ============================================================
// Update Deal
// ============================================================

export async function updateDeal(id: string, data: UpdateDealInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.deal.findUnique({ where: { id } });
    if (!existing) {
      return { success: false as const, error: "Deal not found" };
    }
    // CRM venue scope: only their deals, and no reassigning without
    // leads:assign. No-op for other roles.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (!(await dealInScope(scope, id))) {
        return { success: false as const, error: "Deal not found" };
      }
      if (
        data.assignedToId !== undefined &&
        (data.assignedToId || null) !== (existing.assignedToId || null) &&
        !hasPermission(role, "leads:assign")
      ) {
        return { success: false as const, error: "Only a Sales Head can reassign leads." };
      }
    }

    const updateData: Record<string, unknown> = {};

    if (data.title !== undefined) updateData.title = data.title;
    if (data.value !== undefined) updateData.value = data.value;
    if (data.probability !== undefined) updateData.probability = data.probability;
    if (data.expectedCloseDate !== undefined)
      updateData.expectedCloseDate = data.expectedCloseDate;
    if (data.assignedToId !== undefined)
      updateData.assignedToId = data.assignedToId;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.lostReason !== undefined) updateData.lostReason = data.lostReason;

    const deal = await prisma.deal.update({
      where: { id },
      data: updateData,
      include: {
        lead: {
          select: {
            id: true,
            title: true,
            contact: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                company: true,
              },
            },
          },
        },
        assignedTo: {
          select: { id: true, name: true, email: true, image: true },
        },
        stage: {
          select: {
            id: true,
            name: true,
            color: true,
            isWonStage: true,
            isLostStage: true,
          },
        },
      },
    });

    revalidatePath("/pipeline");
    return { success: true as const, data: serialize({ ...deal, value: Number(deal.value) }) };
  } catch (error) {
    console.error("[UPDATE_DEAL_ERROR]", error);
    return { success: false as const, error: "Failed to update deal" };
  }
}

// ============================================================
// Move Deal (Drag & Drop)
// ============================================================

export async function moveDeal(
  dealId: string,
  newStageId: string,
  newOrderInStage: number,
  /** The booking, when the move is to Won — saved with the move (see won-booking). */
  booking?: WonBookingInput,
  /** Why, when the move is to Lost: a value from LOST_REASONS, and an optional note. */
  lostWhy?: { lostReason?: string; lostNote?: string }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: { id: true, stageId: true, orderInStage: true, leadId: true, assignedToId: true, lead: { select: { id: true, eventDate: true, assignedToId: true, status: true, leadQuality: true, qualityReason: true, lostReason: true } } },
    });

    // CRM venue scope: only their deals (no-op for other roles).
    if (!deal || !(await dealInScope(await venueScopeFor(session.user), dealId))) {
      return { success: false as const, error: "Deal not found" };
    }

    const newStage = await prisma.pipelineStage.findUnique({
      where: { id: newStageId },
      select: { id: true, name: true, order: true, isWonStage: true, isLostStage: true },
    });

    if (!newStage) {
      return { success: false as const, error: "Target stage not found" };
    }

    const won = newStage.isWonStage && booking ? booking : null;
    if (won) {
      const bad = wonBookingError(won);
      if (bad) return { success: false as const, error: bad };
    }

    const closedOn = won?.closedOn && deal.lead ? await closedOnToSave(deal.lead, won.closedOn, role) : null;
    if (closedOn && !closedOn.ok) return { success: false as const, error: closedOn.error };

    // A lead that becomes Lost says why, here as everywhere else.
    const closing = newStage.isLostStage && deal.lead?.status !== "LOST";
    const lost = closing ? lostReasonOf(lostWhy?.lostReason) : null;
    if (closing && !lost) {
      return { success: false as const, error: LOST_REASON_NEEDED, needsLostReason: true as const };
    }

    const reopened = deal.lead && !newStage.isLostStage ? reopenedLeadData(deal.lead) : {};

    // For an open-stage move we map stage position → lead status. Build the
    // ordered list of open stages so we can rank the target within it.
    const openStages = await prisma.pipelineStage.findMany({
      where: { isWonStage: false, isLostStage: false },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    const openIndex = openStages.findIndex((s) => s.id === newStageId);

    // Moving a deal into Won also flips its lead to WON — enforce the same
    // owner-required rule as updateLeadStatus (SCRM-004) so drag-and-drop can't
    // create an un-owned won lead (audit fix).
    if (newStage.isWonStage && !deal.lead?.assignedToId) {
      return { success: false as const, error: "Assign an owner to this lead before moving the deal to Won." };
    }

    const oldStageId = deal.stageId;
    const oldOrder = deal.orderInStage;
    const isMovingStages = oldStageId !== newStageId;

    // A quoted lead has a value; a Won lead has a payment or a reason (switch on only).
    const mapped = isMovingStages && !newStage.isLostStage && !newStage.isWonStage ? openStageToLeadStatus(openIndex === -1 ? 0 : openIndex, openStages.length) : null;
    const target = newStage.isWonStage ? "WON" : mapped && statusRank(mapped) > statusRank(deal.lead?.status) ? mapped : null;
    const problem = target ? (await salesStatusProblems([deal.leadId], target, won?.unpaid)).get(deal.leadId) : undefined;
    if (problem) return { success: false as const, error: problem };
    const askedWhy = !!won?.unpaid && (await wonNeedsReason(deal.leadId));

    await prisma.$transaction(async (tx) => {
      if (isMovingStages) {
        // Decrement orderInStage for deals after the old position in the old stage
        await tx.deal.updateMany({
          where: {
            stageId: oldStageId,
            orderInStage: { gt: oldOrder },
          },
          data: {
            orderInStage: { decrement: 1 },
          },
        });

        // Increment orderInStage for deals at/after the new position in the new stage
        await tx.deal.updateMany({
          where: {
            stageId: newStageId,
            orderInStage: { gte: newOrderInStage },
          },
          data: {
            orderInStage: { increment: 1 },
          },
        });
      } else {
        // Moving within the same stage
        if (newOrderInStage > oldOrder) {
          // Moving down: shift items between old+1 and new up by 1
          await tx.deal.updateMany({
            where: {
              stageId: oldStageId,
              orderInStage: { gt: oldOrder, lte: newOrderInStage },
              id: { not: dealId },
            },
            data: {
              orderInStage: { decrement: 1 },
            },
          });
        } else if (newOrderInStage < oldOrder) {
          // Moving up: shift items between new and old-1 down by 1
          await tx.deal.updateMany({
            where: {
              stageId: oldStageId,
              orderInStage: { gte: newOrderInStage, lt: oldOrder },
              id: { not: dealId },
            },
            data: {
              orderInStage: { increment: 1 },
            },
          });
        }
      }

      // Build the update for the moved deal
      const dealUpdate: Record<string, unknown> = {
        stageId: newStageId,
        orderInStage: newOrderInStage,
      };

      // Set wonDate/lostDate based on stage type
      if (newStage.isWonStage) {
        dealUpdate.wonDate = new Date();
        dealUpdate.lostDate = null;
        dealUpdate.lostReason = null;
      } else if (newStage.isLostStage) {
        dealUpdate.lostDate = new Date();
        dealUpdate.wonDate = null;
        // A lead closed earlier already has its reason: the card shows that one.
        const why = lost?.label ?? (isMovingStages ? deal.lead?.lostReason : null);
        if (why) dealUpdate.lostReason = why;
      } else {
        // Moving to a regular stage - clear won/lost dates
        dealUpdate.wonDate = null;
        dealUpdate.lostDate = null;
        dealUpdate.lostReason = null;
      }

      await tx.deal.update({
        where: { id: dealId },
        data: dealUpdate,
      });

      // Update lead status based on new stage, and recompute the lead score on
      // any status change (matches lead.actions.ts behaviour).
      let nextStatus: string | null = null;
      if (newStage.isWonStage) {
        nextStatus = "WON";
      } else if (newStage.isLostStage) {
        nextStatus = "LOST";
      } else if (isMovingStages) {
        // Map the open stage's position to a sensible status instead of forcing
        // NEGOTIATION on every move (which mislabels backward drags). Never push a
        // lead backward past its current status either.
        const mapped = openStageToLeadStatus(
          openIndex === -1 ? 0 : openIndex,
          openStages.length
        );
        nextStatus =
          statusRank(mapped) >= statusRank(deal.lead?.status) ? mapped : null;
      }

      if (nextStatus) {
        // The booking that came with a Won move is written first, inside this
        // transaction, so the guard below sees it.
        if (nextStatus === "WON" && won) {
          const cur = await tx.lead.findUnique({
            where: { id: deal.leadId },
            select: { bookedAt: true, leadQuality: true },
          });
          const quality = reopened.leadQuality ?? cur?.leadQuality;
          if (quality && quality !== "QUALIFIED" && quality !== "UNREVIEWED") {
            throw new Error(
              "LEAD_STATUS_BLOCKED:This lead is marked junk/duplicate. Change its Lead quality before marking it Won."
            );
          }
          await tx.lead.update({
            where: { id: deal.leadId },
            data: { ...reopened, ...(await wonBookingLeadData(tx, deal.leadId, cur?.bookedAt ?? null, won)), closedOn: closedOn?.closedOn ?? null },
          });
        }
        // Dragging a card is a status change like any other. Won without a
        // booking value, or Qualified without the three facts, is refused here
        // rather than written quietly — the message names what is missing.
        const guard = await guardLeadStatusChange(tx, deal.leadId, nextStatus);
        if (!guard.ok) throw new Error(`LEAD_STATUS_BLOCKED:${guard.error}`);
        await tx.lead.update({
          where: { id: deal.leadId },
          data: {
            status: nextStatus as Prisma.LeadUpdateInput["status"],
            ...guard.stamps,
            ...(closedOn?.closedOn ? { closedOn: closedOn.closedOn } : {}), // the day picked in the Won box
            ...(lost
              ? lostLeadData(lost, deal.lead?.leadQuality)
              : won // already written with the booking, which then set the quality to Qualified
                ? {}
                : reopened),
          },
        });
        await recordLeadChange(tx, {
          leadId: deal.leadId,
          before: { status: guard.from },
          after: { status: nextStatus },
          via: "pipeline",
          actorId: session.user.id,
          actorName: session.user.name,
          note: lost ? lostHistoryNote(lost, lostWhy?.lostNote) : null,
        });
        await recomputeLeadScore(tx, deal.leadId, nextStatus);
      }
    });

    if (askedWhy) await saveUnpaidReason(deal.leadId, won?.unpaid, { id: session.user.id as string, name: session.user.name });

    // When a deal is marked Won, raise an approval request for managerial
    // sign-off if it matches an active rule (e.g. value over a threshold).
    // Non-blocking oversight: the move has already been committed.
    if (newStage.isWonStage) {
      try {
        await requestApprovalIfNeeded(
          "DEAL",
          dealId,
          session.user.id as string
        );
      } catch (e) {
        console.error("[DEAL_APPROVAL_ERROR]", e);
      }
    }

    // Velos: award the stage event to the deal owner (idempotent per deal+stage),
    // or claw back sale-side points if the deal was lost. Best-effort — wrapped so
    // a points failure can never affect the move (which is already committed).
    if (isMovingStages) {
      await velosOnDealStage({
        dealId,
        ownerId: deal.assignedToId ?? deal.lead?.assignedToId ?? null,
        stageName: newStage.name,
        isLostStage: newStage.isLostStage,
      });
    }

    revalidatePath("/pipeline");
    revalidatePath("/leads");
    revalidatePath("/approvals");
    return {
      success: true as const,
      data: {
        dealId,
        newStageId,
        newOrderInStage,
        isWonStage: newStage.isWonStage,
        isLostStage: newStage.isLostStage,
      },
    };
  } catch (error) {
    // A refused status change is a message for the user, not a server fault:
    // it names the field that is missing so the card can be dragged again once
    // it is filled in.
    if (error instanceof Error && error.message.startsWith("LEAD_STATUS_BLOCKED:")) {
      const message = error.message.slice("LEAD_STATUS_BLOCKED:".length);
      return {
        success: false as const,
        error: message,
        // Only the booking value is missing: the board asks for it and moves
        // the card again with it, instead of just refusing.
        needsBookingValue: message.includes(WON_BOOKING_GAP) && !booking,
      };
    }
    console.error("[MOVE_DEAL_ERROR]", error);
    return { success: false as const, error: "Failed to move deal" };
  }
}

// ============================================================
// Get Single Deal
// ============================================================

export async function getDeal(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const deal = await prisma.deal.findUnique({
      where: { id },
      include: {
        lead: {
          include: {
            contact: true,
            createdBy: {
              select: { id: true, name: true, email: true },
            },
          },
        },
        assignedTo: {
          select: { id: true, name: true, email: true, image: true },
        },
        stage: true,
      },
    });

    // CRM venue scope: only their deals (no-op for other roles).
    if (!deal || !(await dealInScope(await venueScopeFor(session.user), id))) {
      return { success: false as const, error: "Deal not found" };
    }

    return { success: true as const, data: serialize({ ...deal, value: Number(deal.value) }) };
  } catch (error) {
    console.error("[GET_DEAL_ERROR]", error);
    return { success: false as const, error: "Failed to fetch deal" };
  }
}

// ============================================================
// Delete Deal
// ============================================================

export async function deleteDeal(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // CRM venue scope: a venue-scoped user does not delete deals.
    if (isVenueScopedRole(role)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const deal = await prisma.deal.findUnique({
      where: { id },
      select: { id: true, leadId: true, lead: { select: { status: true } } },
    });

    if (!deal) {
      return { success: false as const, error: "Deal not found" };
    }

    await prisma.$transaction(async (tx) => {
      await tx.deal.delete({ where: { id } });
      // Don't downgrade the lead's status on deal deletion — a WON lead must not
      // be bumped back to QUALIFIED. Leave the status as-is; just recompute its
      // score in case scoring inputs depend on the (unchanged) status.
      await recomputeLeadScore(tx, deal.leadId, deal.lead?.status ?? "QUALIFIED");
    });

    revalidatePath("/pipeline");
    revalidatePath("/leads");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[DELETE_DEAL_ERROR]", error);
    return { success: false as const, error: "Failed to delete deal" };
  }
}

// ============================================================
// Create Pipeline Stage
// ============================================================

export async function createPipelineStage(data: CreateStageInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:manage")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // Get the highest order
    const lastStage = await prisma.pipelineStage.findFirst({
      orderBy: { order: "desc" },
      select: { order: true },
    });

    const newOrder = (lastStage?.order ?? -1) + 1;

    const stage = await prisma.pipelineStage.create({
      data: {
        name: data.name,
        color: data.color ?? "#6366f1",
        order: newOrder,
        isWonStage: data.isWonStage ?? false,
        isLostStage: data.isLostStage ?? false,
      },
    });

    revalidatePath("/pipeline");
    revalidatePath("/settings/pipeline");
    return { success: true as const, data: serialize(stage) };
  } catch (error) {
    console.error("[CREATE_PIPELINE_STAGE_ERROR]", error);
    return { success: false as const, error: "Failed to create pipeline stage" };
  }
}

// ============================================================
// Update Pipeline Stage
// ============================================================

export async function updatePipelineStage(id: string, data: UpdateStageInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:manage")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.pipelineStage.findUnique({ where: { id } });
    if (!existing) {
      return { success: false as const, error: "Pipeline stage not found" };
    }

    const updateData: Record<string, unknown> = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.color !== undefined) updateData.color = data.color;

    const stage = await prisma.pipelineStage.update({
      where: { id },
      data: updateData,
    });

    revalidatePath("/pipeline");
    revalidatePath("/settings/pipeline");
    return { success: true as const, data: serialize(stage) };
  } catch (error) {
    console.error("[UPDATE_PIPELINE_STAGE_ERROR]", error);
    return { success: false as const, error: "Failed to update pipeline stage" };
  }
}

// ============================================================
// Delete Pipeline Stage
// ============================================================

export async function deletePipelineStage(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:manage")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const stage = await prisma.pipelineStage.findUnique({
      where: { id },
      include: { _count: { select: { deals: true } } },
    });

    if (!stage) {
      return { success: false as const, error: "Pipeline stage not found" };
    }

    if (stage._count.deals > 0) {
      return {
        success: false as const,
        error:
          "Cannot delete a stage that has deals. Move or delete the deals first.",
      };
    }

    if (stage.isWonStage || stage.isLostStage) {
      return {
        success: false as const,
        error: "Cannot delete system stages (Won/Lost).",
      };
    }

    await prisma.$transaction(async (tx) => {
      const deletedOrder = stage.order;

      await tx.pipelineStage.delete({ where: { id } });

      // Reorder remaining stages
      await tx.pipelineStage.updateMany({
        where: { order: { gt: deletedOrder } },
        data: { order: { decrement: 1 } },
      });
    });

    revalidatePath("/pipeline");
    revalidatePath("/settings/pipeline");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[DELETE_PIPELINE_STAGE_ERROR]", error);
    return { success: false as const, error: "Failed to delete pipeline stage" };
  }
}

// ============================================================
// Get Pipeline Stats
// ============================================================

export async function getPipelineStats(opts?: { team?: string | null }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const { dealWhere } = await pipelineTeamScope(session.user, opts?.team);
    const [totalDeals, stages, wonDeals, allDeals] = await Promise.all([
      prisma.deal.count({ where: dealWhere }),
      prisma.pipelineStage.findMany({
        orderBy: { order: "asc" },
        select: {
          id: true,
          name: true,
          color: true,
          isWonStage: true,
          isLostStage: true,
          probability: true,
          _count: { select: { deals: { where: dealWhere } } },
          deals: {
            where: dealWhere,
            select: { value: true, probability: true },
          },
        },
      }),
      prisma.deal.count({
        where: { ...dealWhere, stage: { isWonStage: true } },
      }),
      prisma.deal.aggregate({
        where: dealWhere,
        _sum: { value: true },
      }),
    ]);

    const totalValue = Number(allDeals._sum.value ?? 0);
    const conversionRate =
      totalDeals > 0 ? Math.round((wonDeals / totalDeals) * 100) : 0;

    const stageStats = stages.map((stage) => {
      const totalValue = stage.deals.reduce((sum, deal) => sum + Number(deal.value), 0);
      // Weighted value = Σ value × win-probability (deal's own, falling back to the
      // stage's). Open stages only — won/lost don't carry forecast weight.
      const weightedValue =
        stage.isWonStage || stage.isLostStage
          ? 0
          : stage.deals.reduce((sum, deal) => {
              const p = deal.probability ?? stage.probability ?? 0;
              return sum + Number(deal.value) * (p / 100);
            }, 0);
      return {
        id: stage.id,
        name: stage.name,
        color: stage.color,
        isWonStage: stage.isWonStage,
        isLostStage: stage.isLostStage,
        probability: stage.probability,
        dealCount: stage._count.deals,
        totalValue,
        weightedValue: Math.round(weightedValue),
      };
    });

    // Open (non-won, non-lost) pipeline + its probability-weighted forecast.
    const openValue = stageStats.filter((s) => !s.isWonStage && !s.isLostStage).reduce((sum, s) => sum + s.totalValue, 0);
    const weightedForecast = stageStats.reduce((sum, s) => sum + s.weightedValue, 0);

    return {
      success: true as const,
      data: {
        totalDeals,
        totalValue,
        conversionRate,
        wonDeals,
        openValue,
        weightedForecast,
        stageStats,
      },
    };
  } catch (error) {
    console.error("[GET_PIPELINE_STATS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch pipeline stats" };
  }
}

// ============================================================
// Get Leads Available for Pipeline (not yet converted)
// ============================================================

export async function getAvailableLeads(search?: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const where: Record<string, unknown> = {
      deal: null, // Only leads without a deal
      deletedAt: null, // never resurface a soft-deleted lead in the picker
    };

    if (search?.trim()) {
      where.OR = [
        { title: { contains: search.trim(), mode: "insensitive" } },
        {
          contact: {
            OR: [
              { firstName: { contains: search.trim(), mode: "insensitive" } },
              { lastName: { contains: search.trim(), mode: "insensitive" } },
              { email: { contains: search.trim(), mode: "insensitive" } },
            ],
          },
        },
      ];
    }

    // CRM venue scope: only leads they can see ({} for other roles).
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) where.AND = [leadScopeWhere(scope)];

    const leads = await prisma.lead.findMany({
      where,
      take: 20,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        estimatedValue: true,
        eventType: true,
        source: true,
        contact: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            company: true,
          },
        },
      },
    });

    return { success: true as const, data: serialize(leads) };
  } catch (error) {
    console.error("[GET_AVAILABLE_LEADS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch available leads" };
  }
}

// ============================================================
// Convert Deal to Booking
// ============================================================

export async function convertDealToBooking(data: {
  dealId: string;
  venueId: string;
  eventName: string;
  date: string; // ISO date string
  timeSlot: string;
  guestCount: number;
  totalAmount: number;
  specialRequests?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // Get deal with lead and contact
    const deal = await prisma.deal.findUnique({
      where: { id: data.dealId },
      include: {
        lead: {
          include: {
            contact: { select: { id: true } },
          },
        },
      },
    });

    if (!deal) {
      return { success: false as const, error: "Deal not found" };
    }

    // CRM venue scope: only their deals, booked at one of their venues.
    // No-op for other roles.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (!(await dealInScope(scope, data.dealId))) {
        return { success: false as const, error: "Deal not found" };
      }
      if (!venueInScope(scope, data.venueId)) {
        return { success: false as const, error: CRM_OUT_OF_SCOPE_VENUE };
      }
    }

    if (!deal.lead?.contact?.id) {
      return { success: false as const, error: "Deal has no associated contact" };
    }

    // Check if deal already has a booking
    const existingBooking = await prisma.booking.findUnique({
      where: { dealId: data.dealId },
    });

    if (existingBooking) {
      return {
        success: false as const,
        error: "This deal already has a booking",
      };
    }

    const year = new Date().getFullYear();
    const bkPrefix = `BK-${year}-`;

    // Pin to UTC midnight of the input's calendar day, exactly as createBooking
    // does, so the stored @db.Date day, the blackout match and the clash scan
    // agree on any server timezone. A local setHours(0,0,0,0) moves the day on
    // a non-UTC host, and an exact-equality date filter then matches nothing.
    const srcDate = new Date(data.date);
    const bookingDate = new Date(
      Date.UTC(srcDate.getUTCFullYear(), srcDate.getUTCMonth(), srcDate.getUTCDate())
    );

    if (Number.isNaN(bookingDate.getTime())) {
      return { success: false as const, error: "Invalid event date" };
    }
    // UTC day window for the @db.Date blackout and clash scans (see utcDayRange).
    const { gte: dayGte, lt: dayLt, utcDay } = utcDayRange(bookingDate);

    // Reject past dates (a confirmed booking can't be in the past), comparing
    // UTC calendar days: the day bookingDate is stored as.
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (bookingDate < today) {
      return { success: false as const, error: "Event date cannot be in the past" };
    }

    // Availability + blackout guard — mirror createBooking so a conversion
    // can never double-book a venue/slot or land on a blacked-out date.
    const SLOTS = ["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"] as const;
    const slot = data.timeSlot as (typeof SLOTS)[number];
    if (!SLOTS.includes(slot)) {
      return { success: false as const, error: "Invalid time slot" };
    }
    const slotConflicts: (typeof SLOTS)[number][] =
      slot === "FULL_DAY"
        ? ["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"]
        : [slot, "FULL_DAY"];
    // NOTE: the slot-clash re-check runs INSIDE the Serializable transaction
    // below (not here) to close a TOCTOU race — two concurrent conversions, or a
    // conversion racing createBooking, could otherwise both pass an outside
    // check and double-book the same venue/slot (the DB unique key only catches
    // an identical slot, not a FULL_DAY-vs-partial overlap).
    //
    // Blackouts are matched as createBooking matches them: over the UTC day,
    // bucketed by getUTCDate() (BlackoutDate.date is @db.Date).
    const blackouts = await prisma.blackoutDate.findMany({
      where: {
        venueId: data.venueId,
        date: { gte: dayGte, lt: dayLt },
        OR: [
          { timeSlot: null },
          { timeSlot: slot },
          ...(slot === "FULL_DAY"
            ? [
                { timeSlot: "MORNING" as const },
                { timeSlot: "AFTERNOON" as const },
                { timeSlot: "EVENING" as const },
              ]
            : []),
        ],
      },
      select: { date: true, reason: true },
    });
    const blackout = blackouts.find((b) => new Date(b.date).getUTCDate() === utcDay);
    if (blackout) {
      return {
        success: false as const,
        error: `Venue is blacked out: ${blackout.reason || "No reason specified"}`,
      };
    }

    // A lapsed hold (window passed, no money against it) no longer takes the
    // slot for the availability board, the booking form or customers, but its
    // row still occupies it (and the active-slot unique index). Release it first
    // with the shared guarded cancel; a hold that gained money meanwhile is kept,
    // and the clash check in the transaction below refuses the slot. A release
    // failure is logged, never thrown: that clash check still decides.
    await releaseLapsedHoldsForSlot(data.venueId, bookingDate, slot, now).catch((e) => {
      console.error("[CONVERT_DEAL_LAPSED_RELEASE_ERROR]", e);
    });

    // Create booking in a transaction. The booking number is allocated INSIDE
    // the txn (count + create together) and the whole txn is retried on a P2002
    // unique-violation, so two concurrent conversions can't claim the same number.
    let booking: { id: string; bookingNumber: string } | null = null;
    let slotTaken = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        booking = await prisma.$transaction(async (tx) => {
          // Re-check the slot INSIDE the txn so two concurrent conversions for
          // overlapping slots (e.g. EVENING + FULL_DAY) can't both win.
          const clashes = await tx.booking.findMany({
            where: {
              venueId: data.venueId,
              date: { gte: dayGte, lt: dayLt },
              status: { notIn: ["CANCELLED"] },
              timeSlot: { in: slotConflicts },
            },
            select: { id: true, date: true },
          });
          if (clashes.some((c) => new Date(c.date).getUTCDate() === utcDay)) throw new Error("SLOT_TAKEN");

          const count = await tx.booking.count();
          const bookingNumber = `${bkPrefix}${String(count + 1 + attempt).padStart(4, "0")}`;

          const newBooking = await tx.booking.create({
            data: {
              bookingNumber,
              eventName: data.eventName,
              eventType: deal.lead.eventType || "OTHER",
              date: bookingDate,
              timeSlot: data.timeSlot as "MORNING" | "AFTERNOON" | "EVENING" | "FULL_DAY",
              guestCount: data.guestCount,
              totalAmount: data.totalAmount,
              specialRequests: data.specialRequests || null,
              venueId: data.venueId,
              contactId: deal.lead.contact!.id,
              dealId: deal.id,
              createdById: session.user!.id as string,
              // HOLD, not CONFIRMED. This was the one door to a confirmed slot
              // that asked for no money: a deal closed here locked the date
              // outright. It now holds the slot exactly as createBooking does,
              // and confirms itself the moment the 20% advance lands
              // (maybeConfirmBookingOnPayment) — or by hand once it is in.
              status: "HOLD",
            },
          });

          // Update lead status. The booking created here IS the proof and the
          // amount, so the lead's booking value is taken from it rather than
          // demanded up front — that number is reported to Google Ads as the
          // value of the conversion.
          const leadNow = await tx.lead.findUnique({
            where: { id: deal.leadId },
            select: { id: true, status: true, bookingValue: true, qualifiedAt: true, wonAt: true, closedOn: true, eventDate: true },
          });
          const closedOn = leadNow ? await closedOnForWin(leadNow) : undefined;
          await tx.lead.update({
            where: { id: deal.leadId },
            data: {
              status: "WON",
              bookingValue: leadNow?.bookingValue ?? data.totalAmount,
              ...(leadNow?.bookingValue ? {} : { bookedAt: new Date() }),
              ...stampsForStatus("WON", {
                qualifiedAt: leadNow?.qualifiedAt,
                wonAt: leadNow?.wonAt,
              }),
              ...(closedOn === undefined ? {} : { closedOn }),
            },
          });
          await recordLeadChange(tx, {
            leadId: deal.leadId,
            before: { status: leadNow?.status ?? deal.lead.status },
            after: { status: "WON" },
            via: "deal_booking",
            actorId: session.user!.id,
            actorName: session.user!.name,
          });

          // Move the deal card to the Won stage too, so the pipeline view and
          // its won-value KPIs stay consistent with the lead being WON (the
          // booking is confirmed). Without this the deal lingers in its old
          // stage while the lead reads WON.
          const wonStage = await tx.pipelineStage.findFirst({
            where: { isWonStage: true },
            select: { id: true },
          });
          if (wonStage && deal.stageId !== wonStage.id) {
            await tx.deal.update({
              where: { id: deal.id },
              data: { stageId: wonStage.id, probability: 100, wonDate: new Date() },
            });
          }

          return newBooking;
        }, { isolationLevel: "Serializable" });
        break;
      } catch (e) {
        // Our in-txn guard, or a serialization failure → the slot was taken.
        if (e instanceof Error && e.message === "SLOT_TAKEN") { slotTaken = true; break; }
        const code = (e as { code?: string })?.code;
        const target = (e as { meta?: { target?: string[] | string } })?.meta?.target;
        const onBookingNumber = Array.isArray(target)
          ? target.includes("bookingNumber")
          : String(target ?? "").includes("bookingNumber");
        // Retry ONLY a bookingNumber unique-collision; a slot unique-violation
        // (venueId_date_timeSlot) or serialization failure means the slot is taken.
        if (code === "P2002" && onBookingNumber && attempt < 4) continue;
        if (code === "P2002" || code === "P2034") { slotTaken = true; break; }
        throw e;
      }
    }

    if (slotTaken) {
      return { success: false as const, error: "That slot was just taken — please pick another." };
    }
    if (!booking) {
      return { success: false as const, error: "Failed to allocate a booking number" };
    }

    revalidatePath("/pipeline");
    revalidatePath("/bookings");
    revalidatePath("/leads");

    return {
      success: true as const,
      data: { bookingId: booking.id, bookingNumber: booking.bookingNumber },
    };
  } catch (error) {
    console.error("[CONVERT_DEAL_TO_BOOKING_ERROR]", error);
    return { success: false as const, error: "Failed to convert deal to booking" };
  }
}

// ============================================================
// Get Team Members (for assignment)
// ============================================================

export async function getTeamMembers() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "pipeline:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        // Match lead.actions.ts ASSIGNABLE_ROLES so the new Sales Head (and
        // Event Coordinators) can be assigned deals/tasks.
        role: { in: ["SUPER_ADMIN", "ADMIN", "SALES_HEAD", "SALES_EXEC", "EVENT_COORDINATOR"] },
      },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
      },
      orderBy: { name: "asc" },
    });

    return { success: true as const, data: serialize(users) };
  } catch (error) {
    console.error("[GET_TEAM_MEMBERS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch team members" };
  }
}
