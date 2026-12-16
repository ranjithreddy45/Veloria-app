// ============================================================
// The pickers of the lead New / Edit forms and the lead detail owner editor:
// contacts, venues and the people a lead may be owned by. One definition, so
// the three pages cannot drift.
//
// CRM venue scope: a Customer Relationship Manager is offered only their own
// venues' contacts and their own venues. Every other role gets exactly the
// lists these pages always loaded.
//
// A plain module, NOT "use server".
// ============================================================

import { prisma } from "@/lib/prisma";
import { venueScopeFor, contactScopeWhere, SCOPED_USERS_SEE_ALL_LEADS } from "@/lib/crm-venue/scope";

/** Roles a lead may be owned by (mirrors ASSIGNABLE_ROLES in lead.actions.ts). */
export const LEAD_OWNER_ROLES = [
  "SALES_EXEC",
  "SALES_HEAD",
  "EVENT_COORDINATOR",
  "ADMIN",
  "SUPER_ADMIN",
  "CUSTOMER_RELATIONSHIP_MANAGER",
] as const;

/** Active users a lead may be owned by, by name. */
export function leadOwnerOptions() {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: [...LEAD_OWNER_ROLES] } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/**
 * Contacts, venues and owners for the lead form, narrowed for a venue-scoped
 * user. `keep` = the edited lead's current contact / venue, always offered so
 * the form never silently blanks a value the CRM cannot change (e.g. a lead
 * assigned to them at another venue).
 */
export async function leadFormOptions(
  user: { id?: string | null; role?: string | null } | null | undefined,
  keep: { contactId?: string | null; venueId?: string | null } = {},
) {
  const scope = await venueScopeFor(user);
  const keepContact = scope.scoped && keep.contactId ? [{ id: keep.contactId }] : [];
  const keepVenue = scope.scoped && keep.venueId ? [keep.venueId] : [];
  const [contacts, venues, users] = await Promise.all([
    prisma.contact.findMany({
      where: scope.scoped
        ? { AND: [{ deletedAt: null, isActive: true }, { OR: [contactScopeWhere(scope), ...keepContact] }] }
        : { deletedAt: null, isActive: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
      },
      orderBy: { firstName: "asc" },
    }),
    prisma.venue.findMany({
      // Full lead access: a lead may name any venue, so a CRM picks from all of them.
      where:
        scope.scoped && !SCOPED_USERS_SEE_ALL_LEADS
          ? { isActive: true, id: { in: [...scope.venueIds, ...keepVenue] } }
          : { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    leadOwnerOptions(),
  ]);
  return { contacts, venues, users };
}
