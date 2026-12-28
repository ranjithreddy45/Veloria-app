"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { logActivity } from "@/lib/activity-logger";
import { prisma } from "@/lib/prisma";
import { leadsSales, ONLY_SALES_LEADERS, salesAccountabilityOn } from "@/lib/sales-ops/access.server";
import { quotedNoValue } from "@/lib/sales-ops/board.server";
import { decideDeletions } from "@/lib/sales-ops/deletions.server";
import { checkLeaderAction } from "@/lib/sales-ops/rules";
import { fillValuesFromQuotes } from "@/lib/sales-ops/status-gate.server";

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

/** Asked by the delete dialog when it opens. */
export async function deleteAsksForReason(): Promise<boolean> {
  const session = await auth();
  return !!session?.user?.id && (await salesAccountabilityOn());
}

/** The Head of Sales or management, with the switch on; otherwise null. */
async function leader(): Promise<{ id: string; name: string | null } | null> {
  const user = (await auth())?.user;
  if (!user?.id || !(await salesAccountabilityOn()) || !(await leadsSales(user))) return null;
  return { id: user.id, name: user.name ?? null };
}

/** Record what was done about a missed follow-up. */
export async function actOnMissedFollowUp(itemId: string, input: { kind: string; note: string }): Promise<Result> {
  const by = await leader();
  if (!by) return { success: false, error: ONLY_SALES_LEADERS };
  const a = checkLeaderAction(input ?? {});
  if (!a.ok) return { success: false, error: a.error };
  try {
    const item = await prisma.salesLeaderItem.findUnique({ where: { id: String(itemId) }, select: { id: true, leadId: true, clearedAt: true } });
    if (!item) return { success: false, error: "This is no longer on the list. Refresh the page." };
    if (item.clearedAt) return { success: false, error: "This was already settled. Refresh the page." };
    const now = new Date();
    await prisma.$transaction([
      prisma.salesLeaderAction.create({ data: { itemId: item.id, kind: a.kind, note: a.note, byId: by.id, byName: by.name, createdAt: now } }),
      prisma.salesLeaderItem.update({ where: { id: item.id }, data: { lastActedAt: now } }),
    ]);
    await logActivity({ userId: by.id, action: "missed_follow_up_acted", entityType: "Lead", entityId: item.leadId, changes: { kind: a.kind } });
    revalidatePath("/sales/accountability");
    return { success: true, data: undefined };
  } catch (e) {
    console.error("[ACT_ON_MISSED_FOLLOW_UP]", e);
    return { success: false, error: "This could not be saved. Please try again." };
  }
}

/** Fill in the expected value of every open quoted lead that has none, from its own quotation. */
export async function fillMissingValues(): Promise<Result<{ filled: number }>> {
  const by = await leader();
  if (!by) return { success: false, error: ONLY_SALES_LEADERS };
  try {
    const ids = (await quotedNoValue()).filter((l) => (l.value ?? 0) > 0).map((l) => l.leadId);
    const filled = await fillValuesFromQuotes(ids);
    await logActivity({ userId: by.id, action: "lead_values_filled_from_quotes", entityType: "Lead", entityId: "bulk", changes: { count: filled } });
    revalidatePath("/sales/accountability");
    return { success: true, data: { filled } };
  } catch (e) {
    console.error("[FILL_MISSING_VALUES]", e);
    return { success: false, error: "This could not be saved. Please try again." };
  }
}

const MAX_AT_ONCE = 200;

/** Agree that leads stay deleted, or bring them back. */
export async function reviewDeletedLeads(ids: string[], decision: "AGREED" | "RESTORED"): Promise<Result<{ done: number; own: number }>> {
  const by = await leader();
  if (!by) return { success: false, error: ONLY_SALES_LEADERS };
  if (!Array.isArray(ids) || ids.length === 0 || (decision !== "AGREED" && decision !== "RESTORED")) return { success: false, error: "Pick at least one lead." };
  if (ids.length > MAX_AT_ONCE) return { success: false, error: `Pick at most ${MAX_AT_ONCE} leads at a time.` };
  try {
    const picked = [...new Set(ids.map(String))];
    const r = await decideDeletions(picked, decision, by);
    if (r.done > 0) await logActivity({ userId: by.id, action: decision === "AGREED" ? "deleted_leads_agreed" : "deleted_leads_restored", entityType: "Lead", entityId: "bulk", changes: { count: r.done, asked: picked.length } });
    revalidatePath("/sales/accountability");
    revalidatePath("/leads");
    revalidatePath("/settings/trash");
    return { success: true, data: r };
  } catch (e) {
    console.error("[REVIEW_DELETED_LEADS]", e);
    return { success: false, error: "This could not be saved. Please try again." };
  }
}
