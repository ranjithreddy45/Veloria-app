// ============================================================
// HR-ops runtime switches (HrOpsFlag rows; missing row = off). Kept apart from
// context.ts so jobs and tests can read a flag without loading sign-in.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";

export const HR_OPS_FLAGS = {
  tasks: "tasks",
  outbound: "outbound",
  checklists: "checklists",
  eod: "eod",
  recruitment: "recruitment",
} as const;
export type HrOpsFlagKey = (typeof HR_OPS_FLAGS)[keyof typeof HR_OPS_FLAGS];

export const HR_OPS_FLAG_LABEL: Record<HrOpsFlagKey, string> = {
  tasks: "HR tasks (assign, track, verify), with reminders and escalations",
  outbound: "Send HR-ops emails (production only; in-app messages are always on)",
  checklists: "Recurring checklists (daily, weekly, monthly) and recurring tasks",
  eod: "End-of-day report, with its reminders and management's daily summary",
  recruitment: "Recruitment accountability: requisitions, hiring deadlines, management clocks, conflict-of-interest controls",
};

export async function isHrOpsFlagOn(key: HrOpsFlagKey): Promise<boolean> {
  const row = await prisma.hrOpsFlag.findUnique({ where: { key }, select: { enabled: true } });
  return row?.enabled === true;
}
