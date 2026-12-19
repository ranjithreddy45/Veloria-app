import { prisma } from "@/lib/prisma";

/**
 * The activity-log action written when the owner has leads hidden for good
 * (first used 19 Dec 2026 for two people who left). Such a lead is out of every
 * list and report like any trashed one, but the 30-day purge must never erase
 * it: the owner asked to hide the records, not to lose them.
 */
export const HIDDEN_ACTION = "hidden";

/** Which of these leads were hidden to be kept. */
export async function hiddenToKeep(leadIds: string[]): Promise<Set<string>> {
  if (leadIds.length === 0) return new Set();
  const rows = await prisma.activityLog.findMany({
    where: { action: HIDDEN_ACTION, entityType: "Lead", entityId: { in: leadIds } },
    select: { entityId: true },
  });
  return new Set(rows.map((r) => r.entityId));
}
