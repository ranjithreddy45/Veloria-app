import "server-only";
import { DEFAULT_LEAD_RULES, type LeadRuleSet } from "@/lib/crm/lead-rules";
import { prisma } from "@/lib/prisma";

/** The stale and Good fit rules in force. No row saved yet = the defaults. */
export async function loadLeadRules(): Promise<LeadRuleSet> {
  const [saved, properties] = await Promise.all([
    prisma.leadRules.findUnique({ where: { id: "default" } }),
    prisma.leadPropertyRule.findMany({ select: { venueId: true, minGuests: true } }),
  ]);
  return {
    staleNewHours: saved?.staleNewHours ?? DEFAULT_LEAD_RULES.staleNewHours,
    staleOpenDays: saved?.staleOpenDays ?? DEFAULT_LEAD_RULES.staleOpenDays,
    minGuests: saved?.minGuests ?? DEFAULT_LEAD_RULES.minGuests,
    byVenue: Object.fromEntries(properties.map((r) => [r.venueId, r.minGuests])),
  };
}
