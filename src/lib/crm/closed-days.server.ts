import "server-only";
import { closedDay, noonOf, readClosedOn, type ClosedDay } from "@/lib/crm/closed-day";
import { istDayKey } from "@/lib/crm/ist-month";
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

/** One closed deal, for reports: who holds the lead, what it is worth, and the day it closed. */
export interface WonLead {
  id: string;
  ownerId: string | null;
  source: string;
  contactId: string;
  createdAt: Date;
  /** The booking value typed when it was marked Won, else the estimate. */
  value: number;
  closedAt: Date;
}

/**
 * The leads closed in a period, whenever they came in or were typed up. What a
 * report should read when it says "won", "closed" or "booked" for some dates.
 */
export async function wonLeadsIn(range: DayRange, opts: { ownerIds?: readonly string[] | null } = {}): Promise<WonLead[]> {
  const days = await closedDays();
  const leads = await prisma.lead.findMany({
    where: { id: { in: closedIn(days, range) }, ...(opts.ownerIds ? { assignedToId: { in: [...opts.ownerIds] } } : {}) },
    select: { id: true, assignedToId: true, source: true, contactId: true, createdAt: true, bookingValue: true, estimatedValue: true },
  });
  return leads.map((l) => ({
    id: l.id,
    ownerId: l.assignedToId,
    source: l.source,
    contactId: l.contactId,
    createdAt: l.createdAt,
    value: Number(l.bookingValue ?? l.estimatedValue ?? 0),
    closedAt: days.get(l.id)!.at,
  }));
}

/**
 * The closing day to save when a lead becomes Won and nobody picked a day.
 * Undefined = leave it. A lead won once before keeps its first wonAt (Google
 * Ads), so without this its second win would be dated by the first one.
 */
export async function closedOnForWin(
  lead: { id: string; status: string; wonAt: Date | null; closedOn: Date | null; eventDate: Date | null },
  now: Date = new Date(),
): Promise<Date | null | undefined> {
  if (lead.status === "WON" || (!lead.wonAt && !lead.closedOn)) return undefined;
  if ((await leadsWithPayment()).has(lead.id)) return null; // the first payment dates it
  const today = istDayKey(now);
  const event = lead.eventDate ? istDayKey(lead.eventDate) : today;
  return noonOf(event < today ? event : today);
}
