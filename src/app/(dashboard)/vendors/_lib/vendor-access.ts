import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";

// ============================================================
// What the signed-in user may change in the vendor catalogue.
// ------------------------------------------------------------
// /vendors itself only needs vendors:read, which many roles hold (sales,
// coordinators, ops head, projects). The write actions in
// vendor-catalog.actions.ts check vendors:create / update / delete with the
// same static hasPermission, so the pages use this to hide buttons that would
// only end in "Unauthorized".
// ============================================================

export type VendorAccess = {
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
};

export async function getVendorAccess(): Promise<VendorAccess> {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  return {
    canCreate: !!role && hasPermission(role, "vendors:create"),
    canUpdate: !!role && hasPermission(role, "vendors:update"),
    canDelete: !!role && hasPermission(role, "vendors:delete"),
  };
}
