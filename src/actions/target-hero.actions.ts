"use server";

import { auth } from "@/../auth";
import { managesLeads } from "@/lib/crm/lead-filters";
import type { HeroScope, PlanQuote } from "@/lib/crm/target-hero";
import { loadPlanQuotes } from "@/lib/crm/target-hero.server";
import { sessionAllows } from "@/lib/permission-claims";
import { isStaffRole, isVenueScopedRole } from "@/lib/roles";

/** The open quotations behind "View plan" on the dashboard's target card. Reads only. */
export async function getPlanQuotes(scope: HeroScope, id: string | null): Promise<{ success: true; data: { quotes: PlanQuote[]; total: number } } | { success: false; error: string }> {
  const session = await auth();
  const user = session?.user;
  // The card's own rule: staff who may open leads, never a venue-scoped CRM.
  if (!user?.id || !isStaffRole(user.role) || isVenueScopedRole(user.role) || !sessionAllows(session, "leads:read")) return { success: false, error: "You cannot open this plan." };
  if (!["company", "person", "venue"].includes(scope) || (scope !== "company" && (typeof id !== "string" || !id))) return { success: false, error: "Close this and try again." };
  if (scope === "person" && id !== user.id && !managesLeads(user.role ?? "")) return { success: false, error: "Only a manager can open someone else's plan." };
  try {
    return { success: true, data: await loadPlanQuotes(scope, id) };
  } catch (e) {
    console.error("[TARGET_PLAN_ERROR]", e);
    return { success: false, error: "The quotations could not be loaded. Please try again." };
  }
}
