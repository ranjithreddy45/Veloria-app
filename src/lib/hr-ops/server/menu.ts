// ============================================================
// What the sidebar needs to know about HR-ops (release 2 short menu, behind
// the `simple_home` switch). Read once per layout render by the dashboard
// layout and passed to the client sidebar as plain data, so no client
// component reads the database.
//
// Cost: one query while the switch is off (the default); two when it is on
// (the switch, then one grants query that answers both "which roles do I
// hold" and "is this viewer an HR-ops admin"). The layout renders on a full
// load or refresh, not on every client-side navigation.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import type { HrOpsMenu } from "@/config/navigation";
import { HR_OPS_FLAGS } from "./flags";

const MANAGEMENT = ["CEO", "MANAGEMENT"];

/**
 * The same rule as canAdministerHrOps (access.ts): an unscoped CEO/Management
 * grant, or a Super Admin while no active user holds one (bootstrap).
 * Pure, so it can be tested against that rule.
 */
export function menuFromGrants(
  userId: string,
  isSuperAdmin: boolean,
  rows: { userId: string; role: string; legalEntityId: string | null; departmentId: string | null; location: string | null; userActive: boolean }[],
): Omit<HrOpsMenu, "simpleHome"> {
  const unscopedMgmt = (r: (typeof rows)[number]) => MANAGEMENT.includes(r.role) && r.legalEntityId == null && r.departmentId == null && r.location == null;
  const mine = rows.filter((r) => r.userId === userId);
  const bootstrapOpen = !rows.some((r) => unscopedMgmt(r) && r.userActive);
  return {
    roles: Array.from(new Set(mine.map((r) => r.role))),
    isAdmin: mine.some(unscopedMgmt) || (isSuperAdmin && bootstrapOpen),
  };
}

export async function getHrOpsMenu(user: { id?: string | null; role?: string | null } | null | undefined): Promise<HrOpsMenu> {
  const off: HrOpsMenu = { simpleHome: false, isAdmin: false, roles: [] };
  if (!user?.id) return off;
  try {
    const flag = await prisma.hrOpsFlag.findUnique({ where: { key: HR_OPS_FLAGS.simple_home }, select: { enabled: true } });
    if (flag?.enabled !== true) return off;
    // My grants, plus every unscoped CEO/Management grant (for the admin and bootstrap rule), in one query.
    const rows = await prisma.hrOpsRoleGrant.findMany({
      where: {
        revokedAt: null,
        OR: [{ userId: user.id }, { role: { in: ["CEO", "MANAGEMENT"] }, legalEntityId: null, departmentId: null, location: null }],
      },
      select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true, user: { select: { isActive: true } } },
    });
    return {
      simpleHome: true,
      ...menuFromGrants(user.id, user.role === "SUPER_ADMIN", rows.map((r) => ({ ...r, role: String(r.role), userActive: r.user.isActive }))),
    };
  } catch (e) {
    // The menu must never break the page: fall back to the release-1 menu.
    console.error("[HR_OPS_MENU]", e);
    return off;
  }
}
