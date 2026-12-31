// finance-ops: a refusal by the page's own check, kept for the accountability
// page. The database lock's refusals are written as GUARD_REFUSED; these use
// their own action so the HR "things to double-check" scan does not count them.
import "server-only";
import { writeHrOpsAudit } from "@/lib/hr-ops/server/context";

export async function refused(actorId: string | null, entityType: "Invoice" | "Payout" | "VendorBill" | "FinPaymentRun" | "FinVendorBankAccount", entityId: string, error: string) {
  await writeHrOpsAudit({ entityType, entityId: entityId || "unknown", action: "FIN_REFUSED", newValue: error, actorId });
  return { success: false as const, error };
}
