"use server";

import { auth } from "@/../auth";
import { addCrmNote } from "@/actions/crm-note.actions";
import { exportLeads } from "@/actions/export.actions";
import { updateLead, updateLeadStatus } from "@/actions/lead.actions";
import { nextStepError, statusAfterCall } from "@/lib/crm/after-call";
import { callOutcomeLabel, isCallOutcome } from "@/lib/crm/call-outcome";
import { canChangeLeadAsync, leadViewer, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";
import { leadCampaignOptions, leadQueueIds, loadLeadQueue, type LeadQueueData } from "@/lib/crm/lead-queue.server";
import { parseLeadQueueParams, type RawParams } from "@/lib/crm/lead-queue-params";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";

type ExportRows = Extract<Awaited<ReturnType<typeof exportLeads>>, { success: true }>["data"]["rows"];
type Result<T> = { success: true; data: T } | { success: false; error: string };

async function viewer() {
  const session = await auth();
  if (!session?.user || !hasPermission(session.user.role, "leads:read")) return null;
  return leadViewer(session.user);
}

/** One page of the Leads queue for the address given. Who may see what is decided here, never by the link. */
export async function getLeadQueue(raw: RawParams): Promise<Result<LeadQueueData>> {
  try {
    const v = await viewer();
    if (!v) return { success: false, error: "You don't have access to leads." };
    const p = parseLeadQueueParams(raw);
    // Focus and Agenda sit behind a switch. With it off, a link that asks for one opens the list.
    if ((p.layout === "focus" || p.layout === "agenda") && !(await isHrOpsFlagOn("leads_views").catch(() => false))) p.layout = "list";
    return { success: true, data: await loadLeadQueue(v, p) };
  } catch (e) {
    console.error("[LEAD_QUEUE_ERROR]", e);
    return { success: false, error: "The leads could not be loaded." };
  }
}

/** A CSV of the leads the list shows, across all its pages. `matched` says if the file's 10,000 limit left some out. */
export async function exportLeadQueue(raw: RawParams): Promise<Result<{ headers: string[]; rows: ExportRows; matched: number }>> {
  try {
    const v = await viewer();
    if (!v) return { success: false as const, error: "You don't have access to leads." };
    const p = parseLeadQueueParams(raw);
    // exportLeads applies the scope and permission rules again; the ids only narrow it.
    const ids = await leadQueueIds(v, p);
    const file = await exportLeads({ ...p.filters, ids });
    return file.success ? { success: true, data: { ...file.data, matched: ids.length } } : file;
  } catch (e) {
    console.error("[LEAD_QUEUE_EXPORT_ERROR]", e);
    return { success: false as const, error: "Export failed" };
  }
}

export async function getLeadCampaignOptions(raw: RawParams): Promise<Result<{ value: string; count: number }[]>> {
  try {
    const v = await viewer();
    if (!v) return { success: false, error: "You don't have access to leads." };
    return { success: true, data: await leadCampaignOptions(v, parseLeadQueueParams(raw)) };
  } catch (e) {
    console.error("[LEAD_CAMPAIGN_OPTIONS_ERROR]", e);
    return { success: false, error: "Campaigns could not be loaded." };
  }
}

/**
 * The short form after a call: what happened and when to follow up, with an
 * optional note. Runs the same three saves as the lead page, so the timeline,
 * the response clock, points and history all follow the usual rules.
 *
 * The follow-up is saved first: if the call then fails to save, pressing Save
 * again repeats nothing, where the other order would log the call twice.
 */
export async function saveAfterCall(input: {
  leadId: string;
  outcome: string;
  nextAt: string;
  note?: string;
}): Promise<Result<{ warning: string | null }>> {
  try {
    const session = await auth();
    if (!session?.user || !hasPermission(session.user.role, "leads:update")) {
      return { success: false, error: "You don't have permission to update leads." };
    }
    if (!isCallOutcome(input.outcome)) return { success: false, error: "Pick what happened on the call." };
    const nextAt = new Date(input.nextAt);
    const wrong = nextStepError(nextAt, new Date());
    if (wrong) return { success: false, error: wrong };

    const lead = await prisma.lead.findFirst({
      where: { id: String(input.leadId), deletedAt: null },
      select: { id: true, status: true, assignedToId: true, salesTeam: true, preferredVenueId: true, contactId: true },
    });
    if (!lead) return { success: false, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) return { success: false, error: NOT_YOUR_LEAD };
    if (lead.status === "WON" || lead.status === "LOST") {
      return { success: false, error: "This lead is already closed. Open it to add a note." };
    }

    const planned = await updateLead(lead.id, { followUpDate: nextAt });
    if (!planned.success) return { success: false, error: planned.error };

    const body = input.note?.trim() || (callOutcomeLabel(input.outcome) ?? "Call");
    const call = await addCrmNote({ leadId: lead.id, kind: "CALL", body, callOutcome: input.outcome });
    if (!call.success) return { success: false, error: call.error };

    const status = statusAfterCall(lead.status, input.outcome);
    if (status) {
      const moved = await updateLeadStatus(lead.id, status);
      if (!moved.success) return { success: true, data: { warning: `The status was not changed: ${moved.error}` } };
    }
    return { success: true, data: { warning: null } };
  } catch (e) {
    console.error("[SAVE_AFTER_CALL_ERROR]", e);
    return { success: false, error: "The call could not be saved. Please try again." };
  }
}

/**
 * Move a lead's next step from the Leads page. The same checks as the
 * after-call form: your own lead, still open, a time the rules allow.
 */
export async function rescheduleLead(input: { leadId: string; nextAt: string }): Promise<Result<{ at: string }>> {
  try {
    const session = await auth();
    if (!session?.user || !hasPermission(session.user.role, "leads:update")) {
      return { success: false, error: "You don't have permission to update leads." };
    }
    const nextAt = new Date(input.nextAt);
    const wrong = nextStepError(nextAt, new Date());
    if (wrong) return { success: false, error: wrong };

    const lead = await prisma.lead.findFirst({
      where: { id: String(input.leadId), deletedAt: null },
      select: { id: true, status: true, assignedToId: true, salesTeam: true, preferredVenueId: true, contactId: true },
    });
    if (!lead) return { success: false, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) return { success: false, error: NOT_YOUR_LEAD };
    if (lead.status === "WON" || lead.status === "LOST") return { success: false, error: "This lead is already closed." };

    const planned = await updateLead(lead.id, { followUpDate: nextAt });
    if (!planned.success) return { success: false, error: planned.error };
    return { success: true, data: { at: nextAt.toISOString() } };
  } catch (e) {
    console.error("[RESCHEDULE_LEAD_ERROR]", e);
    return { success: false, error: "The next step could not be saved. Please try again." };
  }
}
