import { hasPermission } from "@/lib/permissions";
import { venueLeadsWhere } from "@/lib/crm-venue/where";
import { isEnquirySource } from "@/lib/enquiry-source";
import { OCCASION_NONE } from "@/lib/crm/occasion";
import { resolveBdRange, istDateStr } from "@/lib/acq/analytics-range";
import { isSalesTeam, UNSORTED } from "@/lib/crm/sales-team";
import { areaFilterKeys } from "@/lib/crm/areas";
import { SLA_WATCHED_STATUSES } from "@/lib/crm/sla-statuses";

// ============================================================
// ONE definition of "which leads match these filters".
//
// This used to live inside lead.actions.ts as a private function, which meant
// the CSV export could not reach it — so `exportLeads()` took no filters at all
// and always dumped everything the caller was allowed to see. Someone filtering
// to Google Ads in August and pressing Export got the entire book, silently,
// with no indication the filters had been ignored.
//
// Copying the where-clause into the export would have fixed the symptom and
// guaranteed the next bug: two filter implementations drifting apart, so the
// screen and the file disagree about what "these leads" means. That is the
// failure mode this codebase keeps producing, so the definition moved here
// instead and both callers import it.
//
// A plain module, NOT "use server" — those may only export async functions, and
// this exports types and a synchronous builder.
// ============================================================

// Allowed filter values — an invalid enum string passed straight to Prisma throws
// a generic error, so we validate against these sets and ignore unknown values.
const LEAD_STATUS_VALUES = new Set<string>([
  "NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON", "LOST",
]);
const LEAD_SOURCE_VALUES = new Set<string>([
  "WEBSITE", "REFERRAL", "SOCIAL_MEDIA", "WALK_IN", "PHONE_INQUIRY", "EMAIL",
  "EVENT", "PARTNER", "ADVERTISEMENT", "FACEBOOK_ADS", "GOOGLE_ADS", "INDIAMART",
  "JUSTDIAL", "WEDMEGOOD", "INSTAGRAM", "WHATSAPP", "OTHER",
]);

/** Every "not a real enquiry" ad quality — the Junk filter bucket. */
const JUNK_QUALITY_VALUES = [
  "JUNK_ACCIDENTAL", "JUNK_WRONG_SERVICE", "JUNK_OUT_OF_AREA", "JUNK_PRICE_ONLY", "JUNK_UNREACHABLE", "DUPLICATE",
];

/**
 * Which leads the list shows. Defaults to "mine" (leads assigned to the signed-in
 * user). "all" and "unassigned" are open to everyone who can read leads.
 * "unassigned" is the routing inbox: leads with no owner yet (assignedToId=null).
 */
/** "team" = every lead of the viewer's own sales team (Wedding / Corporate / Social). */
/** "venue" = every lead at a Customer Relationship Manager's own venues (venue-scoped roles only). */
export type LeadScope = "mine" | "team" | "all" | "unassigned" | "venue";

/** Who is looking: their sales team decides the "team" scope and team leads they may open. */
export interface LeadViewer {
  id: string;
  role: string;
  salesTeam?: string | null;
  /**
   * Set ONLY for venue-scoped roles (Customer Relationship Manager): the venues
   * they own. A viewer with this set sees their own leads plus leads at these
   * venues, and nothing else — never "all", never a sales team's leads.
   * Undefined/null = not venue-scoped (every other role, unchanged).
   */
  venueIds?: string[] | null;
}

export interface LeadListFilters {
  search?: string;
  /**
   * Sales-team filter for lead managers: a team key, or "UNSORTED" for leads
   * with no team yet. Ignored for everyone else (their team scope is fixed).
   */
  team?: string;
  status?: string;
  source?: string;
  /** Event-date period — IST yyyy-mm-dd, inclusive on both ends. */
  eventFrom?: string;
  eventTo?: string;
  /** Lead-creation period — IST yyyy-mm-dd, inclusive on both ends. */
  createdFrom?: string;
  createdTo?: string;
  /**
   * Won period — IST yyyy-mm-dd, inclusive. Matches the day the lead really
   * closed (lib/crm/closed-day), whenever it came in and whenever someone got
   * round to marking it Won (owner, 28 Dec 2026). The day depends on payments,
   * so the action resolves the period to `wonLeadIds` (lib/crm/occasion-values).
   */
  wonFrom?: string;
  wonTo?: string;
  wonLeadIds?: string[];
  /**
   * Sold period — IST yyyy-mm-dd, inclusive. A lead is sold in the month its
   * FIRST advance came in, each lead once (the 7 PM report's "closed" and the
   * dashboard's "Sold this month": lib/crm/advances.server closedLeads). The
   * payments live on invoices, so the action resolves the period to
   * `soldLeadIds` (lib/crm/occasion-values) and THIS builder stays pure.
   */
  soldFrom?: string;
  soldTo?: string;
  soldLeadIds?: string[];
  /**
   * Marketing channel, from `Contact.enquirySource` — the axis ad spend is
   * reconciled against. "NONE" = no channel recorded.
   */
  enquirySource?: string;
  /**
   * The two worklist buckets the leads strip counts.
   *   "overdue"   — follow-up date has passed, lead still open
   *   "untouched" — open and never engaged at all (worse: never even started)
   *   "late"      — past the first-response deadline and never answered (the
   *                 dashboard's "past deadline": SLA_WATCHED_STATUSES, no first
   *                 response, firstContactDue passed)
   *   "waiting"   — "late" or "overdue", each lead once (the dashboard's
   *                 Needs attention › Follow-ups)
   * These exist so the strip's numbers and the links behind them resolve to the
   * SAME set. A counter that opens a different list than it counted is the
   * silent-mismatch bug this codebase keeps producing.
   */
  due?: string;
  /**
   * Occasion — a canonical key from lib/crm/occasion.ts, or "NONE" for leads
   * with none recorded. Lead.eventType is free text, so the key alone cannot be
   * matched in SQL: the action resolves it to `occasionValues`, every raw
   * spelling on record behind that key, and THIS builder stays pure.
   */
  occasion?: string;
  occasionValues?: string[];
  /** Hall/Property (preferred venue). "UNASSIGNED" → leads with no venue. */
  venueId?: string;
  /** Area (crm/areas): one area key, "ZALL_<zone>" for a whole zone, or "NONE". */
  area?: string;
  /**
   * Ad quality (Lead.leadQuality, the Google Ads review): "UNREVIEWED",
   * "QUALIFIED", or "JUNK" for every junk reason plus Duplicate. A different
   * field from `status`, whose "Qualified" is the sales stage.
   */
  quality?: string;
  scope?: LeadScope;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Every lead in the company may be SEEN by anyone who works with leads (owner, 19 Dec 2026). */
export function canSeeAllLeads(role: string): boolean {
  return hasPermission(role, "leads:read");
}

/**
 * Lead managers: may change any lead, and get the team numbers, the team picker
 * and the whole-company export. Reuses `leads:assign`, the permission that
 * already tells a manager from a salesperson.
 */
export function managesLeads(role: string): boolean {
  return hasPermission(role, "leads:assign");
}

type LeadOwnership = { assignedToId: string | null; salesTeam?: string | null; preferredVenueId?: string | null };

/** May this viewer open this ONE lead? Refusals answer "not found". */
export function canViewLead(viewer: LeadViewer, lead: LeadOwnership): boolean {
  return canSeeAllLeads(viewer.role) || canChangeLead(viewer, lead);
}

/**
 * May this viewer CHANGE this one lead? Seeing every lead did not widen this:
 * a manager changes any; anyone else the leads assigned to them plus those of
 * their own sales team.
 */
export function canChangeLead(viewer: LeadViewer, lead: LeadOwnership): boolean {
  if (managesLeads(viewer.role)) return true;
  if (lead.assignedToId && lead.assignedToId === viewer.id) return true;
  // Venue-scoped (CRM) whose leads:assign was taken away: a lead at their venue.
  // One there only through a quotation/booking needs the DB: canChangeLeadAsync.
  if (viewer.venueIds) return !!lead.preferredVenueId && viewer.venueIds.includes(lead.preferredVenueId);
  return !!viewer.salesTeam && !!lead.salesTeam && lead.salesTeam === viewer.salesTeam;
}

/** The search box as SQL conditions, all of which must hold. */
export function leadSearchConditions(search: string): Record<string, unknown>[] {
  const like = (v: string) => ({ contains: v, mode: "insensitive" });
  const q = search.trim().slice(0, 100);
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 4 && /^[\d\s+()./-]+$/.test(q)) {
    // The last ten digits, so "+91 98765 43210" and "098765 43210" both match.
    // Some numbers are stored as typed, with spaces or dashes in the middle.
    const local = digits.slice(-10);
    const forms = new Set([local, q]);
    if (local.length === 10) {
      for (const gap of [" ", "-"]) {
        for (const cuts of [[5], [3, 6], [4, 7]]) {
          forms.add([0, ...cuts].map((from, i) => local.slice(from, cuts[i])).join(gap));
        }
      }
    }
    return [{ OR: [{ title: like(q) }, { contact: { email: like(q) } }, ...[...forms].map((f) => ({ contact: { phone: { contains: f } } }))] }];
  }
  return q
    .split(/\s+/)
    .slice(0, 6)
    .map((word) => ({
      OR: [
        { title: like(word) },
        { contact: { OR: [{ firstName: like(word) }, { lastName: like(word) }, { email: like(word) }, { phone: { contains: word } }] } },
      ],
    }));
}

/**
 * The absolute [start, end] UTC instants of one IST calendar day. Anchored via
 * the shared BD range resolver so leads use the same IST (+5:30) day boundaries
 * as every other date filter in the app — no bespoke timezone maths here.
 */
export function istDayWindow(iso: string | undefined): { start: Date; end: Date } | null {
  if (!iso || !ISO_DAY_RE.test(iso)) return null;
  const r = resolveBdRange("custom", iso, iso);
  // resolveBdRange falls back to "this month" when the pair won't parse, and
  // Date.UTC silently rolls impossible days over (Feb 31 → Mar 3). Reject both by
  // requiring the resolved window to round-trip back to the same IST day.
  if (r.key !== "custom" || istDateStr(r.start) !== iso || istDateStr(r.end) !== iso) {
    return null;
  }
  return { start: r.start, end: r.end };
}

/** Inclusive IST day-range filter; either end may be omitted (open-ended). */
function istRangeFilter(fromISO?: string, toISO?: string): { gte?: Date; lte?: Date } | null {
  const from = istDayWindow(fromISO);
  const to = istDayWindow(toISO);
  if (!from && !to) return null;
  const f: { gte?: Date; lte?: Date } = {};
  if (from) f.gte = from.start; // 00:00:00.000 IST of the "from" day
  if (to) f.lte = to.end; // 23:59:59.999 IST of the "to" day
  return f;
}

/**
 * Builds the list `where` clause plus the EFFECTIVE scope. Scope is resolved
 * server-side from the viewer's role, never taken from the link.
 */
export function buildLeadListWhere(
  filters: LeadListFilters | undefined,
  viewer: LeadViewer
): {
  where: Record<string, unknown>;
  scope: LeadScope;
  canViewAll: boolean;
  /** A lead manager: team numbers, team picker, whole-company export. */
  manages: boolean;
  /** The viewer's own sales team (drives the "Team leads" tab), or null. */
  viewerTeam: string | null;
  /** The team a manager narrowed to (a key or UNSORTED), or null. */
  teamFilter: string | null;
} {
  // Exclude soft-deleted records by default
  const where: Record<string, unknown> = { deletedAt: null };

  // ---- Customer Relationship Manager views ----
  // A venue-scoped viewer opens on "venue" (their venues' leads plus their
  // own). Since 16 Dec 2026 a CRM has full access to leads, so with
  // leads:assign they may also switch to the company-wide "all" and
  // "unassigned" views below; without it (a Settings override took it away)
  // they stay on "venue" / "mine", exactly as before.
  if (viewer.venueIds) {
    const canAll = canSeeAllLeads(viewer.role);
    const wantsWide = filters?.scope === "all" || filters?.scope === "unassigned";
    if (!(canAll && wantsWide)) {
      const venueScope: LeadScope = filters?.scope === "mine" ? "mine" : "venue";
      const scoped = buildLeadListWhere({ ...filters, scope: "mine", team: undefined }, { id: viewer.id, role: "" });
      const w = scoped.where;
      if (venueScope === "venue") {
        delete w.assignedToId;
        const and = Array.isArray(w.AND) ? (w.AND as unknown[]) : w.AND ? [w.AND] : [];
        w.AND = [...and, venueLeadsWhere({ scoped: true, venueIds: viewer.venueIds, userId: viewer.id })];
      }
      return { where: w, scope: venueScope, canViewAll: canAll, manages: managesLeads(viewer.role), viewerTeam: null, teamFilter: null };
    }
    // "all" / "unassigned": fall through to the company-wide views.
  }

  // ---- Ownership scoping (server-authoritative) ----
  const canViewAll = canSeeAllLeads(viewer.role);
  // "team" is the viewer's own sales team, and the default for a rep in a team.
  // Without leads:read, "all" and "unassigned" fall back to the default.
  const manages = managesLeads(viewer.role);
  const team = viewer.salesTeam && isSalesTeam(viewer.salesTeam) ? viewer.salesTeam : null;
  const fallback: LeadScope = team && !manages ? "team" : "mine";
  const requested = filters?.scope ?? fallback;
  const scope: LeadScope =
    (requested === "all" || requested === "unassigned") && canViewAll
      ? requested
      : requested === "team" && team
        ? "team"
        : requested === "mine"
          ? "mine"
          : fallback;
  if (scope === "mine") {
    where.assignedToId = viewer.id;
  } else if (scope === "team") {
    where.salesTeam = team;
  } else if (scope === "unassigned") {
    // The routing inbox: leads that landed with no owner. With the capture-side
    // fallback owner this should stay near-empty, but it's the safety net that
    // guarantees an ownerless lead is always one click away, never hidden.
    where.assignedToId = null;
  }
  // scope === "all" → no assignedToId filter (every lead in the company).

  // A lead manager can narrow any scope to one team's CRM, or to Unsorted.
  let teamFilter: string | null = null;
  if (manages && filters?.team) {
    if (filters.team === UNSORTED) where.salesTeam = null;
    else if (isSalesTeam(filters.team)) where.salesTeam = filters.team;
    if (filters.team === UNSORTED || isSalesTeam(filters.team)) teamFilter = filters.team;
  }

  // Every word typed must match somewhere: "Asha Rao" finds first + last name.
  // A phone number typed any way (spaces, +91, dashes) is matched by its digits.
  const search = filters?.search?.trim();
  if (search) {
    const existing: unknown[] = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
    where.AND = [...existing, ...leadSearchConditions(search)];
  }

  // Validate enum filters before querying — an unknown string would otherwise
  // make Prisma throw and surface as a generic "Failed to fetch leads".
  // One status, or several separated by commas.
  const statuses = [...new Set((filters?.status ?? "").split(",").filter((v) => LEAD_STATUS_VALUES.has(v)))];
  if (statuses.length === 1) where.status = statuses[0];
  else if (statuses.length > 1) where.status = { in: statuses };

  if (filters?.source && LEAD_SOURCE_VALUES.has(filters.source)) {
    where.source = filters.source;
  }

  // Marketing channel — the axis ad spend is actually reconciled against.
  //
  // It lives on the CONTACT (`enquirySource`), not the lead, because it records
  // how the PERSON first reached us; `Lead.source` is a different, finer thing
  // (INDIAMART, JUSTDIAL…). Until now leads could not be filtered by channel at
  // all, so "Google Ads says 88 leads in August" was unanswerable from the CRM —
  // you could see the total, but not the slice the number referred to.
  //
  // "NONE" selects contacts with no channel recorded. Those are real and must
  // stay findable: defaulting them into Direct would invent attribution in a
  // report someone spends money against.
  const OPEN_STATUSES = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"];
  if (filters?.due === "overdue" || filters?.due === "untouched") {
    // Both buckets are OPEN leads only — narrowed further by a status the
    // viewer picked, never replacing it. ("Follow-up overdue" + New used to
    // return every open status, because this overwrote where.status.) A
    // closed status picked alongside a due bucket matches nothing.
    const open = statuses.filter((v) => OPEN_STATUSES.includes(v));
    where.status = statuses.length === 0 ? { in: OPEN_STATUSES } : open.length === 1 ? open[0] : { in: open };
    if (filters.due === "overdue") where.followUpDate = { not: null, lt: new Date() };
    else where.lastTouchedAt = null;
  }
  if (filters?.due === "late") {
    // The same leads the dashboard counts as "past deadline", narrowed by any
    // status the viewer picked (a status outside the watched ones matches nothing).
    const watched: string[] = SLA_WATCHED_STATUSES;
    const open = statuses.filter((v) => watched.includes(v));
    where.status = statuses.length === 0 ? { in: watched } : open.length === 1 ? open[0] : { in: open };
    where.firstRespondedAt = null;
    where.firstContactDue = { not: null, lt: new Date() };
  }

  if (filters?.due === "waiting") {
    const now = new Date();
    const existing: unknown[] = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
    where.AND = [
      ...existing,
      {
        OR: [
          { status: { in: SLA_WATCHED_STATUSES }, firstRespondedAt: null, firstContactDue: { not: null, lt: now } },
          { status: { in: OPEN_STATUSES }, followUpDate: { not: null, lt: now } },
        ],
      },
    ];
  }

  const channel = filters?.enquirySource?.trim();
  if (channel === "NONE") {
    where.contact = { ...(where.contact as Record<string, unknown>), enquirySource: null };
  } else if (isEnquirySource(channel)) {
    where.contact = { ...(where.contact as Record<string, unknown>), enquirySource: channel };
  }

  // Event-date period. eventDate is nullable — a lead with no event date simply
  // falls outside the window (Prisma treats NULL as non-matching for gte/lte).
  const eventRange = istRangeFilter(filters?.eventFrom, filters?.eventTo);
  if (eventRange) where.eventDate = eventRange;

  // Occasion. An AND entry rather than a top-level key, so it can never
  // overwrite (or be overwritten by) another filter's OR. When a key was asked
  // for but no spelling on record matches it, `in: []` returns NO rows — an
  // unknown occasion must show an empty list, never silently the full one.
  const occasion = filters?.occasion?.trim();
  if (occasion) {
    const values = filters?.occasionValues ?? [];
    const cond: Record<string, unknown> =
      occasion === OCCASION_NONE
        ? { OR: [{ eventType: null }, { eventType: { in: ["", ...values] } }] }
        : { eventType: { in: values } };
    const existing: unknown[] = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
    where.AND = [...existing, cond];
  }

  // Lead-creation period.
  const createdRange = istRangeFilter(filters?.createdFrom, filters?.createdTo);
  if (createdRange) where.createdAt = createdRange;

  // Won period: the day it closed, not the day it came in. Only leads still
  // Won: one won and later marked Lost is not a win (same rule as every "won
  // in a period" count, lib/crm/closed-days.server). AND, so a status filter
  // narrows it. A period never resolved to ids matches nothing.
  if (filters?.wonFrom || filters?.wonTo) {
    const existing: unknown[] = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
    where.AND = [...existing, { status: "WON", id: { in: filters.wonLeadIds ?? [] } }];
  }

  // Sold period: resolved to lead ids by the action. A period whose ids were
  // never resolved matches nothing rather than every lead.
  if (filters?.soldFrom || filters?.soldTo) {
    const existing: unknown[] = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
    where.AND = [...existing, { id: { in: filters.soldLeadIds ?? [] } }];
  }

  // Hall/Property (preferred venue). "UNASSIGNED" is the no-venue bucket; any
  // other non-empty value narrows to that venue (a stale id returns no rows).
  const venueId = filters?.venueId?.trim();
  // Same rule as the Hall column (lib/crm/lead-hall): the lead's own hall,
  // else the hall on a live quotation. Filtering on the lead's own field alone
  // dropped a row that reads "Grand Hall (from quote)" from the Grand Hall
  // filter and listed it under "Unassigned".
  if (venueId === "UNASSIGNED" || venueId) {
    const liveQuoteWithHall = { supersededAt: null, OR: [{ venueId: { not: null } }, { customVenueName: { not: null } }] };
    const hallCond: Record<string, unknown> =
      venueId === "UNASSIGNED"
        ? { preferredVenueId: null, salesQuotations: { none: liveQuoteWithHall } }
        : {
            OR: [
              { preferredVenueId: venueId },
              { preferredVenueId: null, salesQuotations: { some: { supersededAt: null, venueId } } },
            ],
          };
    const existing: unknown[] = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
    where.AND = [...existing, hallCond];
  }

  // Area (where in Bengaluru). An unknown value is ignored, like the enums.
  const areaKeys = areaFilterKeys(filters?.area);
  if (areaKeys === null) where.area = null;
  else if (areaKeys) where.area = { in: areaKeys };

  // Ad quality. Unknown values are ignored, like the enums above.
  const quality = filters?.quality?.trim();
  if (quality === "UNREVIEWED" || quality === "QUALIFIED") where.leadQuality = quality;
  else if (quality === "JUNK") where.leadQuality = { in: JUNK_QUALITY_VALUES };
  else if (quality && JUNK_QUALITY_VALUES.includes(quality)) where.leadQuality = quality;

  return { where, scope, canViewAll, manages, viewerTeam: team, teamFilter };
}

/**
 * Which team's slice a team-aware screen (pipeline, team dashboard) shows.
 * A lead manager picks any team, Unsorted, or all (null); a rep in a team is
 * held to their own team whatever the URL says; a rep in no team keeps the
 * unfiltered view those screens always had.
 */
export function resolveTeamView(viewer: LeadViewer, requested?: string | null): string | null {
  if (viewer.venueIds) return null;
  if (managesLeads(viewer.role)) {
    return requested === UNSORTED || isSalesTeam(requested) ? requested : null;
  }
  return isSalesTeam(viewer.salesTeam) ? viewer.salesTeam : null;
}
