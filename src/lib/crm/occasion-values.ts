import { prisma } from "@/lib/prisma";
import { OCCASION_NONE, occasionKey, rawValuesForOccasion } from "@/lib/crm/occasion";
import { istDayWindow, type LeadListFilters } from "@/lib/crm/lead-filters";
import { advancesBetween, closedLeads } from "@/lib/crm/advances.server";
import { closedDays, closedIn } from "@/lib/crm/closed-days.server";

// Shared by the leads list (lead.actions) and the CSV export (export.actions):
// an occasion filter must resolve to the same spellings in both, or the file
// and the screen disagree. Export used to skip this and got `in: []` — an
// occasion-filtered export came out empty.

/**
 * Lead.eventType is free text, so an occasion filter has to be resolved against
 * the spellings actually on record before it can become SQL. One tiny DISTINCT
 * query, and only when the filter is in use. For "NONE" it collects the
 * whitespace-only values, which mean "not recorded" just as null does.
 */
export async function withOccasionValues<T extends LeadListFilters | undefined>(params: T): Promise<T> {
  // The sold and won periods are resolved here too, so the list, its counts and the CSV
  // export all read the same leads (every caller goes through this function).
  const withSold = params && (params.soldFrom || params.soldTo) ? { ...params, soldLeadIds: await soldLeadIds(params.soldFrom, params.soldTo) } : params;
  const withWon = withSold && (withSold.wonFrom || withSold.wonTo) ? { ...withSold, wonLeadIds: await wonLeadIds(withSold.wonFrom, withSold.wonTo) } : withSold;
  return resolveOccasion(withWon as T);
}

/** Won leads that closed in an IST day range (inclusive, either end open). An unreadable day matches nothing. */
export async function wonLeadIds(fromISO?: string, toISO?: string): Promise<string[]> {
  const from = fromISO ? istDayWindow(fromISO) : null;
  const to = toISO ? istDayWindow(toISO) : null;
  if ((fromISO && !from) || (toISO && !to)) return [];
  return closedIn(await closedDays(), { gte: from?.start, lte: to?.end });
}

/** The first sale on record: a sold period with no start begins here. */
const EARLIEST = new Date("2020-01-01T00:00:00+05:30");

/**
 * Leads sold in an IST day range (inclusive): each lead once, in the month of
 * its first-ever payment (closedLeads). An unreadable day matches nothing.
 */
export async function soldLeadIds(fromISO?: string, toISO?: string, now: Date = new Date()): Promise<string[]> {
  const from = fromISO ? istDayWindow(fromISO) : null;
  const to = toISO ? istDayWindow(toISO) : null;
  if ((fromISO && !from) || (toISO && !to)) return [];
  const start = from?.start ?? EARLIEST;
  const end = to ? new Date(to.end.getTime() + 1) : now;
  if (!(end > start)) return [];
  const closed = closedLeads(await advancesBetween(start, end), start, end);
  return [...new Set(closed.flatMap((a) => (a.leadId ? [a.leadId] : [])))];
}

async function resolveOccasion<T extends LeadListFilters | undefined>(params: T): Promise<T> {
  const occasion = params?.occasion?.trim();
  if (!params || !occasion) return params;
  const rows = await prisma.lead.findMany({
    where: { deletedAt: null, eventType: { not: null } },
    distinct: ["eventType"],
    select: { eventType: true },
  });
  const distinctRaw = rows.map((r) => r.eventType);
  const occasionValues =
    occasion === OCCASION_NONE
      ? distinctRaw.filter((raw): raw is string => raw != null && occasionKey(raw) == null)
      : rawValuesForOccasion(occasion, distinctRaw);
  return { ...params, occasionValues };
}
