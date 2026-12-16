// ============================================================
// DB-backed helpers for the CRM venue scope on Sales-front rows that reach a
// lead / contact only through a PLAIN id column (no Prisma relation): Task,
// CrmNote, SiteVisitBooking, MissedCallRescue, SmsMessage, intent rows, ...
// Those cannot be filtered with a nested relation where, so a scoped user's
// visible lead / contact ids are resolved once (small per venue) and used as
// `leadId: { in: ids }`.
//
// Every helper returns null / {} / true for an UNSCOPED scope, so callers
// leave other roles' queries untouched.
//
// A plain module, NOT "use server".
// ============================================================

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  type VenueScope,
  contactInScope,
  contactScopeWhere,
  leadInScope,
  leadScopeWhere,
} from "@/lib/crm-venue/scope";
import { SCOPED_USERS_SEE_ALL_LEADS } from "@/lib/crm-venue/where";
import { dealScopeWhere, siteVisitScopeWhere } from "./where";

/**
 * Ids of the (live) leads a scoped user may see; null when there is no lead
 * filter at all — an unscoped user, or a scoped one while every lead is open
 * to them (SCOPED_USERS_SEE_ALL_LEADS). Callers treat null as "no filter".
 */
export async function scopedLeadIds(scope: VenueScope): Promise<string[] | null> {
  if (!scope.scoped || SCOPED_USERS_SEE_ALL_LEADS) return null;
  const rows = await prisma.lead.findMany({
    where: { AND: [{ deletedAt: null }, leadScopeWhere(scope)] },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Ids of the (live) contacts a scoped user may see; null when unscoped. */
export async function scopedContactIds(scope: VenueScope): Promise<string[] | null> {
  if (!scope.scoped) return null;
  const rows = await prisma.contact.findMany({
    where: { AND: [{ deletedAt: null }, contactScopeWhere(scope)] },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** A website / widget enquiry is in scope only when it names one of the venues. */
export async function inquiryInScope(scope: VenueScope, inquiryId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!inquiryId) return false;
  const row = await prisma.widgetInquiry.findUnique({ where: { id: inquiryId }, select: { venueId: true } });
  return !!row?.venueId && scope.venueIds.includes(row.venueId);
}

/**
 * Is the parent of a note / task / message (a lead, an enquiry contact or a
 * widget inquiry) in scope? Checks whichever id is given; with none given a
 * scoped user is refused (the row cannot be tied to a venue).
 */
export async function parentInScope(
  scope: VenueScope,
  parent: { leadId?: string | null; contactId?: string | null; inquiryId?: string | null },
): Promise<boolean> {
  if (!scope.scoped) return true;
  if (parent.leadId) return leadInScope(scope, parent.leadId);
  if (parent.contactId) return contactInScope(scope, parent.contactId);
  if (parent.inquiryId) return inquiryInScope(scope, parent.inquiryId);
  return false;
}

/**
 * Tasks a scoped user may see: their own (assignee or creator), tasks on a
 * booking at their venues, and tasks on a lead / enquiry contact they may see.
 * `{}` when unscoped.
 */
export async function taskScopeWhere(scope: VenueScope): Promise<Prisma.TaskWhereInput> {
  if (!scope.scoped) return {};
  const [leadIds, contactIds] = await Promise.all([scopedLeadIds(scope), scopedContactIds(scope)]);
  return {
    OR: [
      { assigneeId: scope.userId },
      { creatorId: scope.userId },
      { booking: { is: { venueId: { in: scope.venueIds } } } },
      // leadIds null = every lead is open to them: any task on a lead.
      ...(leadIds === null ? [{ leadId: { not: null } }] : leadIds.length ? [{ leadId: { in: leadIds } }] : []),
      ...(contactIds && contactIds.length ? [{ contactId: { in: contactIds } }] : []),
    ],
  };
}

/** Narrow a list of lead ids to the ones a scoped user may see; the list itself when unscoped. */
export async function filterLeadIdsInScope(scope: VenueScope, ids: string[]): Promise<string[]> {
  if (!scope.scoped || ids.length === 0) return ids;
  const rows = await prisma.lead.findMany({
    where: { AND: [{ id: { in: ids } }, leadScopeWhere(scope)] },
    select: { id: true },
  });
  const ok = new Set(rows.map((r) => r.id));
  return ids.filter((id) => ok.has(id));
}

/** Narrow a list of contact ids to the ones a scoped user may see; the list itself when unscoped. */
export async function filterContactIdsInScope(scope: VenueScope, ids: string[]): Promise<string[]> {
  if (!scope.scoped || ids.length === 0) return ids;
  const rows = await prisma.contact.findMany({
    where: { AND: [{ id: { in: ids } }, contactScopeWhere(scope)] },
    select: { id: true },
  });
  const ok = new Set(rows.map((r) => r.id));
  return ids.filter((id) => ok.has(id));
}

/**
 * For a model with plain `leadId` and `contactId` columns (MissedCallRescue,
 * MessageIntentClassification, WhatsAppReplyDraft, ...): rows on a lead OR a
 * contact the scoped user may see. Rows with neither (e.g. an unknown caller)
 * match nothing. null when unscoped — spread it only for a CRM.
 */
export async function leadOrContactPlainScope(
  scope: VenueScope,
): Promise<{
  OR: Array<{ leadId: { in: string[] } | { not: null } } | { contactId: { in: string[] } }>;
} | null> {
  if (!scope.scoped) return null;
  const [leadIds, contactIds] = await Promise.all([scopedLeadIds(scope), scopedContactIds(scope)]);
  return {
    OR: [
      // leadIds null = every lead is open to them: any row on a lead.
      { leadId: leadIds === null ? { not: null } : { in: leadIds } },
      { contactId: { in: contactIds ?? [] } },
    ],
  };
}

/** Single-deal check for a scoped user; always true when unscoped. */
export async function dealInScope(scope: VenueScope, dealId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!dealId) return false;
  const n = await prisma.deal.count({ where: { AND: [{ id: dealId }, dealScopeWhere(scope)] } });
  return n > 0;
}

/** Site visits a scoped user may see (resolves their lead ids); `{}` when unscoped. */
export async function siteVisitScopeWhereFor(scope: VenueScope): Promise<Prisma.SiteVisitBookingWhereInput> {
  if (!scope.scoped) return {};
  return siteVisitScopeWhere(scope, await scopedLeadIds(scope));
}

/** Single site-visit check for a scoped user; always true when unscoped. */
export async function siteVisitInScope(scope: VenueScope, visitId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!visitId) return false;
  const n = await prisma.siteVisitBooking.count({
    where: { AND: [{ id: visitId }, await siteVisitScopeWhereFor(scope)] },
  });
  return n > 0;
}

/** Single-task check for a scoped user; always true when unscoped. */
export async function taskInScope(scope: VenueScope, taskId: string | null | undefined): Promise<boolean> {
  if (!scope.scoped) return true;
  if (!taskId) return false;
  const n = await prisma.task.count({ where: { AND: [{ id: taskId }, await taskScopeWhere(scope)] } });
  return n > 0;
}
