import "server-only";
import { advancesBetween, closedLeads } from "@/lib/crm/advances.server";
import { shiftDayKey } from "@/lib/crm/ist-month";
import { istDayWindow } from "@/lib/crm/lead-filters";
import { targetsInForce } from "@/lib/crm/sales-targets.server";
import { closureWeeks, ownerAt, weeklyClosures, type OwnerMove, type WeeklyClosures } from "@/lib/crm/weekly-closures";
import { prisma } from "@/lib/prisma";

const SALES = new Set<string>(["SALES_EXEC", "SALES_HEAD"]);
/** LeadHistory rows written when the lead itself is new: nobody held it before. */
const NEW_LEAD = new Set(["lead_create", "capture", "web_form", "import", "meta_sheet_import", "assignment_rule"]);

/** Leads closed in each of the past 3 months' weeks, per person. Read only. */
export async function loadWeeklyClosures(now: Date = new Date()): Promise<WeeklyClosures> {
  const weeks = closureWeeks(now);
  const start = istDayWindow(weeks.at(-1)!)!.start;
  // To the end of this week: a payment is often dated later the same day.
  const end = istDayWindow(shiftDayKey(weeks[0]!, 7))!.start;
  const [advances, targets] = await Promise.all([advancesBetween(start, end), targetsInForce(null, now)]);
  const closed = closedLeads(advances, start, end);
  const leadIds = closed.flatMap((a) => a.leadId ?? []);

  const [leads, moves, quotes] = await Promise.all([
    prisma.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, title: true, contact: { select: { firstName: true, lastName: true } } } }),
    ownerMoves(leadIds),
    prisma.salesQuotation.findMany({
      where: { leadId: { in: leadIds } },
      orderBy: { createdAt: "desc" },
      select: { leadId: true, invoiceId: true, createdById: true },
    }),
  ]);

  const regulars = targets.filter((t) => t.bookings > 0 || Number(t.bookingValue) > 0).map((t) => t.userId);
  const held = closed.map((a) => {
    const at = a.leadId ? (a.leadFirstPaidAt ?? a.at) : a.at;
    const mine = quotes.filter((q) => q.leadId === a.leadId);
    return {
      at,
      leadId: a.leadId,
      ownerId: a.leadId ? ownerAt(moves.get(a.leadId) ?? [], at, a.ownerId) : null,
      quotedBy: a.leadId ? ((mine.find((q) => q.invoiceId === a.invoiceId) ?? mine[0])?.createdById ?? null) : null,
    };
  });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set([...regulars, ...held.flatMap((h) => [h.ownerId, h.quotedBy].filter((id) => id !== null))])] } },
    select: { id: true, name: true, email: true, role: true, isActive: true },
  });
  const inSales = new Set(users.filter((u) => SALES.has(u.role)).map((u) => u.id));
  const leadOf = new Map(leads.map((l) => [l.id, l]));

  return weeklyClosures(
    weeks,
    held.map((h) => {
      const lead = h.leadId ? leadOf.get(h.leadId) : undefined;
      return {
        at: h.at,
        leadId: h.leadId,
        // Nothing says who held it: the salesperson who made the quotation that was paid.
        personId: h.ownerId ?? (h.quotedBy && inSales.has(h.quotedBy) ? h.quotedBy : null),
        customer: lead ? `${lead.contact.firstName} ${lead.contact.lastName ?? ""}`.trim() || lead.title : "Payment without a lead",
      };
    }),
    users.map((u) => ({ id: u.id, name: u.name ?? u.email ?? "Unnamed", active: u.isActive })),
    regulars,
  );
}

/**
 * Every recorded change of owner. LeadHistory has them all since 18 Dec 2026;
 * before that only bulk moves were kept, in the activity log, in two shapes.
 */
async function ownerMoves(leadIds: string[]): Promise<Map<string, OwnerMove[]>> {
  const out = new Map<string, OwnerMove[]>();
  if (leadIds.length === 0) return out;
  const add = (id: string, m: OwnerMove) => out.set(id, [...(out.get(id) ?? []), m]);
  const [history, log] = await Promise.all([
    prisma.leadHistory.findMany({ where: { leadId: { in: leadIds }, field: "OWNER" }, select: { leadId: true, fromValue: true, toValue: true, via: true, createdAt: true } }),
    prisma.activityLog.findMany({
      where: { entityId: { in: leadIds }, action: { in: ["BULK_ASSIGN", "REASSIGN_BULK", "REASSIGN_FROM_INACTIVE"] } },
      select: { entityId: true, changes: true, createdAt: true },
    }),
  ]);
  for (const h of history) add(h.leadId, { at: h.createdAt, from: h.fromValue ?? (NEW_LEAD.has(h.via) ? h.toValue : undefined), to: h.toValue });
  for (const l of log) {
    // Since 18 Dec a bulk move is in both; LeadHistory is the one that says from whom.
    if (history.some((h) => h.leadId === l.entityId && Math.abs(h.createdAt.getTime() - l.createdAt.getTime()) < 60_000)) continue;
    const c = (l.changes ?? {}) as { from?: string | null; assignedToId?: string | null | { from?: string | null; to?: string | null } };
    const moved = c.assignedToId;
    add(l.entityId, moved && typeof moved === "object" ? { at: l.createdAt, from: moved.from ?? undefined, to: moved.to ?? null } : { at: l.createdAt, from: c.from ?? undefined, to: moved ?? null });
  }
  return out;
}
