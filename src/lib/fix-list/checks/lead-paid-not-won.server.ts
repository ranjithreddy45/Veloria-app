// ============================================================
// Check: a lead (not deleted) with at least one recorded payment whose status
// is not Won. "Recorded payment" is the app's one rule (lead-payments.server.ts,
// same as targets and the 7 PM report).
// Owner: the lead owner. Fallback when nobody owns it or the owner has left:
// the Head of Sales; none = skipped (skippedRecordIds) + warning.
// Since: the lead's first payment. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { leadsWithPayment } from "./lead-payments.server";
import { leadFixOwner } from "./lead-owner";
import { activeUserIds, loadSalesHead } from "./people.server";
import { istShortDate, safeName, statusName } from "./rules";

const KEY = "lead_paid_not_won" as const;

export const leadPaidNotWon: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find() {
    const paid = await leadsWithPayment();
    if (!paid.size) return { candidates: [], skippedRecordIds: [] };
    const leads = await prisma.lead.findMany({
      where: { id: { in: [...paid.keys()] }, deletedAt: null, status: { not: "WON" } },
      select: { id: true, title: true, status: true, assignedToId: true, contact: { select: { firstName: true, lastName: true, company: true } } },
    });
    if (!leads.length) return { candidates: [], skippedRecordIds: [] };
    const active = await activeUserIds(leads.map((l) => l.assignedToId));
    const head = (await loadSalesHead())?.id ?? null;

    const out: FixCandidate[] = [];
    const skipped: string[] = [];
    for (const l of leads) {
      const owner = leadFixOwner(l.assignedToId, active, head);
      if (!owner) {
        skipped.push(l.id);
        continue;
      }
      const first = paid.get(l.id)!;
      out.push({
        checkKey: KEY,
        recordType: "Lead",
        recordId: l.id,
        ownerUserId: owner,
        label: `${safeName(l.contact, l.title)} · paid ${istShortDate(first)}, still ${statusName(l.status)}`,
        href: `/leads/${l.id}`,
        since: first,
      });
    }
    if (skipped.length) console.warn(`[fix-list] ${KEY}: ${skipped.length} lead(s) skipped, no owner and no Head of Sales`);
    return { candidates: out, skippedRecordIds: skipped };
  },
};

