// Server-only helpers for team-added lead areas (see "Areas the team adds
// themselves" in ./areas.ts). Plain module, not "use server".
import { prisma } from "@/lib/prisma";
import { isCustomAreaKey, isLeadArea } from "@/lib/crm/areas";

/** Active team-added area keys, A→Z by name. */
export async function activeCustomAreaKeys(): Promise<string[]> {
  const rows = await prisma.leadAreaOption.findMany({
    where: { isActive: true },
    select: { key: true },
    orderBy: { label: "asc" },
    take: 5000,
  });
  return rows.map((r) => r.key);
}

/**
 * True when a person may put this value on a lead: a built-in area, or a
 * team-added one that is in the list. A key for an area that was taken off the
 * list is still accepted when the lead already has it (re-saving the edit form
 * must not fail), which the caller handles by only checking real changes.
 */
export async function isKnownLeadArea(key: string | null | undefined): Promise<boolean> {
  if (isLeadArea(key)) return true;
  if (!isCustomAreaKey(key)) return false;
  const row = await prisma.leadAreaOption.findUnique({ where: { key }, select: { isActive: true } });
  return !!row?.isActive;
}
