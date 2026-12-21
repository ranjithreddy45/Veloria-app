// ============================================================
// Who holds an HR-ops role, as people with an employee record: the owners of
// checklist items and the people who write the end-of-day report.
// ============================================================

import { prisma } from "@/lib/prisma";
import type { HrOpsRole } from "../access";

export interface RoleHolder {
  role: HrOpsRole;
  userId: string;
  employeeId: string;
  name: string;
  /** The employee's own company. */
  homeEntityId: string;
  /** The reporting manager's login — null when there is none, or it is inactive, or the manager has left. */
  managerUserId: string | null;
  /** When the person first held this role (earliest live grant): nothing is chased for days before it. */
  since: Date;
  /** Companies the role is held for: a company-scoped grant gives that company, an unscoped one the person's own. */
  companies: Set<string>;
  /** Holds the role unscoped (covers every company). */
  coversAll: boolean;
}

export const fullName = (e: { firstName: string; lastName: string | null }) => [e.firstName, e.lastName].filter(Boolean).join(" ");

export async function roleHolders(roles: HrOpsRole[]): Promise<RoleHolder[]> {
  if (!roles.length) return [];
  const grants = await prisma.hrOpsRoleGrant.findMany({
    where: { revokedAt: null, role: { in: roles }, user: { isActive: true } },
    select: { userId: true, role: true, legalEntityId: true, createdAt: true },
  });
  if (!grants.length) return [];
  const emps = await prisma.employee.findMany({
    where: { userId: { in: Array.from(new Set(grants.map((g) => g.userId))) }, deletedAt: null, status: { not: "EXITED" } },
    select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true, reportingManager: { select: { userId: true, deletedAt: true, status: true, user: { select: { isActive: true } } } } },
  });
  const byUser = new Map(emps.map((e) => [e.userId!, e]));
  const out = new Map<string, RoleHolder>();
  for (const g of grants) {
    const e = byUser.get(g.userId);
    if (!e) continue; // a login with no employee record owns nothing
    const k = `${g.role}|${e.id}`;
    const m = e.reportingManager;
    const managerActive = !!m?.userId && !m.deletedAt && m.status !== "EXITED" && m.user?.isActive === true;
    const h = out.get(k) ?? {
      role: g.role as HrOpsRole, userId: g.userId, employeeId: e.id, name: fullName(e), homeEntityId: e.legalEntityId,
      managerUserId: managerActive ? m!.userId : null, since: g.createdAt, companies: new Set<string>(), coversAll: false,
    };
    if (g.createdAt < h.since) h.since = g.createdAt;
    h.companies.add(g.legalEntityId ?? e.legalEntityId);
    if (g.legalEntityId == null) h.coversAll = true;
    out.set(k, h);
  }
  return [...out.values()];
}
