// ============================================================
// Check: an overdue payment step (the Collections definition: unpaid on an
// open invoice, past the end of its India due day; loadPaymentSteps +
// overdueSteps in src/lib/finance/collections*) with no follow-up for 3 days.
// Follow-up = any of: a payment recorded or edited on the invoice (its date
// paid, note, receipt), an edit on the invoice (ActivityLog), a note or call
// on the lead (CrmNote), a call/WhatsApp/email to the customer
// (Lead.lastTouchedAt), or an edit on the lead (Lead.lastModifiedAt).
// One item per invoice (all its overdue steps together).
// Owner: the salesperson (owner of the invoice's lead). Fallback when there is
// no lead or the owner has left: the Finance user, then the Head of Sales;
// none = skipped + warning. Invoices of hidden (deleted) leads are left out.
// Since: when the 3 quiet days ran out = 3 days after the later of "became
// overdue" (oldest overdue step) and the last follow-up. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { loadPaymentSteps } from "@/lib/finance/collections.server";
import { overdueSteps } from "@/lib/finance/collections";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { invoiceLeads } from "./lead-payments.server";
import { leadFixOwner } from "./lead-owner";
import { activeUserIds, financeUserId, loadSalesHead } from "./people.server";
import { followUpDeadline, inr, latest, overdueFrom } from "./rules";

const KEY = "overdue_no_followup" as const;

interface OverdueInvoice {
  invoiceId: string;
  invoiceNumber: string;
  customer: string | null;
  unpaid: number;
  oldestDueKey: string;
  daysOverdue: number;
}

export const overdueNoFollowup: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find(now) {
    const { steps } = await loadPaymentSteps(now);
    const byInvoice = new Map<string, OverdueInvoice>();
    for (const s of overdueSteps(steps)) {
      const row = byInvoice.get(s.invoiceId) ?? {
        invoiceId: s.invoiceId, invoiceNumber: s.invoiceNumber, customer: s.customer, unpaid: 0, oldestDueKey: s.dueKey, daysOverdue: s.daysOverdue,
      };
      row.unpaid += s.unpaid;
      if (s.dueKey < row.oldestDueKey) row.oldestDueKey = s.dueKey;
      if (s.daysOverdue > row.daysOverdue) row.daysOverdue = s.daysOverdue;
      byInvoice.set(s.invoiceId, row);
    }
    if (!byInvoice.size) return [];
    const ids = [...byInvoice.keys()];

    const [invoices, payments, invoiceLogs] = await Promise.all([
      prisma.invoice.findMany({ where: { id: { in: ids } }, select: { id: true, salesQuotationId: true } }),
      prisma.payment.groupBy({ by: ["invoiceId"], where: { invoiceId: { in: ids } }, _max: { createdAt: true, updatedAt: true } }),
      prisma.activityLog.groupBy({ by: ["entityId"], where: { entityType: { in: ["Invoice", "invoice"] }, entityId: { in: ids } }, _max: { createdAt: true } }),
    ]);
    const leads = await invoiceLeads(invoices);
    const leadIds = [...new Set([...leads.values()].map((l) => l.leadId))];
    const notes = leadIds.length
      ? await prisma.crmNote.groupBy({ by: ["leadId"], where: { leadId: { in: leadIds } }, _max: { createdAt: true } })
      : [];
    const paymentAt = new Map(payments.map((p) => [p.invoiceId, latest(p._max.createdAt, p._max.updatedAt)]));
    const logAt = new Map(invoiceLogs.map((l) => [l.entityId, l._max.createdAt]));
    const noteAt = new Map(notes.map((n) => [n.leadId, n._max.createdAt]));

    const active = await activeUserIds([...leads.values()].map((l) => l.assignedToId));
    const fallback = (await financeUserId()) ?? (await loadSalesHead())?.id ?? null;

    const out: FixCandidate[] = [];
    let skipped = 0;
    for (const inv of byInvoice.values()) {
      const lead = leads.get(inv.invoiceId);
      if (lead?.deletedAt) continue; // a hidden lead counts nowhere in the CRM
      const lastActivity = latest(
        paymentAt.get(inv.invoiceId),
        logAt.get(inv.invoiceId),
        lead ? noteAt.get(lead.leadId) : null,
        lead?.lastTouchedAt,
        lead?.lastModifiedAt,
      );
      const since = followUpDeadline(overdueFrom(inv.oldestDueKey), lastActivity);
      if (since > now) continue; // still inside the 3 quiet days
      const owner = leadFixOwner(lead?.assignedToId, active, fallback);
      if (!owner) {
        skipped++;
        continue;
      }
      out.push({
        checkKey: KEY,
        recordType: "Invoice",
        recordId: inv.invoiceId,
        ownerUserId: owner,
        label: `${inv.invoiceNumber} · ${maskPhoneName(inv.customer) || "Customer"} · ${inr(inv.unpaid)} overdue ${inv.daysOverdue} day${inv.daysOverdue === 1 ? "" : "s"}`,
        href: `/invoices/${inv.invoiceId}`,
        since,
      });
    }
    if (skipped) console.warn(`[fix-list] ${KEY}: ${skipped} invoice(s) skipped, nobody to own them (no salesperson, Finance user or Head of Sales)`);
    return out;
  },
};
