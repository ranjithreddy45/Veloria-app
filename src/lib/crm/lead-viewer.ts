import { prisma } from "@/lib/prisma";
import { isVenueScopedRole } from "@/lib/roles";
import { getCrmVenueIds, leadInScope } from "@/lib/crm-venue/scope";
import { canChangeLead, canViewLead, managesLeads, type LeadViewer } from "./lead-filters";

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

type LeadRef = { id: string; assignedToId: string | null; salesTeam?: string | null; preferredVenueId?: string | null };

/** Shown when someone tries to change a lead they can see but that is not theirs. */
export const NOT_YOUR_LEAD = "This lead belongs to someone else. Only they or a manager can change it.";

/**
 * canViewLead, complete for venue-scoped viewers: a lead can be at a CRM's
 * venue through a quotation or a booking, which only the database knows. Use
 * this in every single-lead loader, and canChangeLeadAsync in every action.
 */
export async function canViewLeadAsync(
  viewer: LeadViewer,
  lead: LeadRef,
): Promise<boolean> {
  return canViewLead(viewer, lead) || canChangeLeadAsync(viewer, lead);
}

/** May this viewer change this lead? The gate of every single-lead action. */
export async function canChangeLeadAsync(viewer: LeadViewer, lead: LeadRef): Promise<boolean> {
  if (canChangeLead(viewer, lead)) return true;
  if (!viewer.venueIds) return false;
  return leadInScope({ scoped: true, venueIds: viewer.venueIds, userId: viewer.id }, lead.id);
}

/**
 * The ones among `ids` this person may change, for the bulk actions. Venue-scoped
 * roles are narrowed by their own filter (filterLeadIdsInScope) before this.
 */
export async function changeableLeadIds(user: { id?: string | null; role?: string | null }, ids: string[]): Promise<string[]> {
  const role = String(user.role ?? "");
  if (ids.length === 0 || managesLeads(role) || isVenueScopedRole(role)) return ids;
  const viewer = await leadViewer(user);
  const rows = await prisma.lead.findMany({
    where: { id: { in: ids } },
    select: { id: true, assignedToId: true, salesTeam: true },
  });
  const mine = new Set(rows.filter((l) => canChangeLead(viewer, l)).map((l) => l.id));
  return ids.filter((id) => mine.has(id));
}
