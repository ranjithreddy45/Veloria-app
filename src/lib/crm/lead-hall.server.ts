import "server-only";
import { prisma } from "@/lib/prisma";
import { leadHall, type LeadHall } from "@/lib/crm/lead-hall";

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
