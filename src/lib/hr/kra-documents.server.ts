import "server-only";
// Who the signed-in person is, for KRA documents. Shared by the server actions
// (hr-kra-doc.actions.ts) and the file route (/api/hr/kra-documents/[id]) so
// the two can never disagree about access.
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { sessionAllows } from "@/lib/permission-claims";
import { isStaffRole } from "@/lib/roles";
import { decideKraDocAccess, KRA_TEAM_ROLES, type KraDocAccess } from "./kra-documents";

export interface KraViewer {
  id: string;
  name: string | null;
  isStaff: boolean;
  hrRead: boolean;
  hrWrite: boolean;
  perfManage: boolean;
  /** The viewer's own Employee record (null when the login isn't linked to one). */
  employeeId: string | null;
}

export async function kraViewer(): Promise<KraViewer | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const isStaff = isStaffRole(session?.user?.role);
  const me = isStaff
    ? await prisma.employee.findFirst({ where: { userId: id, deletedAt: null }, select: { id: true } })
    : null;
  return {
    id,
    name: session?.user?.name ?? null,
    isStaff,
    hrRead: isStaff && sessionAllows(session, "hr:read"),
    hrWrite: isStaff && sessionAllows(session, "hr:write"),
    perfManage: isStaff && sessionAllows(session, "performance:manage"),
    employeeId: me?.id ?? null,
  };
}

export interface KraEmployee {
  id: string;
  userId: string | null;
  firstName: string;
  lastName: string;
  empCode: string | null;
  reportingManagerId: string | null;
  user: { role: string } | null;
}

/** The employee and what the viewer may do in their account; null when there is no such employee. */
export async function kraAccessFor(
  v: KraViewer,
  employeeId: string
): Promise<{ employee: KraEmployee; access: KraDocAccess } | null> {
  if (typeof employeeId !== "string" || !employeeId) return null;
  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, deletedAt: null },
    select: {
      id: true, userId: true, firstName: true, lastName: true, empCode: true, reportingManagerId: true,
      user: { select: { role: true } },
    },
  });
  if (!employee) return null;
  const access = decideKraDocAccess({
    isStaff: v.isStaff,
    hrRead: v.hrRead,
    hrWrite: v.hrWrite,
    perfManage: v.perfManage,
    isSelf: !!v.employeeId && v.employeeId === employee.id,
    isReportingManager: !!v.employeeId && employee.reportingManagerId === v.employeeId,
    isKraTeam: !!employee.user && KRA_TEAM_ROLES.includes(String(employee.user.role)),
  });
  return { employee, access };
}
