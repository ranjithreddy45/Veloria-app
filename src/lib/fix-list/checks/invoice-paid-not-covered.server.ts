// ============================================================
// Check: invoice marked PAID, but the recorded (COMPLETED) payments add up to
// less than its total (₹1 tolerance).
// Owner: the active FINANCE user (financeUserId), because the fix is recording
// a payment (payments:create) or correcting the invoice status
// (invoices:update), and salespeople have neither. Fallback: the Head of Sales;
// none of those = skipped (skippedRecordIds, so the engine keeps the row open).
// The label names the salesperson (the owner of the invoice's lead, found as in
// lead-payments.server.ts) so Finance knows whom to ask.
// Since: unknown (nothing records when the status became PAID), so the engine
// uses first-seen. Invoices of hidden (deleted) leads are left out. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { invoiceLeads } from "./lead-payments.server";
import { financeUserId, loadSalesHead } from "./people.server";
import { inr, isUnderCovered, recordedTotal, safeName } from "./rules";

const KEY = "invoice_paid_not_covered" as const;

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

export const invoicePaidNotCovered: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find() {
    const invoices = await prisma.invoice.findMany({
      where: { status: "PAID" },
      select: {
        id: true,
        invoiceNumber: true,
        totalAmount: true,
        salesQuotationId: true,
        bookingId: true,
        contact: { select: { firstName: true, lastName: true, company: true } },
        payments: { where: { status: "COMPLETED" }, select: { amount: true } },
      },
    });
    const short = invoices
      .map((i) => ({ ...i, total: Number(i.totalAmount), recorded: recordedTotal(i.payments) }))
      .filter((i) => isUnderCovered(i.total, i.recorded));
    if (!short.length) return { candidates: [], skippedRecordIds: [] };

    const leads = await invoiceLeads(short);
    const visible = short.filter((i) => !leads.get(i.id)?.deletedAt); // a hidden lead counts nowhere in the CRM
    const salesIds = [...new Set(visible.flatMap((i) => leads.get(i.id)?.assignedToId ?? []))];
    const [sales, owner] = await Promise.all([
      salesIds.length ? prisma.user.findMany({ where: { id: { in: salesIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
      (async () => (await financeUserId()) ?? (await loadSalesHead())?.id ?? null)(),
    ]);
    if (!owner) {
      if (visible.length) console.warn(`[fix-list] ${KEY}: ${visible.length} invoice(s) skipped, no Finance user and no Head of Sales`);
      return { candidates: [], skippedRecordIds: visible.map((i) => i.id) };
    }
    const nameOf = new Map(sales.map((u) => [u.id, firstName(u.name)]));

    const candidates = visible.map((i): FixCandidate => {
      const salesId = leads.get(i.id)?.assignedToId;
      const who = salesId ? (nameOf.get(salesId) ?? "unknown") : "none";
      return {
        checkKey: KEY,
        recordType: "Invoice",
        recordId: i.id,
        ownerUserId: owner,
        label: `${i.invoiceNumber} · ${safeName(i.contact)} · ${inr(i.recorded)} of ${inr(i.total)} recorded · salesperson: ${who}`,
        href: `/invoices/${i.id}`,
        since: null,
      };
    });
    return { candidates, skippedRecordIds: [] };
  },
};
