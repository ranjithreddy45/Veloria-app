// CONTRACT STUB — implemented by the invoice-sync work package.
import type { Prisma } from "@prisma/client";

export type QuoteInvoiceSyncStatus = "SYNCED" | "NO_INVOICE" | "BLOCKED" | "FAILED";
export interface QuoteInvoiceSyncResult {
  status: QuoteInvoiceSyncStatus;
  /** Plain-English line for the revision history / toast. */
  note: string;
  invoiceId?: string;
  totalBefore?: number;
  totalAfter?: number;
}

/**
 * Bring the invoice (and booking total) linked to a quotation in line with the
 * quotation's CURRENT frozen outputs. Runs inside the caller's transaction.
 */
export async function syncInvoiceFromQuotation(
  _tx: Prisma.TransactionClient,
  _args: { quotationId: string; revisionNo: number; actorId: string },
): Promise<QuoteInvoiceSyncResult> {
  return { status: "NO_INVOICE", note: "Invoice sync not implemented yet." };
}
