import { prisma } from "@/lib/prisma";
import { isVenueScopedRole } from "@/lib/roles";
import { getCrmVenueIds, leadInScope } from "@/lib/crm-venue/scope";
import { canViewLead, type LeadViewer } from "./lead-filters";

/**
 * The signed-in user as a lead viewer, with their sales team (not carried in
 * the session — a team change applies on the next request, not the next login)
 * and, for a venue-scoped role, the venues they own.
 */
export async function leadViewer(user: { id?: string | null; role?: string | null }): Promise<LeadViewer> {
  const id = String(user.id ?? "");
  const role = String(user.role ?? "");
  const row = id ? await prisma.user.findUnique({ where: { id }, select: { salesTeam: true } }) : null;
  const venueIds = isVenueScopedRole(role) ? await getCrmVenueIds(id) : null;
  return { id, role, salesTeam: row?.salesTeam ?? null, venueIds };
}

/**
 * canViewLead, complete for venue-scoped viewers: a lead can be at a CRM's
 * venue through a quotation or a booking, which only the database knows. Use
 * this in every single-lead loader and action. Identical to canViewLead for
 * every other role.
 */
export async function canViewLeadAsync(
  viewer: LeadViewer,
  lead: { id: string; assignedToId: string | null; salesTeam?: string | null; preferredVenueId?: string | null },
): Promise<boolean> {
  if (canViewLead(viewer, lead)) return true;
  if (!viewer.venueIds) return false;
  return leadInScope({ scoped: true, venueIds: viewer.venueIds, userId: viewer.id }, lead.id);
}
