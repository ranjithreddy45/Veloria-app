"use server";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { logActivity } from "@/lib/activity-logger";
import { revalidatePath } from "next/cache";
import { leadHasClickId } from "@/lib/marketing/click-id";
import { canChangeLeadAsync, leadViewer, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";
import { venueScopeFor, leadInScope } from "@/lib/crm-venue/scope";
import { updateLeadStatus } from "@/actions/lead.actions";
import type { LeadQuality, LeadStatus } from "@prisma/client";

// ============================================================
// Lead quality — Google Ads offline-conversion loop (marketing spec)
// ------------------------------------------------------------
// A human decides whether a lead is real. Only QUALIFIED (and WON, implicitly)
// is ever eligible for upload to Google; JUNK_*/DUPLICATE are deliberately never
// uploaded — that is the entire point of the loop. The upload state is derived
// here so the read API just emits rows that are READY.
// ============================================================

const JUNK_QUALITIES: LeadQuality[] = [
  "JUNK_ACCIDENTAL",
  "JUNK_WRONG_SERVICE",
  "JUNK_OUT_OF_AREA",
  "JUNK_PRICE_ONLY",
  "JUNK_UNREACHABLE",
  "DUPLICATE",
];

// Statuses below Qualified. Marking a lead's ad quality Qualified moves these up
// to Status = Qualified, the same set convertLeadToDeal promotes. Later statuses
// (Proposal sent, Negotiation, Won) and Lost are left alone.
const PROMOTE_FROM: LeadStatus[] = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED"];

function isJunk(q: LeadQuality): boolean {
  return JUNK_QUALITIES.includes(q);
}

/** Any Google click identifier present → the lead can be uploaded. */
async function hasClickId(leadId: string): Promise<boolean> {
  return leadHasClickId(prisma, leadId);
}

export async function setLeadQuality(
  leadId: string,
  quality: LeadQuality,
  reason?: string
) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const lead = await prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      select: { id: true, status: true, assignedToId: true, salesTeam: true },
    });
    if (!lead) return { success: false as const, error: "Lead not found" };
    // Same visibility rule as every other single-lead write: a rep may only
    // touch leads they can open.
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) {
      return { success: false as const, error: NOT_YOUR_LEAD };
    }

    // Can't mark a won lead as junk — a booking is proof it was real.
    if (isJunk(quality) && lead.status === "WON") {
      return {
        success: false as const,
        error: "This lead is Won — it can't be marked junk. Reopen it first if that's wrong.",
      };
    }

    const data: Record<string, unknown> = {
      leadQuality: quality,
      qualityReason: reason?.trim() || null,
    };

    if (quality === "QUALIFIED") {
      data.qualifiedAt = new Date();
      // READY only if we actually have a click id to attribute against.
      data.qlUploadStatus = (await hasClickId(leadId)) ? "READY" : "SKIPPED_NO_CLICK_ID";
    } else if (isJunk(quality)) {
      data.qualifiedAt = null;
      data.qlUploadStatus = "SKIPPED"; // junk is never uploaded
    } else {
      // UNREVIEWED — reset back to pending.
      data.qualifiedAt = null;
      data.qlUploadStatus = "PENDING";
    }

    await prisma.lead.update({ where: { id: leadId }, data });

    await logActivity({
      userId: session.user.id as string,
      action: "lead_quality_set",
      entityType: "Lead",
      entityId: leadId,
      changes: { quality, reason: reason || null },
    });

    // Megha Wedding, Dec 2026: a rep marked the ad quality Qualified and then
    // filtered Status = Qualified, which never showed the lead, because the two
    // were separate fields. Qualified quality now also moves the status up,
    // through updateLeadStatus so the same rules apply (event date, 50+ guests,
    // event type) and the pipeline deal is created exactly as a status change
    // would. If the facts are missing, the quality is still saved and the
    // reason comes back so the rep knows what to add.
    let statusMoved = false;
    let statusNote: string | null = null;
    if (quality === "QUALIFIED" && PROMOTE_FROM.includes(lead.status)) {
      const moved = await updateLeadStatus(leadId, "QUALIFIED");
      if (moved.success) statusMoved = true;
      else statusNote = moved.error;
    }

    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/leads");
    return { success: true as const, statusMoved, statusNote };
  } catch (error) {
    console.error("[SET_LEAD_QUALITY_ERROR]", error);
    return { success: false as const, error: "Failed to update lead quality" };
  }
}

/**
 * Record the booking outcome when a lead converts (Won). Stamps bookedAt and
 * arms the Booking-Confirmed upload; also promotes quality to QUALIFIED (a
 * booking is proof the lead was real).
 */
export async function setLeadBooking(
  leadId: string,
  bookingValue: number,
  guestCount?: number
) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    if (!Number.isFinite(bookingValue) || bookingValue <= 0) {
      return { success: false as const, error: "Enter a booking value greater than 0." };
    }

    const lead = await prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      select: { id: true, qualifiedAt: true, status: true, leadQuality: true },
    });
    if (!lead) return { success: false as const, error: "Lead not found" };
    // CRM venue scope: only a lead they can see (no-op for other roles; the
    // pre-existing missing canViewLead for reps is left as it was).
    if (!(await leadInScope(await venueScopeFor(session.user), leadId))) {
      return { success: false as const, error: "Lead not found" };
    }

    // Audit fix: a booking conversion may only be recorded on a WON lead, and
    // never on one marked junk. Without these gates, any lead could be armed as
    // a Google Ads booking conversion — silently overwriting the junk flag and
    // feeding false signals to the ad optimiser this module exists to train.
    if (lead.status !== "WON") {
      return {
        success: false as const,
        error: "Mark the lead as Won before recording a booking value.",
      };
    }
    if (lead.leadQuality?.startsWith("JUNK") || lead.leadQuality === "DUPLICATE") {
      return {
        success: false as const,
        error:
          "This lead is marked junk/duplicate. Clear that quality first if it actually booked.",
      };
    }

    const clickId = await hasClickId(leadId);

    await prisma.lead.update({
      where: { id: leadId },
      data: {
        bookingValue,
        bookedAt: new Date(),
        ...(guestCount && guestCount > 0 ? { guestCount } : {}),
        // A booking implies the lead was qualified.
        leadQuality: "QUALIFIED",
        qualifiedAt: lead.qualifiedAt ?? new Date(),
        qlUploadStatus: clickId ? "READY" : "SKIPPED_NO_CLICK_ID",
        bookingUploadStatus: clickId ? "READY" : "SKIPPED_NO_CLICK_ID",
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "lead_booking_set",
      entityType: "Lead",
      entityId: leadId,
      changes: { bookingValue, guestCount: guestCount ?? null },
    });

    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/leads");
    return { success: true as const };
  } catch (error) {
    console.error("[SET_LEAD_BOOKING_ERROR]", error);
    return { success: false as const, error: "Failed to record booking value" };
  }
}
