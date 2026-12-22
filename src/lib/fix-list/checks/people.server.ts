// ============================================================
// Fix list checks: who owns a fix when the record itself can't say.
// Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { loadSalesHead } from "@/lib/crm/sales-targets.server";
import { roleHolders } from "@/lib/hr-ops/server/people";

export { loadSalesHead };

/** Of these user ids, the ones that can still log in. */
export async function activeUserIds(ids: Iterable<string | null | undefined>): Promise<Set<string>> {
  const list = [...new Set([...ids].filter((x): x is string => !!x))];
  if (!list.length) return new Set();
  const rows = await prisma.user.findMany({ where: { id: { in: list }, isActive: true }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** The Finance user (role FINANCE, active; the longest-serving one if there are several). */
export async function financeUserId(): Promise<string | null> {
  const u = await prisma.user.findFirst({ where: { role: "FINANCE", isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true } });
  return u?.id ?? null;
}

const bySince = (a: { since: Date; userId: string }, b: { since: Date; userId: string }) =>
  a.since.getTime() - b.since.getTime() || a.userId.localeCompare(b.userId);

/** Active HR Head role holders, longest-held first. */
export async function hrHeadIds(): Promise<string[]> {
  const hs = await roleHolders(["HR_HEAD"]);
  return [...new Set(hs.sort(bySince).map((h) => h.userId))];
}

/**
 * Active Management role holders, then the CEO: who decides what HR can't
 * (HR's own attendance). Management comes first so the owner is the last resort.
 */
export async function managementIds(): Promise<string[]> {
  const hs = await roleHolders(["MANAGEMENT", "CEO"]);
  const mgmt = hs.filter((h) => h.role === "MANAGEMENT").sort(bySince);
  const ceo = hs.filter((h) => h.role === "CEO").sort(bySince);
  return [...new Set([...mgmt, ...ceo].map((h) => h.userId))];
}

/**
 * Of these users, the ones who could approve attendance themselves, so only
 * Management decides theirs. Same rule as isAttendanceApproverUser
 * (src/lib/hr/server/attendance-guard.ts), for many people in two queries.
 */
export async function attendanceApprovers(userIds: Iterable<string | null | undefined>): Promise<Set<string>> {
  const ids = [...new Set([...userIds].filter((x): x is string => !!x))];
  if (!ids.length) return new Set();
  const [users, grants] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } }),
    prisma.hrOpsRoleGrant.findMany({
      where: { userId: { in: ids }, revokedAt: null, role: { in: ["HR_HEAD", "HR_EXECUTIVE", "CEO", "MANAGEMENT"] } },
      select: { userId: true },
    }),
  ]);
  const out = new Set(grants.map((g) => g.userId));
  for (const u of users) if (hasPermission(u.role, "hr:approve") || hasPermission(u.role, "hr:admin")) out.add(u.id);
  return out;
}

/** Of these users, the active ones who can act on the attendance review page (hr:write or hr:admin, as reviewPunch checks). */
export async function attendanceReviewers(userIds: Iterable<string | null | undefined>): Promise<Set<string>> {
  const ids = [...new Set([...userIds].filter((x): x is string => !!x))];
  if (!ids.length) return new Set();
  const users = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, role: true } });
  return new Set(users.filter((u) => hasPermission(u.role, "hr:write") || hasPermission(u.role, "hr:admin")).map((u) => u.id));
}
