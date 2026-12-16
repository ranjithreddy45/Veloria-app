// ============================================================
// Assignee pickers and the CRM venue scope.
// ------------------------------------------------------------
// Support tickets and concierge threads are visible to a Customer Relationship
// Manager only when their booking OR contact is at the CRM's venues (see
// bookingOrContactOutOfScope in src/lib/crm/venue-scope.ts). So:
//
//  - A picker opened FOR a row lists the usual company staff, plus only the
//    CRM(s) who can see that row.
//  - A picker opened with no row lists no CRM at all.
//  - Assigning a row to a CRM who cannot see it is refused on the server.
//
// Company-wide roles are untouched: these helpers only ever add or drop users
// whose role is venue-scoped. A plain server module, not "use server".
// ============================================================

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { VENUE_SCOPED_ROLES, isVenueScopedRole } from "@/lib/roles";
import { bookingOrContactOutOfScope } from "@/lib/crm/venue-scope";

export const CRM_ASSIGNEE_REFUSAL =
  "That Customer Relationship Manager does not look after this customer's venue. Choose someone else.";

/** The role list with every venue-scoped role removed (picker with no row). Pure. */
export function withoutVenueScopedRoles<T extends string>(roles: ReadonlyArray<T>): T[] {
  return roles.filter((r) => !isVenueScopedRole(r));
}

/**
 * Active venue-scoped users (CRMs) who can see a row tied to this booking
 * and/or contact. Empty when the row has neither link (fail closed).
 */
export async function crmAssigneesForRow(
  bookingId: string | null | undefined,
  contactId: string | null | undefined,
): Promise<Array<{ id: string; name: string | null; email: string; role: UserRole }>> {
  if (!bookingId && !contactId) return [];
  const crms = await prisma.user.findMany({
    where: { isActive: true, role: { in: [...VENUE_SCOPED_ROLES] as UserRole[] } },
    select: { id: true, name: true, email: true, role: true },
  });
  const out: typeof crms = [];
  for (const c of crms) {
    if (!(await bookingOrContactOutOfScope(c, bookingId, contactId))) out.push(c);
  }
  return out;
}

/**
 * True when `target` is venue-scoped and could NOT see a row tied to this
 * booking and/or contact, so it must not be assigned it. Always false (and no
 * query) for a target of any other role.
 */
export async function assigneeOutOfRowScope(
  target: { id: string; role: string | null | undefined },
  bookingId: string | null | undefined,
  contactId: string | null | undefined,
): Promise<boolean> {
  if (!isVenueScopedRole(target.role)) return false;
  return bookingOrContactOutOfScope(target, bookingId, contactId);
}
