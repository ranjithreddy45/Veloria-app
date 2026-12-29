import "server-only";
import { closedDay, readClosedOn, type ClosedDay } from "@/lib/crm/closed-day";
import { leadsWithPayment } from "@/lib/fix-list/checks/lead-payments.server";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

export interface DayRange {
  gte?: Date;
  lte?: Date;
  lt?: Date;
}

/** leadId → the day it closed, for every Won lead (or only these ones). See closed-day.ts for the rule. */
export async function closedDays(ids?: readonly string[]): Promise<Map<string, ClosedDay>> {
  const out = new Map<string, ClosedDay>();
  if (ids && ids.length === 0) return out;
  const [leads, paid] = await Promise.all([
    prisma.lead.findMany({
      where: { status: "WON", deletedAt: null, ...(ids ? { id: { in: [...ids] } } : {}) },
      select: { id: true, closedOn: true, wonAt: true, eventDate: true },
    }),
    leadsWithPayment(),
  ]);
  for (const l of leads) {
    const day = closedDay({ closedOn: l.closedOn, firstPaidAt: paid.get(l.id) ?? null, wonAt: l.wonAt, eventDate: l.eventDate });
    if (day) out.set(l.id, day);
  }
  return out;
}

/** The Won leads whose closing day falls in the range. */
export function closedIn(days: ReadonlyMap<string, ClosedDay>, range: DayRange): string[] {
  const out: string[] = [];
  for (const [id, { at }] of days) {
    if ((!range.gte || at >= range.gte) && (!range.lte || at <= range.lte) && (!range.lt || at < range.lt)) out.push(id);
  }
  return out;
}

/**
 * Prisma filter for "won in this period": Won leads by the day they closed.
 * No period = every Won lead. The one filter behind every such count.
 */
export async function wonInWhere(range?: DayRange): Promise<{ status: "WON"; id?: { in: string[] } }> {
  if (!range || Object.keys(range).length === 0) return { status: "WON" };
  return { status: "WON", id: { in: closedIn(await closedDays(), range) } };
}

/**
 * The closing day typed into the Won box or on the lead page, checked. Once a
 * payment is recorded it decides the day, and only a lead manager may overrule it.
 */
export async function closedOnToSave(
  lead: { id: string; eventDate: Date | null },
  value: unknown,
  role: string,
  now: Date = new Date(),
): Promise<{ ok: true; closedOn: Date | null } | { ok: false; error: string }> {
  const read = readClosedOn(value, lead.eventDate, now);
  if (!read.ok || hasPermission(role, "leads:assign")) return read;
  if ((await leadsWithPayment()).has(lead.id)) {
    return { ok: false, error: "This lead closed on the day of its first payment. Only a manager can change that." };
  }
  return read;
}
