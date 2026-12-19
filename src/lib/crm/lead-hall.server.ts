import "server-only";
import { prisma } from "@/lib/prisma";
import { leadHall, type LeadHall } from "@/lib/crm/lead-hall";

/** Filter value for a lead with no hall anywhere, as the Property filter spells it. */
export const NO_HALL = "UNASSIGNED";
/** A hall of somebody else's, typed on a quotation. The Property filter has no entry for it. */
export const OUTSIDE_HALL = "OUTSIDE";

/**
 * Every property a lead counts under, by exactly the Property filter's rule
 * (lead-filters.ts): its own hall, else the hall of each live quotation.
 */
export async function venueKeysForLeads(leads: readonly { id: string; preferredVenueId: string | null }[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const ask: string[] = [];
  for (const l of leads) {
    if (l.preferredVenueId) out.set(l.id, [l.preferredVenueId]);
    else ask.push(l.id);
  }
  const asked = new Set(ask);
  const quotes = asked.size
    ? await prisma.salesQuotation.findMany({
        where: {
          leadId: { not: null },
          supersededAt: null,
          OR: [{ venueId: { not: null } }, { customVenueName: { not: null } }],
        },
        orderBy: { createdAt: "desc" },
        select: { leadId: true, venueId: true },
      })
    : [];
  for (const q of quotes) {
    if (!q.leadId || !asked.has(q.leadId)) continue;
    const key = q.venueId ?? OUTSIDE_HALL;
    const keys = out.get(q.leadId);
    if (!keys) out.set(q.leadId, [key]);
    else if (!keys.includes(key)) keys.push(key);
  }
  for (const id of ask) if (!out.has(id)) out.set(id, [NO_HALL]);
  return out;
}

/**
 * The hall of each lead (see lead-hall.ts for the rule). Leads with no hall
 * recorded anywhere are simply absent from the map. Reads only.
 */
export async function hallsForLeads(leadIds: readonly string[]): Promise<Map<string, LeadHall>> {
  const ids = [...new Set(leadIds.filter(Boolean))];
  const out = new Map<string, LeadHall>();
  if (ids.length === 0) return out;

  const [leads, quotes] = await Promise.all([
    prisma.lead.findMany({
      where: { id: { in: ids } },
      select: { id: true, preferredVenue: { select: { id: true, name: true } } },
    }),
    // Newest first, so the first row seen for a lead is its newest live quote.
    prisma.salesQuotation.findMany({
      where: {
        leadId: { in: ids },
        supersededAt: null,
        OR: [{ venueId: { not: null } }, { customVenueName: { not: null } }],
      },
      orderBy: { createdAt: "desc" },
      select: { leadId: true, customVenueName: true, venue: { select: { id: true, name: true } } },
    }),
  ]);

  const quoteOf = new Map<string, (typeof quotes)[number]>();
  for (const q of quotes) if (q.leadId && !quoteOf.has(q.leadId)) quoteOf.set(q.leadId, q);

  for (const l of leads) {
    const hall = leadHall({ preferred: l.preferredVenue, quote: quoteOf.get(l.id) ?? null });
    if (hall) out.set(l.id, hall);
  }
  return out;
}
