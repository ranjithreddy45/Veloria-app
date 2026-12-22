// ============================================================
// Check: invoice marked PAID, but the recorded (COMPLETED) payments add up to
// less than its total (₹1 tolerance).
// Owner: the salesperson (the owner of the invoice's lead, through the
// quotation it was raised from, as in Collections and the 7 PM report).
// Fallback when there is no lead or its owner has left: the Finance user, then
// the Head of Sales; none of those = skipped and counted in a warning.
// Since: unknown (nothing records when the status became PAID), so the engine
// uses first-seen. Invoices of hidden (deleted) leads are left out. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { invoiceLeads } from "./lead-payments.server";
import { activeUserIds, financeUserId, loadSalesHead } from "./people.server";
import { inr, isUnderCovered, recordedTotal, safeName } from "./rules";

const KEY = "invoice_paid_not_covered" as const;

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
        contact: { select: { firstName: true, lastName: true, company: true } },
        payments: { where: { status: "COMPLETED" }, select: { amount: true } },
      },
    });
    const short = invoices
      .map((i) => ({ ...i, total: Number(i.totalAmount), recorded: recordedTotal(i.payments) }))
      .filter((i) => isUnderCovered(i.total, i.recorded));
    if (!short.length) return [];

    const leads = await invoiceLeads(short);
    const active = await activeUserIds([...leads.values()].map((l) => l.assignedToId));
    const fallback = (await financeUserId()) ?? (await loadSalesHead())?.id ?? null;

    const out: FixCandidate[] = [];
    let skipped = 0;
    for (const i of short) {
      const lead = leads.get(i.id);
      if (lead?.deletedAt) continue; // a hidden lead counts nowhere in the CRM
      const owner = lead?.assignedToId && active.has(lead.assignedToId) ? lead.assignedToId : fallback;
      if (!owner) {
        skipped++;
        continue;
      }
      out.push({
        checkKey: KEY,
        recordType: "Invoice",
        recordId: i.id,
        ownerUserId: owner,
        label: `${i.invoiceNumber} · ${safeName(i.contact)} · ${inr(i.recorded)} of ${inr(i.total)} recorded`,
        href: `/invoices/${i.id}`,
        since: null,
      });
    }
    if (skipped) console.warn(`[fix-list] ${KEY}: ${skipped} invoice(s) skipped, nobody to own them (no salesperson, Finance user or Head of Sales)`);
    return out;
  },
};
