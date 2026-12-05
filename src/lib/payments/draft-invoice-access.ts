import { hasPermission } from "@/lib/permissions";

// ============================================================
// Who may edit or delete a DRAFT invoice.
//
// Finance and admins (invoices:update / invoices:delete) may change any draft.
// Sales hold invoices:create but not update/delete, so the draft they just
// made could only be sent, mistakes and all. A draft isn't billed yet (no GL
// posting, no customer has it), so whoever can create invoices may also fix
// or delete a draft THEY created. Billed invoices stay Finance-only; this
// deliberately does not give Sales "Adjust amounts" or cancellation, which
// also hang off invoices:update.
// ============================================================

export interface DraftInvoiceFacts {
  status: string;
  createdById?: string | null;
}

/** The flags the list and detail pages pass down, worked out once on the server. */
export interface DraftInvoiceRights {
  userId: string | null;
  updateAny: boolean;
  deleteAny: boolean;
  createOwn: boolean;
}

export function draftInvoiceRights(role: string, userId: string | null | undefined): DraftInvoiceRights {
  return {
    userId: userId ?? null,
    updateAny: hasPermission(role, "invoices:update"),
    deleteAny: hasPermission(role, "invoices:delete"),
    createOwn: hasPermission(role, "invoices:create"),
  };
}

const ownDraft = (r: DraftInvoiceRights, inv: DraftInvoiceFacts) =>
  r.createOwn && !!r.userId && inv.createdById === r.userId;

export function mayEditDraft(r: DraftInvoiceRights, inv: DraftInvoiceFacts): boolean {
  return inv.status === "DRAFT" && (r.updateAny || ownDraft(r, inv));
}

export function mayDeleteDraft(r: DraftInvoiceRights, inv: DraftInvoiceFacts): boolean {
  return inv.status === "DRAFT" && (r.deleteAny || ownDraft(r, inv));
}
