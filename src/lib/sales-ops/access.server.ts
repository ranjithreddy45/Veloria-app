import "server-only";
import { loadSalesHead } from "@/lib/crm/sales-targets.server";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";

// ============================================================
// Who leads sales: the Head of Sales named in Leads → Rules and targets, and
// management (Super Admins). The SALES_HEAD role is not enough: salespeople
// hold it, and nobody should mark their own work.
// ============================================================

type Viewer = { id?: string | null; role?: string | null } | null | undefined;

export const salesAccountabilityOn = () => isHrOpsFlagOn("sales_accountability");

export const isManagement = (user: Viewer) => user?.role === "SUPER_ADMIN";

export async function leadsSales(user: Viewer): Promise<boolean> {
  if (!user?.id) return false;
  return isManagement(user) || (await loadSalesHead())?.id === user.id;
}

/** With the switch on, only the Head of Sales and management. Off: whatever the old rule said. */
export async function mayChangeTargets(user: Viewer): Promise<boolean> {
  return !(await salesAccountabilityOn()) || (await leadsSales(user));
}

export const ONLY_SALES_LEADERS = "Only the Head of Sales or management can change this.";

/** For the menu, on every page load: never throws. */
export async function seesSalesAccountability(user: Viewer): Promise<boolean> {
  try {
    return (await salesAccountabilityOn()) && (await leadsSales(user));
  } catch (e) {
    console.error("[SALES_ACCOUNTABILITY_MENU]", e);
    return false;
  }
}
