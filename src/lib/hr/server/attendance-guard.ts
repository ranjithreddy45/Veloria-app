// Server side of the attendance guard: is the switch on for this person, who
// counts as Management, who counts as an attendance approver. The rules
// themselves are in ../attendance-guard.ts.

import "server-only";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { DEFAULT_CORRECTIONS_PER_MONTH } from "../attendance-guard";

/** HrOpsSetting key: employee ids the photo + location punch applies to. Empty = everyone. */
export const GUARD_PILOT_KEY = "attendance.guardPilot";

const MANAGEMENT = ["CEO", "MANAGEMENT"] as const;
const HR_WORK = ["HR_HEAD", "HR_EXECUTIVE"] as const;

export function punchSecret(): string {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return `attendance-punch:${s}`;
}

/** The switch: maker-checker rules for everyone once it is on. */
export async function attendanceGuardOn(): Promise<boolean> {
  return isHrOpsFlagOn("attendance_guard");
}

export async function guardPilotIds(): Promise<string[]> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: GUARD_PILOT_KEY }, select: { value: true } });
  const v = row?.value;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Photo + location punch for this employee: switch on, and in the pilot (or no pilot list). */
export async function punchGuardFor(employeeId: string): Promise<boolean> {
  if (!(await attendanceGuardOn())) return false;
  const pilot = await guardPilotIds();
  return pilot.length === 0 || pilot.includes(employeeId);
}

export async function isManagementUser(userId: string): Promise<boolean> {
  const g = await prisma.hrOpsRoleGrant.findFirst({
    where: { userId, revokedAt: null, role: { in: [...MANAGEMENT] }, user: { isActive: true } },
    select: { id: true },
  });
  return !!g;
}

/** Could this user approve attendance themselves? Then Management decides theirs. */
export async function isAttendanceApproverUser(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (u && (hasPermission(u.role, "hr:approve") || hasPermission(u.role, "hr:admin"))) return true;
  const g = await prisma.hrOpsRoleGrant.findFirst({
    where: { userId, revokedAt: null, role: { in: [...HR_WORK, ...MANAGEMENT] } },
    select: { id: true },
  });
  return !!g;
}

export async function correctionsPerMonth(): Promise<number> {
  const p = await prisma.hrAttendancePolicy.findFirst({
    where: { active: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: { maxRegularizationsPerMonth: true },
  });
  return p?.maxRegularizationsPerMonth && p.maxRegularizationsPerMonth > 0 ? p.maxRegularizationsPerMonth : DEFAULT_CORRECTIONS_PER_MONTH;
}
