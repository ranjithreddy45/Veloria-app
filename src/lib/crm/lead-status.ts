// ============================================================
// One place that decides whether a lead may change status.
// ------------------------------------------------------------
// The guards for this were copy-pasted across nine write paths and had already
// drifted apart: the single-lead dropdown checks owner + junk-quality, the bulk
// action checks owner only, the pipeline drag checks owner only, and macros,
// workflows, deal-to-booking and CSV import check nothing at all. A rule is
// only as strong as its weakest call site, and Qualified is about to start
// costing money — it is what teaches Google Ads what to bid on.
//
// So: every path calls guardLeadStatusChange() with whatever Prisma client it
// already has (transaction or not), gets back either a refusal with a sentence
// a human can act on, or the timestamps to merge into its own update.
// ============================================================

import { closedOnForWin } from "@/lib/crm/closed-days.server";
import type { Prisma, PrismaClient } from "@prisma/client";

import {
  stampsForStatus,
  validateLeadStatusChange,
} from "@/lib/marketing/lead-status-rules";
import { nextBusinessDayIst } from "@/lib/crm/follow-up-time";
import { recordLeadChange, tryRecordLeadChange, type LeadChangeMeta } from "@/lib/crm/lead-history";

/** Any Prisma client — the base one or a transaction. */
type Db = PrismaClient | Prisma.TransactionClient;

/** What to write along with the new status. */
export interface StatusStamps {
  qualifiedAt?: Date;
  wonAt?: Date;
  /** Set only when a lead that was Won before is Won again. */
  closedOn?: Date | null;
  /** Set only when the lead becomes a working lead with no follow-up at all. */
  followUpDate?: Date;
}

const WORKING = ["NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"];

/**
 * An open lead must always have a next follow-up. When a status change would
 * leave one without, it gets the next business day. A date already there stays,
 * even a missed one: that is overdue work, not a gap.
 */
export function followUpStamp(nextStatus: string, followUpDate: Date | null | undefined, now: Date): { followUpDate?: Date } {
  return WORKING.includes(nextStatus) && !followUpDate ? { followUpDate: nextBusinessDayIst(now) } : {};
}

/** A lead in a batch that may change, with what the change needs to know about it. */
export interface AllowedLead {
  id: string;
  from: string;
  quality?: string | null;
  qualityReason?: string | null;
  lostReason?: string | null;
  stamps: StatusStamps;
}

async function winDay(nextStatus: string, lead: Parameters<typeof closedOnForWin>[0], now: Date): Promise<{ closedOn?: Date | null }> {
  const closedOn = nextStatus === "WON" ? await closedOnForWin(lead, now) : undefined;
  return closedOn === undefined ? {} : { closedOn };
}

export type LeadStatusGuard =
  /** `from` is the status the lead had when checked, for its history row. */
  | { ok: true; from: string; stamps: StatusStamps }
  | { ok: false; error: string };

/**
 * May this lead become `nextStatus`, and what timestamps go with it?
 *
 * Reads the lead inside the caller's own client, so a transaction sees the row
 * it is about to write rather than a stale copy read before it started.
 */
export async function guardLeadStatusChange(
  db: Db,
  leadId: string,
  nextStatus: string,
  now: Date = new Date()
): Promise<LeadStatusGuard> {
  const lead = await db.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true,
      closedOn: true,
      status: true,
      eventDate: true,
      guestCount: true,
      eventType: true,
      bookingValue: true,
      qualifiedAt: true,
      wonAt: true,
      followUpDate: true,
    },
  });
  if (!lead) return { ok: false, error: "Lead not found." };

  const ruled = validateLeadStatusChange(nextStatus, {
    eventDate: lead.eventDate,
    guestCount: lead.guestCount,
    eventType: lead.eventType,
    bookingValue: lead.bookingValue,
  });
  if (!ruled.ok) return { ok: false, error: ruled.error };

  return {
    ok: true,
    from: lead.status,
    stamps: {
      ...stampsForStatus(nextStatus, { qualifiedAt: lead.qualifiedAt, wonAt: lead.wonAt }, now),
      ...followUpStamp(nextStatus, lead.followUpDate, now),
      ...(await winDay(nextStatus, lead, now)),
    },
  };
}

/**
 * The same judgement for a batch, in one round trip.
 *
 * Bulk actions cannot fail as a whole — refusing forty leads because one is
 * missing a guest count would just push people back to changing them one by
 * one — so this partitions instead, and the caller reports how many it skipped.
 */
export async function guardLeadStatusChangeMany(
  db: Db,
  leadIds: string[],
  nextStatus: string,
  now: Date = new Date()
): Promise<{
  allowed: AllowedLead[];
  blocked: { id: string; error: string }[];
}> {
  const leads = await db.lead.findMany({
    where: { id: { in: leadIds } },
    select: {
      id: true,
      closedOn: true,
      leadQuality: true,
      qualityReason: true,
      lostReason: true,
      status: true,
      eventDate: true,
      guestCount: true,
      eventType: true,
      bookingValue: true,
      qualifiedAt: true,
      wonAt: true,
      followUpDate: true,
    },
  });

  const allowed: AllowedLead[] = [];
  const blocked: { id: string; error: string }[] = [];

  for (const lead of leads) {
    const ruled = validateLeadStatusChange(nextStatus, {
      eventDate: lead.eventDate,
      guestCount: lead.guestCount,
      eventType: lead.eventType,
      bookingValue: lead.bookingValue,
    });
    if (!ruled.ok) {
      blocked.push({ id: lead.id, error: ruled.error });
      continue;
    }
    allowed.push({
      id: lead.id,
      from: lead.status,
      quality: lead.leadQuality,
      qualityReason: lead.qualityReason,
      lostReason: lead.lostReason,
      stamps: {
        ...stampsForStatus(nextStatus, { qualifiedAt: lead.qualifiedAt, wonAt: lead.wonAt }, now),
        ...followUpStamp(nextStatus, lead.followUpDate, now),
        ...(await winDay(nextStatus, lead, now)),
      },
    });
  }

  return { allowed, blocked };
}

/**
 * Apply a status to one lead through the guard, for the callers that only need
 * "set it if allowed" and have no other fields to write. The history row goes
 * with the write when `db` is a transaction, straight after it otherwise.
 */
export async function setLeadStatusGuarded(
  db: Db,
  leadId: string,
  nextStatus: string,
  extra: Record<string, unknown> = {},
  meta: LeadChangeMeta = { via: "status_guard" }
): Promise<LeadStatusGuard> {
  const guard = await guardLeadStatusChange(db, leadId, nextStatus);
  if (!guard.ok) return guard;
  await db.lead.update({
    where: { id: leadId },
    data: { status: nextStatus as never, ...guard.stamps, ...extra },
  });
  const change = { leadId, before: { status: guard.from }, after: { status: nextStatus }, ...meta };
  if ("$transaction" in db) await tryRecordLeadChange(db, change);
  else await recordLeadChange(db, change);
  return guard;
}
