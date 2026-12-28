"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/../auth";
import { requestInvoiceCancellation } from "@/actions/invoice-cancel.actions";
import { logActivity } from "@/lib/activity-logger";
import { quotationInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { checkReason } from "@/lib/sales-ops/rules";
import { REMOVE_QUOTE_REASONS, REMOVE_REASON_NEEDED, type QuoteRemovalCheck, type RemovedQuoteRow } from "@/lib/sales/quote-removal";
import { checkRemoval, removeQuotation, restoreQuotation } from "@/lib/sales/quote-removal.server";

// ============================================================
// Remove a wrong quotation, or put it back: Finance and admins (quotes:delete).
// ============================================================

type Result<T> = { success: true; data: T } | { success: false; error: string };
type User = { id: string; name?: string | null; role: string };

const NO_ACCESS = "Only Finance and admins can remove quotations.";

async function remover(): Promise<User | null> {
  const user = (await auth())?.user as User | undefined;
  return user?.id && hasPermission(user.role, "quotes:delete") ? user : null;
}

function refresh(leadId: string | null, quotationId: string) {
  for (const p of ["/quotations", "/quotations/removed", `/quotations/${quotationId}`, "/invoices"]) revalidatePath(p);
  if (leadId) revalidatePath(`/leads/${leadId}`);
}

/** What removing it would do. Changes nothing. */
export async function getQuoteRemovalCheck(id: string): Promise<Result<QuoteRemovalCheck>> {
  const user = await remover();
  if (!user) return { success: false, error: NO_ACCESS };
  if (!(await quotationInScope(await venueScopeFor(user), id))) return { success: false, error: "Quotation not found" };
  const check = await checkRemoval(id);
  if (!check) return { success: false, error: "Quotation not found" };
  const { quoteNumber, blockers, invoices, isLive, nextLive } = check;
  return { success: true, data: { quoteNumber, blockers, invoices, isLive, nextLive } };
}

export async function removeSalesQuotation(input: {
  id: string;
  reason: string;
  note?: string;
  /** The invoice numbers the person was shown and agreed to cancel. */
  cancelInvoices?: string[];
}): Promise<Result<{ quoteNumber: string; leadId: string | null }>> {
  const user = await remover();
  if (!user) return { success: false, error: NO_ACCESS };
  const why = checkReason(REMOVE_QUOTE_REASONS, input, REMOVE_REASON_NEEDED);
  if (!why.ok) return { success: false, error: why.error };
  if (!(await quotationInScope(await venueScopeFor(user), input.id))) return { success: false, error: "Quotation not found" };

  const check = await checkRemoval(input.id);
  if (!check) return { success: false, error: "Quotation not found" };
  if (check.blockers.length > 0) return { success: false, error: check.blockers[0] };

  const cancelled: string[] = [];
  if (check.unpaid.length > 0) {
    // Only what was on the person's screen: an invoice raised since then is not cancelled behind their back.
    const agreed = new Set(input.cancelInvoices ?? []);
    const missed = check.unpaid.find((i) => !agreed.has(i.invoiceNumber));
    if (missed) return { success: false, error: `Invoice ${missed.invoiceNumber} was raised from it and has to be cancelled too. Open Remove again to confirm.` };
    if (!hasPermission(user.role, "invoices:cancel") || !hasPermission(user.role, "invoices:update")) return { success: false, error: "You can't cancel its invoice. Ask Finance to remove this quotation." };
    for (const i of check.unpaid) {
      const r = await requestInvoiceCancellation(i.id, `Quotation ${check.quoteNumber} removed`);
      if (!r.success) return { success: false, error: `Invoice ${i.invoiceNumber}: ${r.error}` };
      cancelled.push(i.invoiceNumber);
    }
  }

  try {
    const r = await removeQuotation(input.id, { reason: why.reason, note: why.note, cancelledInvoice: cancelled.join(", ") || null }, user);
    if (!r.ok) return { success: false, error: cancelled.length ? `Invoice ${cancelled.join(", ")} was cancelled, but the quotation is still here: ${r.error}` : r.error };
    await logActivity({
      userId: user.id,
      action: "quotation_removed",
      entityType: "SalesQuotation",
      entityId: input.id,
      changes: { quoteNumber: r.data.quoteNumber, reason: why.reason, note: why.note, cancelledInvoice: cancelled.join(", ") || null },
    });
    refresh(r.data.leadId, input.id);
    return { success: true, data: r.data };
  } catch (e) {
    console.error("[REMOVE_QUOTATION]", input.id, e);
    return { success: false, error: cancelled.length ? `Invoice ${cancelled.join(", ")} was cancelled, but the quotation could not be removed. Try again.` : "Could not remove the quotation. Try again." };
  }
}

export async function restoreRemovedQuotation(removedId: string): Promise<Result<{ id: string; quoteNumber: string }>> {
  const user = await remover();
  if (!user) return { success: false, error: NO_ACCESS };
  try {
    const r = await restoreQuotation(removedId, user);
    if (!r.ok) return { success: false, error: r.error };
    await logActivity({ userId: user.id, action: "quotation_restored", entityType: "SalesQuotation", entityId: r.data.id, changes: { quoteNumber: r.data.quoteNumber } });
    refresh(r.data.leadId, r.data.id);
    return { success: true, data: { id: r.data.id, quoteNumber: r.data.quoteNumber } };
  } catch (e) {
    console.error("[RESTORE_QUOTATION]", removedId, e);
    return { success: false, error: "Could not put the quotation back." };
  }
}

export async function getRemovedQuotations(): Promise<Result<RemovedQuoteRow[]>> {
  const user = await remover();
  if (!user) return { success: false, error: NO_ACCESS };
  const rows = await prisma.removedQuotation.findMany({ where: { restoredAt: null }, omit: { snapshot: true }, orderBy: { removedAt: "desc" }, take: 500 });
  return {
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      quoteNumber: r.quoteNumber,
      leadId: r.leadId,
      clientName: r.clientName,
      grandTotal: Number(r.grandTotal),
      reason: r.reason,
      note: r.note,
      cancelledInvoice: r.cancelledInvoice,
      removedByName: r.removedByName,
      removedAt: r.removedAt.toISOString(),
    })),
  };
}
