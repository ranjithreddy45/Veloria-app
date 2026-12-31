// ============================================================
// Check: a lead (not deleted) marked Won 7+ days ago with no recorded payment
// (same payment rule as lead_paid_not_won). Only leads won on or after
// 1 Oct 2026 IST (owner decision 22 Dec 2026, WON_NO_PAYMENT_FROM in rules.ts).
// Won date: Lead.wonAt, else Deal.wonDate. A Won lead with neither is left out
// (the date is never guessed; none on prod, 22 Dec 2026).
// Owner: the lead owner; fallback the Head of Sales; none = skipped (skippedRecordIds) + warning.
// Since: won date + 7 days. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { salesAccountabilityOn } from "@/lib/sales-ops/access.server";
import { unpaidReasonHolds } from "@/lib/sales-ops/rules";
import { leadsWithPayment } from "./lead-payments.server";
import { leadFixOwner } from "./lead-owner";
import { activeUserIds, loadSalesHead } from "./people.server";
import { istShortDate, safeName, wonInWindow, wonNoPaymentSince } from "./rules";

const KEY = "lead_won_no_payment" as const;

export const leadWonNoPayment: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find(now) {
    const [leads, paid] = await Promise.all([
      prisma.lead.findMany({
        where: { status: "WON", deletedAt: null },
        select: {
          id: true,
          title: true,
          wonAt: true,
          assignedToId: true,
          deal: { select: { wonDate: true } },
          contact: { select: { firstName: true, lastName: true, company: true } },
        },
      }),
      leadsWithPayment(),
    ]);
    const due = leads.flatMap((l) => {
      if (paid.has(l.id)) return [];
      const wonAt = l.wonAt ?? l.deal?.wonDate ?? null;
      if (!wonInWindow(wonAt)) return []; // owner: only wins from 1 Oct 2026
      const since = wonNoPaymentSince(wonAt);
      return wonAt && since && since <= now ? [{ ...l, wonAt, since }] : [];
    });
    if (!due.length) return { candidates: [], skippedRecordIds: [] };
    // Sales accountability: a reason that still holds is an answer, not something to fix.
    const reasons = (await salesAccountabilityOn())
      ? new Map((await prisma.leadWonUnpaid.findMany({ where: { leadId: { in: due.map((l) => l.id) } } })).map((r) => [r.leadId, r]))
      : null;
    const active = await activeUserIds(due.map((l) => l.assignedToId));
    const head = (await loadSalesHead())?.id ?? null;

    const out: FixCandidate[] = [];
    const skipped: string[] = [];
    for (const l of due) {
      if (reasons && unpaidReasonHolds(reasons.get(l.id), now)) continue;
      const owner = leadFixOwner(l.assignedToId, active, head);
      if (!owner) {
        skipped.push(l.id);
        continue;
      }
      out.push({
        checkKey: KEY,
        recordType: "Lead",
        recordId: l.id,
        ownerUserId: owner,
        label: `${safeName(l.contact, l.title)} · Won ${istShortDate(l.wonAt)}, no payment recorded`,
        href: `/leads/${l.id}`,
        since: l.since,
      });
    }
    if (skipped.length) console.warn(`[fix-list] ${KEY}: ${skipped.length} lead(s) skipped, no owner and no Head of Sales`);
    return { candidates: out, skippedRecordIds: skipped };
  },
};
