// ============================================================
// Check: an open lead (not Won or Lost, not deleted) whose owner can no
// longer log in (User.isActive = false).
// Owner: the Head of Sales (LeadRules.salesHeadId, active; loadSalesHead).
// Fallback when none is chosen or they have left: the first active Management
// role holder (then the CEO); none = skipped + warning.
// Since: unknown (nothing records when the login was switched off), so the
// engine uses first-seen. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { loadSalesHead, managementIds } from "./people.server";
import { safeName } from "./rules";

const KEY = "leads_owned_by_leaver" as const;

export const leadsOwnedByLeaver: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find() {
    const leads = await prisma.lead.findMany({
      where: { deletedAt: null, status: { notIn: ["WON", "LOST"] }, assignedTo: { isActive: false } },
      select: {
        id: true,
        title: true,
        assignedTo: { select: { name: true } },
        contact: { select: { firstName: true, lastName: true, company: true } },
      },
    });
    if (!leads.length) return [];
    const owner = (await loadSalesHead())?.id ?? (await managementIds())[0] ?? null;
    if (!owner) {
      console.warn(`[fix-list] ${KEY}: ${leads.length} lead(s) skipped, no Head of Sales and no Management`);
      return [];
    }
    return leads.map((l): FixCandidate => ({
      checkKey: KEY,
      recordType: "Lead",
      recordId: l.id,
      ownerUserId: owner,
      label: `${safeName(l.contact, l.title)} · owner ${l.assignedTo?.name ?? "a former colleague"} has left`,
      href: `/leads/${l.id}`,
      since: null,
    }));
  },
};
