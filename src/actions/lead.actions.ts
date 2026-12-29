"use server";

import { isPhoneLead } from "@/lib/crm/call-lead";
import { MISSED_CALLER_KEPT, missedCallersToKeep } from "@/lib/crm/missed-caller-guard";
import { auth } from "@/../auth";
import { effectiveDue, nextBusinessDayIst } from "@/lib/crm/follow-up-time";
import { QUALIFYING_CALL, sortWorklist, worklistItem } from "@/lib/crm/lead-worklist";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import type { LeadHall } from "@/lib/crm/lead-hall";
import { resolveLeadArea } from "@/lib/crm/areas";
import { isKnownLeadArea } from "@/lib/crm/custom-areas.server";
import { ownerChangeError, newLeadOwnerError } from "@/lib/crm/owner-rule";
import { buildOccasionOptions } from "@/lib/crm/occasion";
import { withOccasionValues } from "@/lib/crm/occasion-values";
import { closedOnForWin, closedOnToSave } from "@/lib/crm/closed-days.server";
import { istDayKey } from "@/lib/crm/ist-month";
import { buildLeadListWhere, managesLeads, type LeadListFilters, type LeadScope } from "@/lib/crm/lead-filters";
import { canChangeLeadAsync, canViewLeadAsync, leadViewer, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";
import { venueScopeFor, leadScopeWhere, contactInScope } from "@/lib/crm-venue/scope";
import { chooseLeadVenue } from "@/lib/crm-venue-leads/guards";
import { isEnquirySource } from "@/lib/enquiry-source";
import { Prisma } from "@prisma/client";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { leadSchema, type LeadInput } from "@/schemas/lead.schema";
import { isSafeReceiptDataUrl } from "@/lib/sales/receipt";
import {
  isDataUrl,
  isProxyFileUrl,
  isStorageRef,
  normalizeFileValueForStorage,
  resolveFileValues,
  storeIncomingFile,
} from "@/lib/storage/data-url";
import {
  stampsForStatus,
  validateLeadStatusChange,
} from "@/lib/marketing/lead-status-rules";
import { calculateLeadScore } from "@/lib/lead-scoring";
import { wonBookingError, wonBookingLeadData, type WonBookingInput } from "@/lib/crm/won-booking";
import { serialize } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { evaluateAssignmentRules } from "@/lib/assignment/evaluate";
import { runLeadIntake, leadSlaDeadline } from "@/lib/lead-pipeline";
import { resolveBdRange, istDateStr } from "@/lib/acq/analytics-range";
import { syncLeadToWhatsAppProvider } from "@/lib/integrations/lead-sync";
import { scheduleAutoPushToCallVibe } from "@/lib/integrations/callvibe/push";
import { scheduleLeadsAssignedNotify } from "@/lib/crm/lead-assigned-notify";
import { istDayWindow } from "@/lib/home/ist";
import { after } from "next/server";
import { isSalesTeam, teamForEventType } from "@/lib/crm/sales-team";
import { nextStepError } from "@/lib/crm/after-call";
import { followUpStamp } from "@/lib/crm/lead-status";
import { LOST_REASON_NEEDED, lostHistoryNote, lostLeadData, lostReasonOf, reopenedLeadData } from "@/lib/crm/lost-reasons";
import { assignedAtPatch, callerVia, recordLeadChange, tryRecordLeadChange, type LeadCallerVia } from "@/lib/crm/lead-history";
import { isVenueScopedRole } from "@/lib/roles";
import { salesAccountabilityOn } from "@/lib/sales-ops/access.server";
import { heldForReview, recordDeletion, trashLeads } from "@/lib/sales-ops/deletions.server";
import { checkReason, DELETE_REASON_NEEDED, DELETE_REASONS, UNPAID_NEEDED, type UnpaidAnswer } from "@/lib/sales-ops/rules";
import { salesStatusProblems, saveUnpaidReason, wonNeedsReason } from "@/lib/sales-ops/status-gate.server";
// LeadStatus enum values matching Prisma schema
type LeadStatus = "NEW" | "NOT_CONNECTED" | "CONTACT_NOT_CONNECTED" | "CONTACTED" | "QUALIFIED" | "PROPOSAL_SENT" | "NEGOTIATION" | "WON" | "LOST";


// Roles a lead can be assigned to (mirrors the new/edit form's user list).
// A Customer Relationship Manager can own leads (e.g. the ones they create).
const ASSIGNABLE_ROLES = ["SALES_EXEC", "SALES_HEAD", "EVENT_COORDINATOR", "ADMIN", "SUPER_ADMIN", "CUSTOMER_RELATIONSHIP_MANAGER"];

/** Active users a lead may be assigned to — powers the inline Assign control
 *  on the leads list. Gated on leads:read (names only, no contact details). */

/** A new lead's area: the one picked on the form, else read from its venue / notes. */
async function areaForNewLead(d: { area?: string; preferredVenueId?: string; description?: string | null }) {
  if (d.area && (await isKnownLeadArea(d.area))) return { area: d.area, areaSource: "manual" };
  const venueName = d.preferredVenueId
    ? ((await prisma.venue.findUnique({ where: { id: d.preferredVenueId }, select: { name: true } }))?.name ?? null)
    : null;
  const r = resolveLeadArea({ venueName, text: d.description ?? null });
  return { area: r.area, areaSource: r.source };
}

export async function getAssignableUsers(): Promise<
  { success: true; data: { id: string; name: string | null; role: string }[] } | { success: false; error: string }
> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:read")) {
    return { success: false as const, error: "Insufficient permissions" };
  }
  const users = await prisma.user.findMany({
    where: { isActive: true, role: { in: ASSIGNABLE_ROLES as never } },
    select: { id: true, name: true, role: true },
    orderBy: { name: "asc" },
  });
  return { success: true as const, data: users };
}

// Next business day (skips Sat/Sun) at 09:00 local — used as a default
// follow-up when a lead is created without one, so active leads always surface
// in the Sales Follow-ups queue instead of silently falling out of it (S-11).
// Next working day at 9 am INDIA time. This used the server's clock, which
// runs in UTC, so "9 am" landed at 2:30 PM IST (crm/follow-up-time.ts).
function nextBusinessDay(from: Date = new Date()): Date {
  return nextBusinessDayIst(from);
}

// Keep only safe image values. A NEW upload must be a base64 image data-URL.
// An ALREADY-STORED photo comes back from the edit form as an object-storage
// ref (s3://…) or as the /api/files proxy URL the UI was handed for it — both
// are kept and normalised to the ref, otherwise a round-trip through the edit
// form would silently drop every migrated photo. Anything else — a bare
// string, an https link, a data:text/html payload — is dropped so a tampered
// client can't write an unsafe value into Lead.images. Caps the count BEFORE
// uploading so nothing over the cap lands in the bucket as an orphan. With
// object storage enabled, data-URLs are uploaded here and the ref is stored;
// otherwise the data-URL is stored inline exactly as before.
const MAX_LEAD_IMAGES = 24;
function isAcceptableLeadImage(v: string): boolean {
  return (isSafeReceiptDataUrl(v) && v.startsWith("data:image/")) || isStorageRef(v) || isProxyFileUrl(v);
}
async function sanitizeLeadImages(images: unknown, owner: { leadId?: string; userId: string }): Promise<string[]> {
  if (!Array.isArray(images)) return [];
  const candidates = images
    .filter((v): v is string => typeof v === "string")
    .filter(isAcceptableLeadImage)
    .slice(0, MAX_LEAD_IMAGES);
  const out: string[] = [];
  for (const v of candidates) {
    if (isDataUrl(v)) {
      out.push(await storeIncomingFile(v, { prefix: "leads", ownerType: "Lead", ownerId: owner.leadId, createdById: owner.userId }));
    } else {
      const ref = await normalizeFileValueForStorage(v);
      if (ref) out.push(ref);
    }
  }
  return out;
}

// Returns an error string if the id is not a real, active, assignable user; null if OK.
async function assigneeInvalid(userId: string): Promise<string | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });
  if (!u || !u.isActive || !ASSIGNABLE_ROLES.includes(u.role)) {
    return "Assigned user is invalid or not assignable.";
  }
  return null;
}

// ============================================================
// Lead list filters + ownership scoping (shared by the list and its KPIs)
// ============================================================
// Filter/scope semantics live in ONE place, shared with the CSV export — see
// lib/crm/lead-filters. The export used to be unable to reach this logic, which
// is why it ignored filters entirely.
export type { LeadListFilters, LeadScope } from "@/lib/crm/lead-filters";

/**
 * Ceiling on one page of leads. Deliberately above what any caller asks for, so
 * the cap is a memory backstop rather than a silent editor of the result set.
 * Raised from 500 to 50,000 (2026-09-10) — the leads page loads the whole
 * pipeline in one go, and the 500 cap started hiding real leads at 782.
 */
const MAX_LEAD_PAGE_SIZE = 50_000;

// ============================================================
// Get Leads (Paginated + Filters)
// ============================================================


/**
 * The Occasion dropdown's options, with counts. Counted under the SAME scope
 * and filters as the list — minus the occasion filter itself — so a number in
 * the dropdown is the number of rows picking it will show.
 */
export async function getLeadOccasionOptions(params?: LeadListFilters) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "leads:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    const { where } = buildLeadListWhere(
      { ...params, occasion: undefined, occasionValues: undefined },
      await leadViewer(session.user)
    );
    const groups = await prisma.lead.groupBy({ by: ["eventType"], where, _count: { _all: true } });
    return {
      success: true as const,
      data: buildOccasionOptions(groups.map((g) => ({ eventType: g.eventType, count: g._count._all }))),
    };
  } catch (error) {
    console.error("[GET_LEAD_OCCASION_OPTIONS_ERROR]", error);
    return { success: false as const, error: "Failed to load occasions" };
  }
}


/**
 * Latest call to each lead's client (any CallLog on the contact) or note on the
 * lead, for OPEN leads only. Two grouped reads, whatever the list size.
 */
async function lastContactByLead(
  leads: { id: string; contactId: string; status: unknown }[],
): Promise<Map<string, Date> | null> {
  try {
    return await readLastContact(leads);
  } catch (e) {
    // Never blank the lead list over an ordering hint: fall back to score order.
    console.error("[LEAD_WORKLIST_CONTACT_READ_FAILED]", e);
    return null;
  }
}

async function readLastContact(
  leads: { id: string; contactId: string; status: unknown }[],
): Promise<Map<string, Date>> {
  const open = leads.filter((l) => String(l.status) !== "WON" && String(l.status) !== "LOST");
  const out = new Map<string, Date>();
  if (open.length === 0) return out;
  const [calls, notes] = await Promise.all([
    prisma.callLog.groupBy({
      by: ["contactId"],
      where: { contactId: { in: [...new Set(open.map((l) => l.contactId))] }, ...QUALIFYING_CALL },
      _max: { createdAt: true },
    }),
    prisma.crmNote.groupBy({
      by: ["leadId"],
      where: { leadId: { in: open.map((l) => l.id) } },
      _max: { createdAt: true },
    }),
  ]);
  const byContact = new Map(calls.map((c) => [c.contactId, c._max.createdAt]));
  const byLead = new Map(notes.map((n) => [n.leadId, n._max.createdAt]));
  for (const l of open) {
    const a = byContact.get(l.contactId) ?? null;
    const b = byLead.get(l.id) ?? null;
    const latest = a && b ? (a > b ? a : b) : (a ?? b);
    if (latest) out.set(l.id, latest);
  }
  return out;
}

export async function getLeads(params?: LeadListFilters & {
  page?: number;
  limit?: number;
  // default: "todo" (lead-worklist.ts: new-and-uncalled, due follow-ups, …);
  // "score" is the old hot-lead order.
  sort?: "todo" | "score" | "recent" | "cold";
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const page = Math.max(1, Math.floor(params?.page ?? 1));
    // Page-size ceiling. This used to be 100 while the leads page asked for 500,
    // so the page rendered 100 rows beside a header reading the TRUE count from
    // getLeadStats — 141 leads announced, 100 findable, and nothing on screen
    // explaining the gap.
    //
    // Worse than the missing count: the default sort is score-descending, so the
    // rows dropped were always the LOWEST-scoring ones. Fresh, unworked, unscored
    // enquiries are exactly what falls off that edge — the leads a rep most needs
    // to see. A cap is not allowed to decide which leads exist.
    //
    // The ceiling is real (a nested include over thousands of rows is a genuine
    // memory concern) but it now sits above what any caller asks for, and
    // `total` is returned so the UI can say when it bites.
    const limit = Math.min(Math.max(1, Math.floor(params?.limit ?? 50)), MAX_LEAD_PAGE_SIZE);
    const skip = (page - 1) * limit;

    const { where, scope, canViewAll, viewerTeam, teamFilter } = buildLeadListWhere(
      await withOccasionValues(params),
      await leadViewer(session.user),
    );

    const [leads, total] = await Promise.all([
      prisma.lead.findMany({
        where,
        // Database order: score (then newest). The default "todo" view is
        // re-sorted below (lib/crm/lead-worklist); "recent" = newest first.
        orderBy:
          params?.sort === "recent"
            ? { createdAt: "desc" }
            : params?.sort === "cold"
              ? [
                  // The follow-up worklist: who has been left alone longest.
                  //
                  // `nulls: "first"` is the whole point. A lead nobody has EVER
                  // touched has lastTouchedAt = null, and that is the most
                  // urgent row on the board, not the least — Postgres sorts
                  // NULLs last by default, which would bury exactly the leads
                  // that have been completely forgotten.
                  { lastTouchedAt: { sort: "asc", nulls: "first" } },
                  { createdAt: "asc" },
                ]
              : [{ score: "desc" }, { createdAt: "desc" }],
        skip,
        take: limit,
        // The list never renders lead photos, but `images` holds base64
        // data-URLs — shipping them for every row multiplied the payload by
        // orders of magnitude. The detail page loads them on its own.
        omit: { images: true },
        include: {
          contact: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
            },
          },
          assignedTo: {
            select: { id: true, name: true, email: true },
          },
          // Ad attribution for the list's Campaign + Click-ID-present columns.
          attribution: {
            select: {
              gadsCampaignId: true,
              utmCampaign: true,
              campaign: true,
              gclid: true,
              gbraid: true,
              wbraid: true,
              campaignRef: { select: { name: true } },
            },
          },
        },
      }),
      prisma.lead.count({ where }),
    ]);

    // Every row carries its "next step"; the default order is the to-do list.
    // Display only: this reads calls and notes, it never writes to a lead.
    const lastContact = await lastContactByLead(leads);
    // Which hall each lead is about (its own field, else its quote, else its
    // site visit). Display only. A failure here must not cost the whole list.
    const halls = await hallsForLeads(leads.map((l) => l.id)).catch((e: unknown) => {
      console.error("[GET_LEADS_HALLS_ERROR]", e);
      return new Map<string, LeadHall>();
    });
    const now = new Date();
    const withNext = leads.map((l) => ({
      ...l,
      hall: halls.get(l.id) ?? null,
      nextStep: lastContact
        ? worklistItem(
            {
              status: String(l.status),
              source: String(l.source),
              createdAt: l.createdAt,
              followUpDate: l.followUpDate,
              score: l.score,
              lastContactAt: lastContact.get(l.id) ?? null,
            },
            now,
          )
        : undefined,
    }));
    // Only reorder when this page holds the whole list (fewer rows than the
    // page size); a partial page keeps the database's score order.
    const todo =
      !!lastContact && (params?.sort ?? "todo") === "todo" && page === 1 && leads.length < limit;
    const rows = todo ? sortWorklist(withNext, (l) => l.nextStep!) : withNext;

    return {
      success: true as const,
      data: {
        data: serialize(rows),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        // Effective (post-permission) scope + whether this viewer may switch to
        // "All leads". The UI renders the toggle from these, never from its own
        // role guess.
        scope,
        canViewAll,
        viewerTeam,
        teamFilter,
      },
    };
  } catch (error) {
    console.error("[GET_LEADS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch leads" };
  }
}

// ============================================================
// Get Lead Stats (aggregate KPIs — not capped by pagination)
// ============================================================

// Header KPIs must reflect ALL leads matching the current scope + filters, not the
// paginated slice the list renders, so they're computed with DB aggregates here.
// `total` = every active lead in scope; `pipelineValue` = Σ estimatedValue over
// OPEN statuses only (excludes WON/LOST), matching the "Pipeline value"
// definition used elsewhere (S-1).
//
// It takes the SAME filter/scope input as getLeads and resolves it through the
// same server-side builder, so the header can never report a number the list
// isn't allowed to show (e.g. an org-wide total above a rep's own rows).
export async function getLeadStats(params?: LeadListFilters) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const { where } = buildLeadListWhere(await withOccasionValues(params), await leadViewer(session.user));

    const [total, openAgg] = await Promise.all([
      prisma.lead.count({ where }),
      prisma.lead.aggregate({
        // AND (not a spread) so an explicit status filter is intersected with the
        // open-status rule rather than overwritten by it — filtering to Won must
        // report ₹0 pipeline, not "all open leads".
        where: { AND: [where, { status: { notIn: ["WON", "LOST"] } }] },
        _sum: { estimatedValue: true },
      }),
    ]);

    return {
      success: true as const,
      data: {
        total,
        pipelineValue: Number(openAgg._sum.estimatedValue ?? 0),
      },
    };
  } catch (error) {
    console.error("[GET_LEAD_STATS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch lead stats" };
  }
}

// ============================================================
// Get Single Lead
// ============================================================

export async function getLead(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const lead = await prisma.lead.findFirst({
      where: { id, deletedAt: null },
      include: {
        contact: true,
        // First-touch marketing attribution. It has been captured on every
        // web/ad lead since the attribution layer shipped — utm_campaign,
        // gclid, source, medium — and NOTHING has ever rendered it, so the
        // campaign that produced a lead sat in the database invisible.
        //
        // It matters here specifically because the Google Ads campaigns are
        // split by LOCATION: knowing which one a lead came from tells the rep
        // which venue the enquiry is really about before they call.
        attribution: {
          select: {
            campaign: true,
            utmCampaign: true,
            source: true,
            utmSource: true,
            medium: true,
            utmMedium: true,
            term: true,
            content: true,
            gclid: true,
            // The iOS click ids count too: a lead that arrived through an app
            // or an iOS web click carries one of these instead of a gclid, and
            // the detail page used to call that "no click at all".
            gbraid: true,
            wbraid: true,
            campaignRef: { select: { id: true, name: true } },
          },
        },
        assignedTo: {
          select: { id: true, name: true, email: true, image: true },
        },
        createdBy: {
          select: { id: true, name: true, email: true },
        },
        deal: {
          select: {
            id: true,
            title: true,
            value: true,
            probability: true,
            stage: { select: { name: true, color: true } },
          },
        },
        salesQuotations: {
          select: {
            id: true,
            quoteNumber: true,
            version: true,
            status: true,
            grandTotal: true,
            createdAt: true,
            // The lead page's 8 steps (src/lib/sales/lead-journey.ts): which
            // quotation is live, where it is in approval, and what it led to.
            supersededById: true,
            approvedAt: true,
            submittedAt: true,
            submittedById: true,
            rejectedReason: true,
            invoiceId: true,
            bookingId: true,
            slotBlockedAt: true,
            venueId: true,
            customVenueName: true,
            eventDate: true,
            timeSlot: true,
            quoteGroupId: true,
            tierLabel: true,
          },
          orderBy: { createdAt: "desc" },
        },
        // Step 2 (Requirements) shows the preferred venue by name.
        preferredVenue: { select: { id: true, name: true } },
      },
    });

    if (!lead) {
      return { success: false as const, error: "Lead not found" };
    }
    // canViewLeadAsync = canViewLead for every role; CRM venue scope also
    // counts leads at their venue through a quotation / booking.
    const viewer = await leadViewer(session.user);
    if (!(await canViewLeadAsync(viewer, lead))) {
      return { success: false as const, error: "Lead not found" };
    }

    // Object-storage refs become URLs the browser can load; inline data-URLs
    // pass through untouched. The edit form echoes these back and the
    // sanitizer turns proxy URLs into refs again.
    return { success: true as const, data: serialize({ ...lead, images: await resolveFileValues(lead.images) }), mayChange: await canChangeLeadAsync(viewer, lead) };
  } catch (error) {
    console.error("[GET_LEAD_ERROR]", error);
    return { success: false as const, error: "Failed to fetch lead" };
  }
}

// ============================================================
// Create Lead
// ============================================================

export async function createLead(data: LeadInput & { images?: string[] }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = leadSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const leadData = parsed.data;

    // CRM venue scope: full lead access, so a Customer Relationship Manager's
    // lead may name any venue (defaulted to theirs when they own exactly one
    // and gave none), but only on a contact they can see. No-op for every
    // other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      leadData.preferredVenueId = chooseLeadVenue(scope, leadData.preferredVenueId) ?? undefined;
      if (!(await contactInScope(scope, leadData.contactId))) {
        return { success: false as const, error: "Contact not found" };
      }
    }

    // Verify the contact exists
    const contact = await prisma.contact.findUnique({
      where: { id: leadData.contactId },
    });

    if (!contact) {
      return { success: false as const, error: "Contact not found" };
    }

    // Validate an explicit assignee: must be a real, active, sales-facing user
    // (otherwise a tampered id would silently FK-fail or bypass the role list).
    if (leadData.assignedToId) {
      const ownerErr = newLeadOwnerError({
        canAssign: hasPermission(session.user.role, "leads:assign"),
        actorId: session.user.id as string,
        requestedOwnerId: leadData.assignedToId,
      });
      if (ownerErr) return { success: false as const, error: ownerErr };
      const bad = await assigneeInvalid(leadData.assignedToId);
      if (bad) return { success: false as const, error: bad };
    }

    // Calculate lead score
    const score = calculateLeadScore({
      estimatedValue: leadData.estimatedValue,
      eventDate: leadData.eventDate,
      source: leadData.source,
      guestCount: leadData.guestCount,
      status: "NEW",
    });

    const lead = await prisma.lead.create({
      data: {
        title: leadData.title,
        contactId: leadData.contactId,
        source: leadData.source,
        eventType: leadData.eventType || null,
        salesTeam: teamForEventType(leadData.eventType),
        eventDate: leadData.eventDate || null,
        guestCount: leadData.guestCount || null,
        estimatedValue: leadData.estimatedValue || null,
        preferredVenueId: leadData.preferredVenueId || null,
        ...(await areaForNewLead(leadData)),
        slot: leadData.slot || null,
        vegNonVeg: leadData.vegNonVeg || null,
        perPlateBudget: leadData.perPlateBudget || null,
        description: leadData.description || null,
        images: await sanitizeLeadImages(data.images, { userId: session.user.id as string }),
        score,
        firstContactDue: leadSlaDeadline(),
        // Typed in by a person, so the caller is already known to be a customer.
        ...(isPhoneLead(leadData.source)
          ? { callerType: "CUSTOMER", callerTypeAt: new Date(), callerTypeById: session.user.id as string }
          : {}),
        // Default next follow-up so the lead lands in the Follow-ups queue (S-11).
        followUpDate: nextBusinessDay(),
        ...(leadData.assignedToId ? { assignedToId: leadData.assignedToId, assignedAt: new Date() } : {}),
        createdById: session.user.id as string,
      },
      include: {
        contact: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    await tryRecordLeadChange(prisma, {
      leadId: lead.id,
      before: { assignedToId: null },
      after: { assignedToId: leadData.assignedToId },
      via: "lead_create",
      actorId: session.user.id,
      actorName: session.user.name,
    });

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "Lead",
      entityId: lead.id,
    });

    // Auto-assign by rules ONLY when the sales rep didn't pick an assignee.
    try {
      const assignedUserId = leadData.assignedToId
        ? null
        : await evaluateAssignmentRules({
            source: lead.source,
            eventType: lead.eventType ?? undefined,
            status: lead.status,
            score: lead.score,
            area: lead.area ?? "",
          });

      if (assignedUserId) {
        await prisma.lead.update({
          where: { id: lead.id },
          data: { assignedToId: assignedUserId, assignedAt: new Date() },
        });
        await tryRecordLeadChange(prisma, {
          leadId: lead.id,
          before: { assignedToId: null },
          after: { assignedToId: assignedUserId },
          via: "assignment_rule",
        });

        // Tell the new owner: app, email and WhatsApp.
        scheduleLeadsAssignedNotify({ leadIds: [lead.id], assigneeId: assignedUserId, assignedById: null, isNew: true });
      } else if (leadData.assignedToId) {
        // An owner picked while creating the lead (sends nothing if it is yourself).
        scheduleLeadsAssignedNotify({
          leadIds: [lead.id],
          assigneeId: leadData.assignedToId,
          assignedById: session.user.id as string,
          isNew: true,
        });
      }
    } catch (e) {
      // Don't fail lead creation if assignment rules fail
      console.error("[AUTO_ASSIGN_ERROR]", e);
    }

    // Intake: LEAD_CREATED workflows (instant email ack + "call now" task)
    // AND auto-enrolment into matching nurture cadences. `after()` runs it
    // once the response is sent while keeping the function alive to finish.
    after(async () => {
      try {
        await runLeadIntake({
          lead: {
            id: lead.id,
            contactId: lead.contactId,
            source: lead.source,
            eventType: lead.eventType,
            status: lead.status,
            guestCount: lead.guestCount,
            score: lead.score,
            estimatedValue: leadData.estimatedValue ?? null,
            area: lead.area,
          },
          triggeredByUserId: session.user.id as string,
        });
      } catch (e) {
        console.error("[LEAD_INTAKE_ERROR]", e);
      }
    });

    // Queue the new lead for CallVibe when auto-push is on. Never throws.
    scheduleAutoPushToCallVibe(lead.contactId);

    // Mirror manually-created leads into Weflux (creates the contact there so
    // Weflux can message/automate it). Non-blocking; needs the phone (the join
    // key), which the lead's include doesn't carry, so fetch it here.
    after(async () => {
      try {
        const c = await prisma.contact.findUnique({
          where: { id: lead.contactId },
          select: { phone: true, email: true, city: true },
        });
        if (c?.phone) {
          await syncLeadToWhatsAppProvider("lead.created", {
            id: lead.id,
            name: `${lead.contact.firstName} ${lead.contact.lastName}`.trim(),
            phone: c.phone,
            email: c.email,
            city: c.city,
            source: lead.source,
            stage: lead.status,
            value: leadData.estimatedValue ?? undefined,
            currency: "INR",
          });
        }
      } catch (e) {
        console.error("[Weflux CRM push]", e);
      }
    });

    revalidatePath("/leads");
    revalidatePath("/contacts");
    return { success: true as const, data: serialize(lead) };
  } catch (error) {
    console.error("[CREATE_LEAD_ERROR]", error);
    return { success: false as const, error: "Failed to create lead" };
  }
}

// ============================================================
// Update Lead
// ============================================================

export async function updateLead(
  id: string,
  data: Partial<LeadInput> & { assignedToId?: string | null; followUpDate?: Date | null; lostReason?: string | null; images?: string[] },
  via: LeadCallerVia = "lead_page",
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.lead.findFirst({
      // (Audit fix) exclude trashed leads — same reasoning as updateLeadStatus.
      where: { id, deletedAt: null },
      include: { deal: { select: { id: true } } },
    });
    if (!existing) {
      return { success: false as const, error: "Lead not found" };
    }
    if (!(await canChangeLeadAsync(await leadViewer(session.user), existing))) {
      return { success: false as const, error: NOT_YOUR_LEAD };
    }

    // CRM venue scope: full lead access, so a CRM may set the lead's venue to
    // any venue, but only re-point the lead at a contact they can see. No-op
    // for every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (data.contactId !== undefined && data.contactId !== existing.contactId) {
        if (!(await contactInScope(scope, data.contactId))) {
          return { success: false as const, error: "Contact not found" };
        }
      }
    }

    // Server-side guards (updateLead doesn't run the full leadSchema). Reject
    // negative numbers (S-8) and an event date before the lead's createdAt (S-6).
    if (data.guestCount != null && (!Number.isInteger(data.guestCount) || data.guestCount < 1)) {
      return { success: false as const, error: "Guest count must be a whole number of at least 1." };
    }
    if (data.estimatedValue != null && Number(data.estimatedValue) < 0) {
      return { success: false as const, error: "Estimated value cannot be negative." };
    }
    // Only a date the user CHANGED is checked: the edit form sends every field
    // on every save, and an imported lead can carry a historical event date
    // older than its createdAt — saving it back unchanged must not be refused.
    const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const eventDateChanged =
      !!data.eventDate &&
      (!existing.eventDate || istDay(new Date(data.eventDate)) !== istDay(new Date(existing.eventDate)));
    if (data.eventDate && eventDateChanged) {
      const ev = new Date(data.eventDate);
      const created = new Date(existing.createdAt);
      const createdDay = new Date(created); createdDay.setHours(0, 0, 0, 0);
      if (!Number.isNaN(ev.getTime()) && ev.getTime() < createdDay.getTime()) {
        return { success: false as const, error: "Event date cannot be before the lead was created." };
      }
    }

    // Build update data
    const updateData: Record<string, unknown> = {};

    if (data.title !== undefined) updateData.title = data.title;
    if (data.contactId !== undefined) updateData.contactId = data.contactId;
    if (data.source !== undefined) updateData.source = data.source;
    if (data.eventType !== undefined) {
      updateData.eventType = data.eventType || null;
      // A new event type re-sorts the lead into that team's CRM — unless a
      // person moved it by hand, which always wins.
      if (!existing.salesTeamManual) {
        const team = teamForEventType(data.eventType);
        if (team) updateData.salesTeam = team;
      }
    }
    if (data.eventDate !== undefined)
      updateData.eventDate = data.eventDate || null;
    if (data.guestCount !== undefined)
      updateData.guestCount = data.guestCount || null;
    if (data.estimatedValue !== undefined)
      updateData.estimatedValue = data.estimatedValue || null;
    if (data.preferredVenueId !== undefined)
      updateData.preferredVenueId = data.preferredVenueId || null;
    if (data.area !== undefined && (data.area || null) !== (existing.area ?? null)) {
      // A person changing (or clearing) the area always wins over detection.
      // Only an actual change counts: the edit form re-sends every field.
      if (data.area && !(await isKnownLeadArea(data.area))) return { success: false, error: "Unknown area" };
      updateData.area = data.area || null;
      updateData.areaSource = "manual";
    }
    if (data.slot !== undefined) updateData.slot = data.slot || null;
    if (data.vegNonVeg !== undefined)
      updateData.vegNonVeg = data.vegNonVeg || null;
    if (data.perPlateBudget !== undefined)
      updateData.perPlateBudget = data.perPlateBudget || null;
    if (data.description !== undefined)
      updateData.description = data.description || null;
    if (data.images !== undefined)
      updateData.images = await sanitizeLeadImages(data.images, { leadId: id, userId: session.user.id as string });
    if (data.assignedToId !== undefined) {
      const ownerErr = ownerChangeError({
        canAssign: hasPermission(session.user.role, "leads:assign"),
        actorId: session.user.id as string,
        currentOwnerId: existing.assignedToId,
        nextOwnerId: data.assignedToId || null,
      });
      if (ownerErr) return { success: false as const, error: ownerErr };
      if (data.assignedToId) {
        const bad = await assigneeInvalid(data.assignedToId);
        if (bad) return { success: false as const, error: bad };
      }
      // Claiming an unowned lead (no leads:assign) must be first-come: take it
      // only if it is STILL unowned, so a colleague's claim a moment earlier
      // isn't silently overwritten.
      const isClaim =
        !hasPermission(session.user.role, "leads:assign") &&
        !existing.assignedToId &&
        !!data.assignedToId &&
        data.assignedToId !== existing.assignedToId;
      if (isClaim) {
        const claimed = await prisma.lead.updateMany({
          where: { id, assignedToId: null, deletedAt: null },
          data: { assignedToId: data.assignedToId, assignedAt: new Date() },
        });
        if (claimed.count === 0) {
          return { success: false as const, error: "Someone else just took this lead. Refresh to see who owns it." };
        }
        // Recorded with the claim itself: the save below then sees no change.
        await tryRecordLeadChange(prisma, {
          leadId: id,
          before: { assignedToId: null },
          after: { assignedToId: data.assignedToId },
          via: callerVia(via),
          actorId: session.user.id,
          actorName: session.user.name,
        });
      }
      updateData.assignedToId = data.assignedToId || null;
    }
    if (data.followUpDate !== undefined) {
      // An open lead always has a next follow-up: it can be moved, not removed.
      if (!data.followUpDate && existing.followUpDate && existing.status !== "WON" && existing.status !== "LOST") {
        return { success: false as const, error: "An open lead needs a next follow-up. Pick a new date instead." };
      }
      updateData.followUpDate = data.followUpDate || null;
    }
    if (data.lostReason !== undefined)
      updateData.lostReason = data.lostReason || null;

    // Recalculate lead score with merged data
    const mergedForScoring = {
      estimatedValue:
        data.estimatedValue !== undefined
          ? data.estimatedValue
          : existing.estimatedValue
            ? Number(existing.estimatedValue)
            : null,
      eventDate:
        data.eventDate !== undefined ? data.eventDate : existing.eventDate,
      followUpDate:
        data.followUpDate !== undefined
          ? data.followUpDate
          : existing.followUpDate,
      source: data.source ?? existing.source,
      guestCount: data.guestCount ?? existing.guestCount,
      status: existing.status,
      createdAt: existing.createdAt,
    };

    updateData.score = calculateLeadScore(mergedForScoring);

    // Keep the linked pipeline Deal's money in sync: when estimatedValue actually
    // changes on a lead that already has a Deal, update deal.value in the SAME
    // transaction so the lead and its pipeline deal can never report different
    // amounts. Decimal compare via Number to avoid Prisma.Decimal identity quirks.
    const newEstimated =
      data.estimatedValue !== undefined ? data.estimatedValue || null : undefined;
    const estimatedChanged =
      newEstimated !== undefined &&
      Number(newEstimated ?? 0) !==
        Number(existing.estimatedValue ? Number(existing.estimatedValue) : 0);
    const shouldSyncDeal = !!existing.deal && estimatedChanged;

    const lead = await prisma.$transaction(async (tx) => {
      // The owner right now, not the one read before the checks above.
      const ownerWritten = data.assignedToId !== undefined;
      const previousOwnerId = ownerWritten
        ? ((await tx.lead.findUnique({ where: { id }, select: { assignedToId: true } }))?.assignedToId ?? null)
        : null;
      const updated = await tx.lead.update({
        where: { id },
        data: {
          ...updateData,
          ...(ownerWritten ? assignedAtPatch(previousOwnerId, data.assignedToId) : {}),
        },
        include: {
          contact: {
            select: { id: true, firstName: true, lastName: true },
          },
          assignedTo: {
            select: { id: true, name: true, email: true },
          },
        },
      });
      if (shouldSyncDeal) {
        await tx.deal.update({
          where: { id: existing.deal!.id },
          data: { value: Number(newEstimated ?? 0) },
        });
      }
      if (ownerWritten) {
        await recordLeadChange(tx, {
          leadId: id,
          before: { assignedToId: previousOwnerId },
          after: { assignedToId: data.assignedToId || null },
          via: callerVia(via),
          actorId: session.user.id,
          actorName: session.user.name,
        });
      }
      return updated;
    });

    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "Lead",
      entityId: lead.id,
    });

    // Tell the new owner when the lead actually changed hands (re-saving a
    // lead with the same owner used to re-notify them): app, email, WhatsApp.
    if (data.assignedToId && lead.assignedTo && data.assignedToId !== existing.assignedToId) {
      scheduleLeadsAssignedNotify({
        leadIds: [lead.id],
        assigneeId: data.assignedToId,
        assignedById: session.user.id as string,
      });
    }

    revalidatePath("/leads");
    revalidatePath(`/leads/${id}`);
    if (shouldSyncDeal) revalidatePath("/pipeline");
    return { success: true as const, data: serialize(lead) };
  } catch (error) {
    console.error("[UPDATE_LEAD_ERROR]", error);
    return { success: false as const, error: "Failed to update lead" };
  }
}

// ============================================================
// Delete Lead
// ============================================================

export async function deleteLead(id: string, why?: { reason: string; note?: string }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const lead = await prisma.lead.findUnique({
      where: { id },
      include: { deal: { select: { id: true } } },
    });

    if (!lead) {
      return { success: false as const, error: "Lead not found" };
    }
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) {
      return { success: false as const, error: NOT_YOUR_LEAD };
    }

    if (lead.deal) {
      return {
        success: false as const,
        error:
          "Cannot delete a lead that has been converted to a deal. Delete the deal first.",
      };
    }
    if ((await missedCallersToKeep([id])).has(id)) {
      return { success: false as const, error: MISSED_CALLER_KEPT };
    }

    // Soft-delete: set deletedAt instead of removing the row.
    // A cron job (or admin action) purges leads older than 30 days.
    if (await salesAccountabilityOn()) {
      const r = checkReason(DELETE_REASONS, why, DELETE_REASON_NEEDED);
      if (!r.ok) return { success: false as const, error: r.error };
      await trashLeads([id], r, { id: session.user.id as string, name: session.user.name });
    } else {
      await prisma.lead.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    }

    await logActivity({
      userId: session.user.id as string,
      action: "deleted",
      entityType: "Lead",
      entityId: id,
    });

    revalidatePath("/leads");
    revalidatePath("/contacts");
    revalidatePath("/settings/trash");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[DELETE_LEAD_ERROR]", error);
    return { success: false as const, error: "Failed to delete lead" };
  }
}

// ============================================================
// Test-lead cleanup — remove the "[TEST] …" leads created by integration
// checks (Google Ads "Send test data", webhook verification) so they don't
// skew conversion reporting. Matches ONLY the "[TEST]" tag we control, never a
// real-looking name, so it can't delete a genuine lead. Soft-delete (trash),
// so it's recoverable for 30 days.
// ============================================================

/** How many undeleted "[TEST]" leads exist (drives the cleanup button). */
/**
 * Count of ownerless leads — powers the "Unassigned" routing-inbox badge. Only
 * meaningful for managers (who can open that view); reps get 0 since they can't
 * switch to it anyway.
 */
export async function getUnassignedLeadsCount(): Promise<{ success: true; count: number } | { success: false; error: string }> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:read")) {
    return { success: false as const, error: "Insufficient permissions" };
  }
  if (!managesLeads(session.user.role)) return { success: true as const, count: 0 };
  const count = await prisma.lead.count({
    where: { deletedAt: null, assignedToId: null },
  });
  return { success: true as const, count };
}

export async function getTestLeadsCount(): Promise<{ success: true; count: number } | { success: false; error: string }> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:read")) {
    return { success: false as const, error: "Insufficient permissions" };
  }
  // CRM venue scope: count only the leads they can see ({} for other roles).
  const scope = await venueScopeFor(session.user);
  const count = await prisma.lead.count({
    where: scope.scoped
      ? { AND: [{ deletedAt: null, title: { contains: "[TEST]" } }, leadScopeWhere(scope)] }
      : { deletedAt: null, title: { contains: "[TEST]" } },
  });
  return { success: true as const, count };
}

export async function deleteTestLeads(): Promise<{ success: true; deleted: number } | { success: false; error: string }> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:delete")) {
    return { success: false as const, error: "Insufficient permissions" };
  }

  // Never touch a test lead that was already converted to a deal.
  const at = new Date();
  const recorded = await salesAccountabilityOn();
  const res = await prisma.$transaction(async (tx) => {
    const r = await tx.lead.updateMany({
      where: { deletedAt: null, title: { contains: "[TEST]" }, deal: { is: null } },
      data: { deletedAt: at },
    });
    if (recorded) await recordDeletion(tx, at, { reason: "TEST", note: null }, { id: session.user.id as string, name: session.user.name });
    return r;
  });

  await logActivity({
    userId: session.user.id as string,
    action: "deleted_test_leads",
    entityType: "Lead",
    entityId: "bulk",
  });
  revalidatePath("/leads");
  revalidatePath("/settings/trash");
  return { success: true as const, deleted: res.count };
}

// ============================================================
// Restore Lead (from trash)
// ============================================================

export async function restoreLead(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    await prisma.lead.update({
      where: { id },
      data: { deletedAt: null },
    });
    await prisma.leadDeletion.updateMany({
      where: { leadId: id, decision: null },
      data: { decision: "RESTORED", decidedById: session.user.id, decidedByName: session.user.name ?? null, decidedAt: new Date() },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "restored",
      entityType: "Lead",
      entityId: id,
    });

    revalidatePath("/leads");
    revalidatePath("/settings/trash");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[RESTORE_LEAD_ERROR]", error);
    return { success: false as const, error: "Failed to restore lead" };
  }
}

// ============================================================
// Permanently delete (admin only — bypasses 30-day retention)
// ============================================================

export async function purgeLead(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    const role = (session.user as { role?: string }).role ?? "";
    if (role !== "SUPER_ADMIN" && role !== "ADMIN") {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // FK safety: a lead with a converted deal cannot be hard-deleted
    // without orphaning the deal. Refuse rather than throw a DB error.
    const existing = await prisma.lead.findUnique({
      where: { id },
      include: {
        deal: { select: { id: true } },
        quotes: { select: { id: true } },
        salesQuotations: { select: { id: true } },
      },
    });
    if (!existing) {
      return { success: false as const, error: "Lead not found" };
    }
    if (existing.deal || existing.quotes.length > 0 || existing.salesQuotations.length > 0) {
      return {
        success: false as const,
        error:
          "Cannot permanently delete a lead with a linked deal or quotation. Delete those first.",
      };
    }

    if ((await salesAccountabilityOn()) && (await heldForReview([existing], new Date())).size > 0) {
      return {
        success: false as const,
        error: "This deleted lead is kept until 30 days after the Head of Sales has reviewed it.",
      };
    }

    // (Audit fix) Every captured web/ad lead carries LeadAttribution (and often
    // LeadFirstResponse) rows whose required relations RESTRICT deletion — so
    // the purge always threw for exactly the spam leads it exists to remove.
    // Delete the bookkeeping children first, atomically with the lead.
    await prisma.$transaction([
      prisma.leadAttribution.deleteMany({ where: { leadId: id } }),
      prisma.leadFirstResponse.deleteMany({ where: { leadId: id } }),
      prisma.lead.delete({ where: { id } }),
    ]);

    await logActivity({
      userId: session.user.id as string,
      action: "purged",
      entityType: "Lead",
      entityId: id,
    });

    revalidatePath("/settings/trash");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[PURGE_LEAD_ERROR]", error);
    return { success: false as const, error: "Failed to purge lead" };
  }
}

// ============================================================
// Update Lead Status
// ============================================================

// SCRM-001: keep the Pipeline in sync with a lead's status.
// A lead enters the pipeline (auto-creates a Deal at the entry stage) the first time it
// reaches a pipeline-worthy status, and Won/Lost move that deal to the won/lost stage.
async function syncPipelineDealForLead(
  tx: Prisma.TransactionClient,
  leadId: string,
  status: LeadStatus,
  lead: { title: string; estimatedValue: unknown; assignedToId: string | null }
) {
  const entryStage = async () =>
    (await tx.pipelineStage.findFirst({ where: { isDefault: true }, select: { id: true } })) ??
    (await tx.pipelineStage.findFirst({ orderBy: { order: "asc" }, select: { id: true } }));

  const OPEN_STATUSES: LeadStatus[] = ["QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"];
  if (OPEN_STATUSES.includes(status) || status === "WON") {
    const existingDeal = await tx.deal.findUnique({
      where: { leadId },
      select: { id: true, stage: { select: { isWonStage: true, isLostStage: true } } },
    });
    if (!existingDeal) {
      const entry = await entryStage();
      if (entry) {
        const last = await tx.deal.findFirst({ where: { stageId: entry.id }, orderBy: { orderInStage: "desc" }, select: { orderInStage: true } });
        await tx.deal.create({
          data: {
            title: lead.title,
            leadId,
            stageId: entry.id,
            value: (lead.estimatedValue as number | null) ?? 0,
            assignedToId: lead.assignedToId,
            orderInStage: (last?.orderInStage ?? -1) + 1,
          },
        });
      }
    } else if (status !== "WON" && (existingDeal.stage?.isWonStage || existingDeal.stage?.isLostStage)) {
      // Re-opening a previously closed deal: move it back to the entry stage and clear
      // the terminal dates so pipeline metrics stop counting it as won/lost (audit fix).
      const entry = await entryStage();
      if (entry) {
        await tx.deal.update({ where: { id: existingDeal.id }, data: { stageId: entry.id, wonDate: null, lostDate: null, lostReason: null } });
      }
    }
  }
  if (status === "WON" || status === "LOST") {
    const stage = await tx.pipelineStage.findFirst({
      where: status === "WON" ? { isWonStage: true } : { isLostStage: true },
      select: { id: true },
    });
    const deal = await tx.deal.findUnique({ where: { leadId }, select: { id: true } });
    if (stage && deal) {
      await tx.deal.update({
        where: { id: deal.id },
        data: status === "WON" ? { stageId: stage.id, wonDate: new Date(), lostDate: null, lostReason: null } : { stageId: stage.id, lostDate: new Date(), wonDate: null },
      });
    }
  }
}

// FEAT-S-005 — the rep's active Sales leads bucketed by follow-up date into
// Overdue / Today / Upcoming. Admins see the whole team; reps see their own.
export async function getSalesFollowupQueue(): Promise<
  { success: true; data: { overdue: unknown[]; today: unknown[]; upcoming: unknown[] } } | { success: false; error: string }
> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:read")) return { success: false, error: "Insufficient permissions" };
  const role = session.user.role;
  const isManager = role === "ADMIN" || role === "SUPER_ADMIN" || role === "SALES_HEAD";
  const where: Prisma.LeadWhereInput = {
    deletedAt: null, // (audit fix) trashed leads must not haunt the follow-up queue
    status: { notIn: ["WON", "LOST"] },
    followUpDate: { not: null },
  };
  // CRM venue scope: their own leads plus the leads at their venues.
  const scope = await venueScopeFor(session.user);
  if (scope.scoped) where.AND = [leadScopeWhere(scope)];
  else if (!isManager) where.assignedToId = session.user.id as string;

  const select = {
    id: true, title: true, status: true, estimatedValue: true, followUpDate: true,
    contact: { select: { firstName: true, lastName: true } },
    assignedTo: { select: { name: true } },
  } satisfies Prisma.LeadSelect;

  // "Today" is India's day (the server runs on UTC). Two reads, so ~900 old
  // overdue follow-ups can never crowd today's out of a single capped list
  // (the missed-follow-up alerts link here and must find their leads).
  const now = new Date();
  const { end: endToday } = istDayWindow(now);
  const [past, later] = await Promise.all([
    prisma.lead.findMany({
      where: { AND: [where, { followUpDate: { lt: endToday } }] },
      select,
      orderBy: { followUpDate: "desc" },
      take: 300,
    }),
    prisma.lead.findMany({
      where: { AND: [where, { followUpDate: { gte: endToday } }] },
      select,
      orderBy: { followUpDate: "asc" },
      take: 100,
    }),
  ]);

  // Overdue = its due time has passed (a follow-up with no time chosen is due
  // by 6 PM), most recently missed first. Today = due later today, earliest first.
  const overdue: typeof past = [], today: typeof past = [];
  for (const l of past) {
    if (effectiveDue(l.followUpDate!).getTime() < now.getTime()) overdue.push(l);
    else today.push(l);
  }
  today.sort((x, y) => effectiveDue(x.followUpDate!).getTime() - effectiveDue(y.followUpDate!).getTime());
  const upcoming = later;
  return { success: true, data: serialize({ overdue, today, upcoming }) as { overdue: unknown[]; today: unknown[]; upcoming: unknown[] } };
}

/** What a person was asked for along with a status change. */
export interface LeadStatusDetails {
  /** A value from LOST_REASONS. Required when the lead becomes Lost. */
  lostReason?: string;
  lostNote?: string;
  /** ISO time of the next follow-up, for an open status. */
  nextAt?: string;
}

/** Asked by the Won dialog when it opens: must it also ask why there is no payment? */
export async function wonAsksForReason(leadId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user || !hasPermission(session.user.role, "leads:update")) return false;
  return wonNeedsReason(String(leadId));
}

/** Say why a lead that is already Won has no payment yet. */
export async function setWonUnpaidReason(leadId: string, answer: UnpaidAnswer) {
  try {
    const session = await auth();
    if (!session?.user?.id || !hasPermission(session.user.role, "leads:update")) return { success: false as const, error: "Unauthorized" };
    if (!(await salesAccountabilityOn())) return { success: false as const, error: "This is switched off." };
    const lead = await prisma.lead.findFirst({ where: { id: String(leadId), deletedAt: null, status: "WON" } });
    if (!lead) return { success: false as const, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) return { success: false as const, error: NOT_YOUR_LEAD };
    const wrong = await saveUnpaidReason(lead.id, answer, { id: session.user.id, name: session.user.name });
    if (wrong) return { success: false as const, error: wrong };
    await logActivity({ userId: session.user.id, action: "won_unpaid_reason_set", entityType: "Lead", entityId: lead.id, changes: { reason: answer.reason } });
    revalidatePath(`/leads/${lead.id}`);
    revalidatePath("/sales/accountability");
    return { success: true as const };
  } catch (error) {
    console.error("[SET_WON_UNPAID_REASON_ERROR]", error);
    return { success: false as const, error: "This could not be saved. Please try again." };
  }
}

/** Correct the day a Won lead closed ("YYYY-MM-DD"), or null to work it out from the payment again. */
export async function setLeadClosedOn(leadId: string, day: string | null) {
  try {
    const session = await auth();
    if (!session?.user?.id || !hasPermission(session.user.role, "leads:update")) return { success: false as const, error: "Unauthorized" };
    const lead = await prisma.lead.findFirst({ where: { id: String(leadId), deletedAt: null, status: "WON" } });
    if (!lead) return { success: false as const, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) return { success: false as const, error: NOT_YOUR_LEAD };
    const next = await closedOnToSave(lead, day, session.user.role);
    if (!next.ok) return { success: false as const, error: next.error };
    await prisma.lead.update({ where: { id: lead.id }, data: { closedOn: next.closedOn } });
    await logActivity({
      userId: session.user.id,
      action: "closing_day_changed",
      entityType: "Lead",
      entityId: lead.id,
      changes: { closedOn: { from: lead.closedOn ? istDayKey(lead.closedOn) : null, to: next.closedOn ? istDayKey(next.closedOn) : null } },
    });
    revalidatePath("/leads");
    revalidatePath(`/leads/${lead.id}`);
    return { success: true as const };
  } catch (error) {
    console.error("[SET_LEAD_CLOSED_ON_ERROR]", error);
    return { success: false as const, error: "This could not be saved. Please try again." };
  }
}

export async function updateLeadStatus(
  id: string,
  status: LeadStatus,
  booking?: WonBookingInput,
  via: LeadCallerVia = "lead_page",
  details?: LeadStatusDetails,
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // (Audit fix) findFirst + deletedAt filter: a stale tab must not be able to
    // change status on a trashed lead (which could even mint a pipeline deal
    // for an invisible lead).
    const existing = await prisma.lead.findFirst({ where: { id, deletedAt: null } });
    if (!existing) {
      return { success: false as const, error: "Lead not found" };
    }
    if (!(await canChangeLeadAsync(await leadViewer(session.user), existing))) {
      return { success: false as const, error: NOT_YOUR_LEAD };
    }

    // The booking that comes with a Won, checked before anything else so a bad
    // number never reaches the rules or the database.
    const won = status === "WON" && booking ? booking : null;
    if (won) {
      const bad = wonBookingError(won);
      if (bad) return { success: false as const, error: bad };
    }

    const closing = won?.closedOn ? await closedOnToSave(existing, won.closedOn, session.user.role) : null;
    if (closing && !closing.ok) return { success: false as const, error: closing.error };

    // A lead can't be marked Won without an owner (SCRM-004) — accountability for the close.
    if (status === "WON" && !existing.assignedToId) {
      return { success: false as const, error: "Assign an owner to this lead before marking it Won." };
    }

    // Reopened or won: the reason it was lost is kept in the history, not on the lead.
    const reopened = status !== "LOST" ? reopenedLeadData(existing) : {};

    // A booking is proof the lead was real, so a lead marked junk/duplicate can't
    // be Won without first re-reviewing its quality (marketing spec).
    const quality = reopened.leadQuality ?? existing.leadQuality;
    if (status === "WON" && quality && quality !== "QUALIFIED" && quality !== "UNREVIEWED") {
      return {
        success: false as const,
        error: "This lead is marked junk/duplicate. Change its Lead quality before marking it Won.",
      };
    }

    // Qualified and Won are hard statuses now: Qualified needs the three facts
    // that make the signal worth sending to Google, Won needs the booking value
    // it is worth. Same rule object every other write path uses.
    const ruled = validateLeadStatusChange(status, {
      eventDate: existing.eventDate,
      guestCount: won?.guestCount ?? existing.guestCount,
      eventType: existing.eventType,
      bookingValue: won?.bookingValue ?? existing.bookingValue,
    });
    if (!ruled.ok) {
      return { success: false as const, error: ruled.error };
    }

    // Closing a lead says why, from the fixed list.
    const lost = status === "LOST" && existing.status !== "LOST" ? lostReasonOf(details?.lostReason) : null;
    if (status === "LOST" && existing.status !== "LOST" && !lost) {
      return { success: false as const, error: LOST_REASON_NEEDED };
    }

    // A quoted lead has a value; a Won lead has a payment or a reason (switch on only).
    const problem = (await salesStatusProblems([id], status, won?.unpaid)).get(id);
    if (problem) return { success: false as const, error: problem, needsUnpaidReason: problem === UNPAID_NEEDED };
    const askedWhy = status === "WON" && !!won?.unpaid && (await wonNeedsReason(id));

    const isOpen = status !== "WON" && status !== "LOST";
    const nextAt = isOpen && details?.nextAt ? new Date(details.nextAt) : null;
    if (nextAt) {
      const wrong = nextStepError(nextAt, new Date());
      if (wrong) return { success: false as const, error: wrong };
    }

    // Recalculate score with new status
    const score = calculateLeadScore({
      estimatedValue: existing.estimatedValue
        ? Number(existing.estimatedValue)
        : null,
      eventDate: existing.eventDate,
      followUpDate: nextAt ?? existing.followUpDate,
      source: existing.source,
      guestCount: won?.guestCount ?? existing.guestCount,
      status,
      createdAt: existing.createdAt,
    });

    // Keep active leads visible in the Follow-ups queue: if a lead moves to an
    // open/working status and still has no follow-up scheduled, default one to
    // the next business day so it never silently drops out (S-11).
    // Conversion timestamps, written once and never moved — Google reads a new
    // time as a new conversion, so a re-Won lead must not be counted twice.
    const stamps = stampsForStatus(status, {
      qualifiedAt: existing.qualifiedAt,
      wonAt: existing.wonAt,
    });
    // The booking's own fields come after, so a Won lead ends up Qualified.
    const statusData: Prisma.LeadUncheckedUpdateInput = { status, score, ...stamps, ...reopened };
    if (won) {
      Object.assign(statusData, await wonBookingLeadData(prisma, id, existing.bookedAt, won));
    }
    if (status === "WON") {
      // A day left from an earlier win must not date this one.
      const closedOn = closing?.closedOn ?? (await closedOnForWin(existing));
      if (closedOn !== undefined) statusData.closedOn = closedOn;
    }
    Object.assign(statusData, nextAt ? { followUpDate: nextAt } : followUpStamp(status, existing.followUpDate, new Date()));
    if (lost) Object.assign(statusData, lostLeadData(lost, existing.leadQuality));

    // SCRM-001: a lead enters the Pipeline once it's Qualified (auto-create a deal), and
    // its Won/Lost / re-open state keeps the deal's stage in sync. Status change + deal
    // sync commit together so the lead and its pipeline deal can never diverge (audit fix).
    const lead = await prisma.$transaction(async (tx) => {
      // Re-assert the "Won needs an owner" guard against the row inside the
      // transaction. The earlier check (line ~828) ran on a read taken outside
      // the transaction, so a concurrent un-assign could otherwise let a lead be
      // marked Won with no owner (SCRM-004). This catches that race atomically.
      const current = await tx.lead.findUnique({
        where: { id },
        select: { assignedToId: true, status: true },
      });
      if (status === "WON") {
        if (!current) {
          throw new Error("LEAD_NOT_FOUND");
        }
        if (!current.assignedToId) {
          throw new Error("WON_NEEDS_OWNER");
        }
      }
      const updated = await tx.lead.update({ where: { id }, data: statusData });
      await recordLeadChange(tx, {
        leadId: id,
        before: { status: current?.status ?? existing.status },
        after: { status },
        via: callerVia(via),
        actorId: session.user.id,
        actorName: session.user.name,
        note: lost ? lostHistoryNote(lost, details?.lostNote) : null,
      });
      await syncPipelineDealForLead(tx, id, status, existing);
      // The reason the pipeline card shows is the same one.
      if (lost) await tx.deal.updateMany({ where: { leadId: id }, data: { lostReason: lost.label } });
      return updated;
    });

    await logActivity({
      userId: session.user.id as string,
      action: "status_changed",
      entityType: "Lead",
      entityId: lead.id,
    });
    if (askedWhy) await saveUnpaidReason(id, won?.unpaid, { id: session.user.id as string, name: session.user.name });
    if (won) {
      await logActivity({
        userId: session.user.id as string,
        action: "lead_booking_set",
        entityType: "Lead",
        entityId: lead.id,
        changes: { bookingValue: won.bookingValue, guestCount: won.guestCount ?? null, ...(won.closedOn ? { closedOn: won.closedOn } : {}) },
      });
    }

    revalidatePath("/leads");
    revalidatePath(`/leads/${id}`);
    revalidatePath("/pipeline");
    return { success: true as const, data: serialize(lead) };
  } catch (error) {
    if (error instanceof Error && error.message === "WON_NEEDS_OWNER") {
      return { success: false as const, error: "Assign an owner to this lead before marking it Won." };
    }
    if (error instanceof Error && error.message === "LEAD_NOT_FOUND") {
      return { success: false as const, error: "Lead not found" };
    }
    console.error("[UPDATE_LEAD_STATUS_ERROR]", error);
    return { success: false as const, error: "Failed to update lead status" };
  }
}

// ============================================================
// Convert Lead → Deal (explicit user action from the lead detail).
// Reuses syncPipelineDealForLead so the created Deal is identical to the one the
// Qualified-status bridge produces (same entry stage, value, owner, ordering).
// If the lead is still NEW/CONTACTED we promote it to QUALIFIED as part of the
// same transaction — a Deal only exists for qualified-or-later leads (SCRM-001).
// Idempotent: if a Deal already exists we return it rather than erroring.
// ============================================================
export async function convertLeadToDeal(leadId: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Same guard family as other lead mutations, plus pipeline write (creates a Deal).
    if (
      !hasPermission(session.user.role, "leads:update") ||
      !hasPermission(session.user.role, "pipeline:update")
    ) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      include: { deal: { select: { id: true } } },
    });
    if (!existing) {
      return { success: false as const, error: "Lead not found" };
    }
    if (!(await canChangeLeadAsync(await leadViewer(session.user), existing))) {
      return { success: false as const, error: NOT_YOUR_LEAD };
    }

    // Already converted — surface the existing deal, don't create a second one.
    if (existing.deal) {
      return {
        success: true as const,
        data: { dealId: existing.deal.id, alreadyExisted: true, notQualifiedReason: null },
      };
    }

    if (existing.status === "LOST") {
      return { success: false as const, error: "A lost lead can't be converted to a deal." };
    }

    // Promote a pre-qualified lead (New / Not connected / Contact not connected /
    // Contacted) to QUALIFIED as part of the conversion…
    // …but only if the lead actually meets the qualification rules. Converting
    // to a deal is not evidence of qualification, and Qualified is the signal
    // Google Ads learns from. A lead short of the facts keeps its status; the
    // deal is still created, it simply enters the pipeline unqualified (same
    // rule as createDeal on the pipeline board).
    const PROMOTE_FROM: LeadStatus[] = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED"];
    const qualifyCheck = validateLeadStatusChange("QUALIFIED", {
      eventDate: existing.eventDate,
      guestCount: existing.guestCount,
      eventType: existing.eventType,
      bookingValue: existing.bookingValue,
    });
    const mayQualify = qualifyCheck.ok;
    const targetStatus: LeadStatus =
      PROMOTE_FROM.includes(existing.status as LeadStatus) && mayQualify
        ? "QUALIFIED"
        : (existing.status as LeadStatus);

    const dealId = await prisma.$transaction(async (tx) => {
      if (targetStatus !== existing.status) {
        // The status right now, for the history row: the one above was read
        // before this transaction.
        const current = await tx.lead.findUnique({ where: { id: leadId }, select: { status: true } });
        // Qualified is a working status, so it needs a next follow-up.
        const next = followUpStamp(targetStatus, existing.followUpDate, new Date());
        const score = calculateLeadScore({
          estimatedValue: existing.estimatedValue ? Number(existing.estimatedValue) : null,
          eventDate: existing.eventDate,
          followUpDate: next.followUpDate ?? existing.followUpDate,
          source: existing.source,
          guestCount: existing.guestCount,
          status: targetStatus,
          createdAt: existing.createdAt,
        });
        await tx.lead.update({
          where: { id: leadId },
          data: {
            status: targetStatus,
            score,
            ...next,
            ...stampsForStatus(targetStatus, {
              qualifiedAt: existing.qualifiedAt,
              wonAt: existing.wonAt,
            }),
          },
        });
        await recordLeadChange(tx, {
          leadId,
          before: { status: current?.status ?? existing.status },
          after: { status: targetStatus },
          via: "convert_to_deal",
          actorId: session.user.id,
          actorName: session.user.name,
        });
      }
      await syncPipelineDealForLead(tx, leadId, targetStatus, existing);
      const deal = await tx.deal.findUnique({ where: { leadId }, select: { id: true } });
      if (deal) return deal.id;

      // The status sync only creates a Deal for QUALIFIED-or-later leads. A lead
      // that stayed below Qualified (facts missing) still gets its deal, at the
      // same entry stage the sync would have used.
      const entry =
        (await tx.pipelineStage.findFirst({ where: { isDefault: true }, select: { id: true } })) ??
        (await tx.pipelineStage.findFirst({ orderBy: { order: "asc" }, select: { id: true } }));
      if (!entry) throw new Error("NO_PIPELINE_STAGE");
      const last = await tx.deal.findFirst({
        where: { stageId: entry.id },
        orderBy: { orderInStage: "desc" },
        select: { orderInStage: true },
      });
      const created = await tx.deal.create({
        data: {
          title: existing.title,
          leadId,
          stageId: entry.id,
          value: existing.estimatedValue ?? 0,
          assignedToId: existing.assignedToId,
          orderInStage: (last?.orderInStage ?? -1) + 1,
        },
        select: { id: true },
      });
      return created.id;
    });

    await logActivity({
      userId: session.user.id as string,
      action: "converted_to_deal",
      entityType: "Lead",
      entityId: leadId,
    });

    revalidatePath("/leads");
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/pipeline");
    // Tell the user when the lead entered the pipeline without being qualified,
    // and what to add so it can be.
    const notQualifiedReason =
      PROMOTE_FROM.includes(existing.status as LeadStatus) && !qualifyCheck.ok
        ? qualifyCheck.error
        : null;
    return { success: true as const, data: { dealId, alreadyExisted: false, notQualifiedReason } };
  } catch (error) {
    if (error instanceof Error && error.message === "NO_PIPELINE_STAGE") {
      return {
        success: false as const,
        error: "No pipeline stage is configured. Set up your pipeline stages first.",
      };
    }
    console.error("[CONVERT_LEAD_TO_DEAL_ERROR]", error);
    return { success: false as const, error: "Failed to convert lead to deal" };
  }
}

// ============================================================
// Backfill: ensure every open/won lead has a pipeline Deal (audit S-9).
// The lead→Deal bridge only fires on updateLeadStatus, so leads that were
// seeded or imported directly into an open/won status never produced a Deal —
// which is why the Pipeline board looked empty while Leads had records. This
// idempotent action (managers only) creates the missing Deals using the same
// sync logic; running it twice is a no-op.
// ============================================================
export async function backfillLeadPipeline() {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role, "pipeline:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    // CRM venue scope: a company-wide mutation, never for a venue-scoped user.
    if (isVenueScopedRole(session.user.role)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // Only statuses that syncPipelineDealForLead actually creates a deal for.
    // LOST is excluded: the sync only moves an EXISTING deal to the lost stage and
    // never creates one for a lost-without-deal lead, so scanning LOST here would
    // inflate the "scanned" count with leads that can never produce a deal.
    const PIPELINE_STATUSES: LeadStatus[] = ["QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"];
    const leads = await prisma.lead.findMany({
      where: { status: { in: PIPELINE_STATUSES }, deletedAt: null, deal: { is: null } },
      select: { id: true, title: true, estimatedValue: true, assignedToId: true, status: true },
    });

    let created = 0;
    for (const l of leads) {
      await prisma.$transaction(async (tx) => {
        const before = await tx.deal.findUnique({ where: { leadId: l.id }, select: { id: true } });
        await syncPipelineDealForLead(tx, l.id, l.status, { title: l.title, estimatedValue: l.estimatedValue, assignedToId: l.assignedToId });
        const after = await tx.deal.findUnique({ where: { leadId: l.id }, select: { id: true } });
        if (!before && after) created++;
      });
    }

    revalidatePath("/pipeline");
    revalidatePath("/leads");
    return { success: true as const, data: { scanned: leads.length, created } };
  } catch (error) {
    console.error("[BACKFILL_LEAD_PIPELINE_ERROR]", error);
    return { success: false as const, error: "Failed to backfill pipeline deals" };
  }
}

/**
 * Run the engagement roll-up now, instead of waiting for the nightly cron.
 *
 * Exists because the counters ship at their defaults and stay there until the
 * daily lane next fires — so the whole feature reads "Not logged" on every row
 * for up to 24h, which is indistinguishable from it being broken.
 *
 * A button rather than only a cron is the established pattern here: `vercel env
 * pull` redacts CRON_SECRET, so the cron endpoints cannot be triggered from a
 * dev machine, and there is no way to run a one-off script against production.
 * Same shape as the enquiry-source repair.
 *
 * Idempotent — it recomputes from source, so pressing it twice is harmless.
 */
export async function runLeadEngagementRepair() {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  // Reuses the lead-manager permission rather than inventing a key: anyone who
  // may reassign the whole board may also recompute its counters.
  if (!hasPermission(session.user.role, "leads:assign")) {
    return { success: false as const, error: "Insufficient permissions" };
  }

  try {
    const { reconcileLeadEngagement } = await import("@/lib/crm/engagement");
    const { scanned, updated } = await reconcileLeadEngagement();
    revalidatePath("/leads");
    return { success: true as const, scanned, updated };
  } catch (e) {
    console.error("[LEAD_ENGAGEMENT_REPAIR_ERROR]", e);
    return { success: false as const, error: "Repair failed" };
  }
}


/**
 * Move a lead to a team's CRM (or back to Unsorted). Anyone who can open the
 * lead and update leads may do it; the move is logged and auto-sorting never
 * overrides it afterwards.
 */
export async function setLeadSalesTeam(leadId: string, team: string | null) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    if (team !== null && !isSalesTeam(team)) return { success: false as const, error: "Pick a sales team." };
    const lead = await prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      select: { id: true, assignedToId: true, salesTeam: true },
    });
    if (!lead) return { success: false as const, error: "Lead not found" };
    const viewer = await leadViewer(session.user);
    if (!(await canChangeLeadAsync(viewer, lead))) return { success: false as const, error: NOT_YOUR_LEAD };
    if (lead.salesTeam === team) return { success: true as const, data: { salesTeam: team } };

    await prisma.lead.update({ where: { id: leadId }, data: { salesTeam: team, salesTeamManual: true } });
    await logActivity({
      userId: session.user.id as string,
      action: "lead_sales_team_changed",
      entityType: "lead",
      entityId: leadId,
      changes: { from: lead.salesTeam, to: team },
    });
    revalidatePath("/leads");
    revalidatePath(`/leads/${leadId}`);
    return { success: true as const, data: { salesTeam: team } };
  } catch (error) {
    console.error("setLeadSalesTeam error:", error);
    return { success: false as const, error: "Failed to move the lead" };
  }
}
