// ============================================================
// The standard HR task categories. A task always needs one, so the task form
// must never meet an empty list: the first time it opens (or a task is
// created without a category) the standard set is added. Additive only —
// an existing category is never changed, and nothing is added once any
// active category exists (an admin who renamed or switched them off keeps
// their own list).
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";

/** [key, name, proof needed by default]. Also used by "Add defaults" in HR settings. */
export const DEFAULT_TASK_CATEGORIES: readonly (readonly [string, string, boolean])[] = [
  ["general", "General", false],
  ["recruitment", "Recruitment", false],
  ["onboarding-documents", "Onboarding and documents", true],
  ["payroll-inputs", "Payroll inputs", true],
  ["statutory-compliance", "Statutory compliance", true],
  ["employee-relations", "Employee relations", false],
  ["reporting", "Reporting", false],
];

/** Adds any missing standard categories. Returns the names added. Safe to run twice at once. */
export async function addMissingTaskCategories(): Promise<string[]> {
  const added: string[] = [];
  for (const [key, name, evidenceRequired] of DEFAULT_TASK_CATEGORIES) {
    if (await prisma.hrTaskCategory.findUnique({ where: { key }, select: { id: true } })) continue;
    try {
      await prisma.hrTaskCategory.create({ data: { key, name, evidenceRequired } });
      added.push(name);
    } catch (e) {
      // Someone else added it in the same moment (unique key): fine.
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
  }
  return added;
}

/**
 * When no active category exists at all, add the standard set (first use).
 * If they exist but were all switched off, General is switched back on: a task
 * can't be created without one.
 */
export async function ensureTaskCategories(): Promise<void> {
  if (await prisma.hrTaskCategory.count({ where: { isActive: true } })) return;
  await addMissingTaskCategories();
  if (await prisma.hrTaskCategory.count({ where: { isActive: true } })) return;
  await prisma.hrTaskCategory.updateMany({ where: { key: "general" }, data: { isActive: true } });
}

/** The category for a task created without one: General (added if it was never there). */
export async function generalCategory(): Promise<{ id: string; evidenceRequired: boolean } | null> {
  await ensureTaskCategories();
  if (!(await prisma.hrTaskCategory.findUnique({ where: { key: "general" }, select: { id: true } }))) {
    try {
      await prisma.hrTaskCategory.create({ data: { key: "general", name: "General", evidenceRequired: false } });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
  }
  const general = await prisma.hrTaskCategory.findFirst({ where: { key: "general", isActive: true }, select: { id: true, evidenceRequired: true } });
  if (general) return general;
  return prisma.hrTaskCategory.findFirst({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, evidenceRequired: true } });
}
