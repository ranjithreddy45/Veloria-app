"use server";

// Team-added lead areas: list them, and add one from the Area dropdown.
// Adding is open to anyone who can edit leads (owner, 17 Dec 2026: save the
// new area to the list for everyone).

import { auth } from "@/../auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity-logger";
import {
  CUSTOM_AREA_MAX_LENGTH,
  areaLabel,
  areaNameFold,
  builtInAreaForName,
  cleanCustomAreaName,
  customAreaKey,
} from "@/lib/crm/areas";
import { activeCustomAreaKeys } from "@/lib/crm/custom-areas.server";

type Result<T> = { success: true; data: T } | { success: false; error: string };

/** The team-added areas, for the Area dropdowns and filters. */
export async function listCustomLeadAreas(): Promise<Result<string[]>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:read")) return { success: false, error: "Insufficient permissions" };
  return { success: true, data: await activeCustomAreaKeys() };
}

/**
 * Add an area to the list (or find the one it already is). Returns the key to
 * put on the lead. A name that is already a built-in area ("whitefield",
 * "E-City") or an added one ("sarjapur road" vs "Sarjapur Road") gives back
 * that area instead of a duplicate.
 */
export async function addCustomLeadArea(
  rawName: string
): Promise<Result<{ key: string; label: string; existed: boolean }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:update")) return { success: false, error: "Insufficient permissions" };

  const name = cleanCustomAreaName(typeof rawName === "string" ? rawName : "");
  if (!name) {
    return { success: false, error: `Type an area name of 2 to ${CUSTOM_AREA_MAX_LENGTH} characters.` };
  }

  const builtIn = builtInAreaForName(name);
  if (builtIn) return { success: true, data: { key: builtIn, label: areaLabel(builtIn) ?? name, existed: true } };

  const fold = areaNameFold(name);
  const found = async () => prisma.leadAreaOption.findUnique({ where: { fold } });
  let row = await found();
  let existed = !!row;
  if (row && !row.isActive) {
    row = await prisma.leadAreaOption.update({ where: { id: row.id }, data: { isActive: true } });
  }
  if (!row) {
    try {
      row = await prisma.leadAreaOption.create({
        data: { key: customAreaKey(name), label: name, fold, createdById: session.user.id },
      });
      existed = false;
      await logActivity({
        userId: session.user.id,
        action: "created",
        entityType: "LeadAreaOption",
        entityId: row.id,
        changes: { label: name },
      });
    } catch (e) {
      // Two people adding the same name at once: use the one that won.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        row = await found();
        existed = true;
      } else {
        throw e;
      }
    }
  }
  if (!row) return { success: false, error: "Could not add that area. Please try again." };
  return { success: true, data: { key: row.key, label: row.label, existed } };
}
