// CONTRACT STUB — implemented by the vendor-payments work package.
import type { Prisma } from "@prisma/client";

export interface VendorPayablesSyncResult { created: number; updated: number; cancelled: number; skipped: number; notes: string[] }

/**
 * Create / refresh one quotation-sourced VendorBill per vendor package line of a
 * CONVERTED quotation (idempotent; called at slot block and after a revision).
 */
export async function syncVendorBillsFromQuotation(
  _tx: Prisma.TransactionClient,
  _args: { quotationId: string; actorId: string },
): Promise<VendorPayablesSyncResult> {
  return { created: 0, updated: 0, cancelled: 0, skipped: 0, notes: [] };
}
