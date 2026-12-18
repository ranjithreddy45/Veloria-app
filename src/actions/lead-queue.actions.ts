"use server";

import { auth } from "@/../auth";
import { exportLeads } from "@/actions/export.actions";
import { leadViewer } from "@/lib/crm/lead-viewer";
import { leadCampaignOptions, leadQueueIds, loadLeadQueue, type LeadQueueData } from "@/lib/crm/lead-queue.server";
import { parseLeadQueueParams, type RawParams } from "@/lib/crm/lead-queue-params";
import { hasPermission } from "@/lib/permissions";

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
    return { success: true, data: await loadLeadQueue(v, parseLeadQueueParams(raw)) };
  } catch (e) {
    console.error("[LEAD_QUEUE_ERROR]", e);
    return { success: false, error: "The leads could not be loaded." };
  }
}

/** A CSV of exactly the leads the list shows, across all its pages. */
export async function exportLeadQueue(raw: RawParams): Promise<Awaited<ReturnType<typeof exportLeads>>> {
  try {
    const v = await viewer();
    if (!v) return { success: false as const, error: "You don't have access to leads." };
    const p = parseLeadQueueParams(raw);
    // exportLeads applies the scope and permission rules again; the ids only narrow it.
    return await exportLeads({ ...p.filters, ids: await leadQueueIds(v, p) });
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
