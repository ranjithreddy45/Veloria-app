// ============================================================
// HR-ops settings (HrOpsSetting rows; spec: every threshold configurable).
// Missing or invalid rows fall back to the spec's defaults.
// ============================================================

import { prisma } from "@/lib/prisma";
import { EOD_DEFAULTS, checkEodSettings, type EodSettings } from "../eod";
import type { HrOpsRole } from "../access";

export const SETTING_KEYS = {
  eod: "eod.times",
  eodRoles: "eod.roles",
  pendingLimitHours: "checklist.pendingLimitHours",
} as const;

export const EOD_ROLES_DEFAULT: HrOpsRole[] = ["HR_HEAD", "HR_EXECUTIVE"];

export async function loadEodSettings(): Promise<EodSettings> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: SETTING_KEYS.eod }, select: { value: true } });
  const v = { ...EOD_DEFAULTS, ...((row?.value as Partial<EodSettings> | null) ?? {}) };
  return checkEodSettings(v) ? EOD_DEFAULTS : v;
}

export async function loadEodRoles(): Promise<HrOpsRole[]> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: SETTING_KEYS.eodRoles }, select: { value: true } });
  return Array.isArray(row?.value) && row.value.length ? (row.value as HrOpsRole[]) : EOD_ROLES_DEFAULT;
}

export async function loadPendingLimitHours(): Promise<number> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: SETTING_KEYS.pendingLimitHours }, select: { value: true } });
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : 24;
}
