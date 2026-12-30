import "server-only";
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { buildLeadListWhere, type LeadViewer } from "@/lib/crm/lead-filters";
import { istAt, istDateKeyOf } from "@/lib/crm/follow-up-time";

/** Enough for a full day at the desk; the count shown is capped at this. */
const MOST = 300;

/**
 * This person's own open leads whose follow-up is due today or earlier,
 * earliest first: the list "Next lead" walks through. Read with the same
 * rule as "My leads" on the Leads page, so it never names a lead that page
 * would not show them.
 */
export async function myDueFollowUps(viewer: LeadViewer, now: Date = new Date()): Promise<string[]> {
  if (!viewer.id) return [];
  const mine = buildLeadListWhere({ scope: "mine" }, viewer).where as Prisma.LeadWhereInput;
  const endOfToday = istAt(istDateKeyOf(now, 1), 0);
  const rows = await prisma.lead.findMany({
    where: {
      AND: [mine, { assignedToId: viewer.id, status: { notIn: ["WON", "LOST"] }, followUpDate: { lt: endOfToday } }],
    },
    select: { id: true },
    orderBy: [{ followUpDate: "asc" }, { id: "asc" }],
    take: MOST,
  });
  return rows.map((r) => r.id);
}
