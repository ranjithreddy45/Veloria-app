// ============================================================
// Check: an open lead (not Won or Lost, not deleted) whose owner can no
// longer log in (User.isActive = false).
// Left out: the leavers whose open leads the owner decided must stay where
// they are (LEADS_KEPT_WITH_LEAVER below).
// Owner: the Head of Sales (LeadRules.salesHeadId, active; loadSalesHead).
// Fallback when none is chosen or they have left: the first active Management
// role holder (then the CEO); none = every lead skipped (skippedRecordIds, so
// the engine keeps the rows open) + warning.
// Since: unknown (nothing records when the login was switched off), so the
// engine uses first-seen. Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCheck } from "@/lib/fix-list/types";
import { loadSalesHead, managementIds } from "./people.server";
import { safeName } from "./rules";

const KEY = "leads_owned_by_leaver" as const;

/**
 * Owner decision, 19 Dec 2026: the open leads of these leavers must NOT be
 * moved to anyone else, so they are never reported as needing a new owner.
 * (Leads of other leavers, e.g. Sanchaita's, are still reported.)
 */
export const LEADS_KEPT_WITH_LEAVER: readonly string[] = [
  "cmqt5k28f0000l20430szf6xf", // Jabez
  "cms38p8zy0000ji041yrz06nt", // Akhilesh
  "cms2w9pfp0001js046vy1uwmh", // Divya G
  "cmtl2d9g40000jd0b1h69x6zp", // Nivetha
];

export const leadsOwnedByLeaver: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find() {
    const leads = await prisma.lead.findMany({
      where: {
        deletedAt: null,
        status: { notIn: ["WON", "LOST"] },
        assignedToId: { notIn: [...LEADS_KEPT_WITH_LEAVER] },
        assignedTo: { isActive: false },
      },
      select: {
        id: true,
        title: true,
        assignedTo: { select: { name: true } },
        contact: { select: { firstName: true, lastName: true, company: true } },
      },
    });
    if (!leads.length) return { candidates: [], skippedRecordIds: [] };
    const owner = (await loadSalesHead())?.id ?? (await managementIds())[0] ?? null;
    if (!owner) {
      console.warn(`[fix-list] ${KEY}: ${leads.length} lead(s) skipped, no Head of Sales and no Management`);
      return { candidates: [], skippedRecordIds: leads.map((l) => l.id) };
    }
    return {
      candidates: leads.map((l) => ({
        checkKey: KEY,
        recordType: "Lead",
        recordId: l.id,
        ownerUserId: owner,
        label: `${safeName(l.contact, l.title)} · owner ${l.assignedTo?.name ?? "a former colleague"} has left`,
        href: `/leads/${l.id}`,
        since: null,
      })),
      skippedRecordIds: [],
    };
  },
};
