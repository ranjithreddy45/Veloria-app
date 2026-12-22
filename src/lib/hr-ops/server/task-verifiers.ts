// Live grants for taskVerifiers() (../task-verifier.ts, D189): not revoked, holder active.
import "server-only";
import { prisma } from "@/lib/prisma";
import type { HrOpsRole } from "../access";
import { VERIFY_ROLES, type HolderGrant } from "../task-verifier";

export async function loadVerifyGrants(): Promise<HolderGrant[]> {
  const rows = await prisma.hrOpsRoleGrant.findMany({
    where: { role: { in: VERIFY_ROLES }, revokedAt: null, user: { isActive: true } },
    select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true },
  });
  return rows.map((g) => ({ ...g, role: g.role as HrOpsRole }));
}
