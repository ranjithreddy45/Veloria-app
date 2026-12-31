import "server-only";
import { LeadSource, LeadStatus, type Prisma } from "@prisma/client";
import { mayChangeTargets } from "@/lib/sales-ops/access.server";
import { prisma } from "@/lib/prisma";
import { serialize, type Serialized } from "@/lib/utils";
import { canChangeLead, buildLeadListWhere, istDayWindow, type LeadScope, type LeadViewer } from "@/lib/crm/lead-filters";
import { isNewThisWeek, trendOf } from "./lead-trend";
import { closedDays } from "@/lib/crm/closed-days.server";
import { withOccasionValues } from "@/lib/crm/occasion-values";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { hallsForLeads, NO_HALL, OUTSIDE_HALL, venueKeysForLeads } from "@/lib/crm/lead-hall.server";
import { shortHallName } from "@/lib/crm/lead-hall";
import { loadLeadRules } from "@/lib/crm/lead-rules.server";
import type { LeadRuleSet } from "@/lib/crm/lead-rules";
import { OWN_SHOW_AROUND } from "@/lib/crm/visit-task";
import { advancesBetween, closedLeads } from "@/lib/crm/advances.server";
import { istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { loadSalesHead, monthAgainstTarget } from "@/lib/crm/sales-targets.server";
import { groupLeads, NO_MONTH, sumMonth, teamNumbers, type TeamNumbers, type TeamRow, type TeamTarget } from "@/lib/crm/lead-team";
import { buildOccasionOptions } from "@/lib/crm/occasion";
import { campaignLabel } from "@/lib/crm/campaign-label";
import { istAt, istDateKeyOf } from "@/lib/crm/follow-up-time";
import { compareQueue, queueItem, QUEUE_VIEWS, type QueueGroup, type QueueItem, type QueueView } from "@/lib/crm/lead-queue";
import { NO_OWNER, type LeadQueueParams, type QueueLayout } from "@/lib/crm/lead-queue-params";
import { agendaDay, agendaStrip, type AgendaStrip } from "@/lib/crm/lead-agenda";

// ============================================================
// Loads one page of the Leads queue.
// ------------------------------------------------------------
// The page used to send every lead (3,000+, 7.5 MB) to the browser and sort,
// count and page there. Now:
//   1. read a handful of small columns for every lead the filters match;
//   2. place each one in the queue (lead-queue.ts), then count and sort;
//   3. read full details for the ~25 leads actually on screen.
// Every count comes from step 2, so a number always equals the rows it opens.
// ============================================================

/** A memory backstop, far above the book. `truncated` says so if it ever bites. */
const MAX_MATCHED = 50_000;
const BOARD_CARDS_PER_STATUS = 30;
const CLOSED = new Set(["WON", "LOST"]);

const SLIM = {
  id: true,
  status: true,
  source: true,
  score: true,
  aiScore: true,
  touchCount: true,
  createdAt: true,
  followUpDate: true,
  lastTouchedAt: true,
  lastModifiedAt: true,
  eventDate: true,
  eventType: true,
  estimatedValue: true,
  contactId: true,
  assignedToId: true,
  guestCount: true,
  preferredVenueId: true,
  firstRespondedAt: true,
} satisfies Prisma.LeadSelect;

const ROW = {
  ...SLIM,
  title: true,
  guestBand: true,
  perPlateBudget: true,
  salesTeam: true,
  area: true,
  lastTouchKind: true,
  lastTouchedByName: true,
  lastModifiedByName: true,
  leadQuality: true,
  callerType: true,
  contact: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
  assignedTo: { select: { id: true, name: true, isActive: true, image: true } },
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
} satisfies Prisma.LeadSelect;

type Slim = Prisma.LeadGetPayload<{ select: typeof SLIM }>;
type Placed = Slim & { q: QueueItem };
type FullRow = Prisma.LeadGetPayload<{ select: typeof ROW }>;

async function fullRows(placed: Placed[], viewer: LeadViewer) {
  const ids = placed.map((l) => l.id);
  if (ids.length === 0) return [];
  const wonIds = placed.filter((p) => p.status === "WON").map((p) => p.id);
  const [rows, halls, closed] = await Promise.all([
    prisma.lead.findMany({ where: { id: { in: ids } }, select: ROW }),
    // A missing hall name must not cost the whole list.
    hallsForLeads(ids).catch((e: unknown) => {
      console.error("[LEAD_QUEUE_HALLS_ERROR]", e);
      return new Map<string, never>();
    }),
    closedDays(wonIds),
  ]);
  const byId = new Map<string, FullRow>(rows.map((r) => [r.id, r]));
  return placed.flatMap((p) => {
    const row = byId.get(p.id);
    return row ? [{ ...row, hall: halls.get(p.id) ?? null, closedAt: closed.get(p.id)?.at ?? null, group: p.q.group, action: p.q.action, staleSince: p.q.staleSince, goodFit: p.q.goodFit, canChange: canChangeLead(viewer, row) }] : [];
  });
}

export type LeadQueueRow = Serialized<Awaited<ReturnType<typeof fullRows>>[number]>;

/** Postgres takes at most 32,767 values in one query. */
async function inChunks<T>(ids: string[], read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 10_000) out.push(...(await read(ids.slice(i, i + 10_000))));
  return out;
}

/**
 * Latest call to each open lead's client, or note on the lead. Same rule as the
 * missed-follow-up alert (QUALIFYING_CALL). Two grouped reads for a normal book.
 */
export async function lastContacts(open: Pick<Slim, "id" | "contactId">[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (open.length === 0) return out;
  const [calls, notes] = await Promise.all([
    inChunks([...new Set(open.map((l) => l.contactId))], (ids) =>
      prisma.callLog.groupBy({ by: ["contactId"], where: { contactId: { in: ids }, ...QUALIFYING_CALL }, _max: { createdAt: true } }),
    ),
    inChunks(open.map((l) => l.id), (ids) =>
      prisma.crmNote.groupBy({ by: ["leadId"], where: { leadId: { in: ids } }, _max: { createdAt: true } }),
    ),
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

/** Leads with a site visit still to come (today included), and leads with any visit booked or done. */
async function leadsWithVisits(now: Date): Promise<{ coming: Set<string>; any: Set<string> }> {
  const today = istAt(istDateKeyOf(now), 0);
  const [visits, tasks] = await Promise.all([
    prisma.siteVisitBooking.findMany({
      where: { leadId: { not: null }, status: { notIn: ["CANCELLED", "NO_SHOW"] } },
      select: { leadId: true, scheduledAt: true, status: true },
    }),
    prisma.task.findMany({
      where: { leadId: { not: null }, ...OWN_SHOW_AROUND },
      select: { leadId: true, dueDate: true, status: true },
    }),
  ]);
  return {
    coming: new Set([
      ...visits.filter((v) => v.scheduledAt >= today && v.status !== "COMPLETED").map((v) => v.leadId!),
      ...tasks.filter((t) => t.dueDate && t.dueDate >= today && t.status !== "DONE").map((t) => t.leadId!),
    ]),
    any: new Set([...visits, ...tasks].map((v) => v.leadId!)),
  };
}

/** SQL for the two ad filters, which live on the lead's attribution row. */
async function adConditions(p: LeadQueueParams): Promise<Prisma.LeadWhereInput[]> {
  const out: Prisma.LeadWhereInput[] = [];
  if (p.click) {
    const any = { OR: [{ gclid: { not: null } }, { gbraid: { not: null } }, { wbraid: { not: null } }] };
    out.push(p.click === "yes" ? { attribution: { is: any } } : { NOT: { attribution: { is: any } } });
  }
  if (p.campaign) {
    const ids = (await campaignRows()).filter((r) => campaignLabel(r) === p.campaign).map((r) => r.leadId);
    out.push({ id: { in: ids } });
  }
  return out;
}

function campaignRows() {
  return prisma.leadAttribution.findMany({
    where: { OR: [{ gadsCampaignId: { not: null } }, { utmCampaign: { not: null } }, { campaign: { not: null } }, { campaignId: { not: null } }] },
    select: { leadId: true, gadsCampaignId: true, utmCampaign: true, campaign: true, campaignRef: { select: { name: true } } },
  });
}

async function whereFor(viewer: LeadViewer, p: LeadQueueParams) {
  const built = buildLeadListWhere(await withOccasionValues(p.filters), viewer);
  const extra = await adConditions(p);
  const where = extra.length ? { AND: [built.where, ...extra] } : built.where;
  return { ...built, where: where as Prisma.LeadWhereInput };
}

/** Every lead the filters match, placed in the queue. Status, source, owner and quick filter come later, so each can be counted. */
async function placedLeads(where: Prisma.LeadWhereInput, now: Date, rules?: LeadRuleSet): Promise<Placed[]> {
  const { year, month } = istMonthOf(now);
  const { start, end } = istMonthWindow(year, month);
  const [leads, visits, set, advances] = await Promise.all([
    prisma.lead.findMany({ where, select: SLIM, orderBy: [{ score: "desc" }, { createdAt: "desc" }, { id: "asc" }], take: MAX_MATCHED }),
    leadsWithVisits(now),
    rules ?? loadLeadRules(),
    advancesBetween(start, end),
  ]);
  // The leads the target's "Achieved" counts: each once, in the month of its first-ever payment.
  const advanced = new Set(closedLeads(advances, start, end).flatMap((a) => (a.leadId ? [a.leadId] : [])));
  const open = leads.filter((l) => !CLOSED.has(l.status));
  // The property is only worth looking up when some property has its own number.
  const [contacted, venues] = await Promise.all([
    lastContacts(open),
    Object.keys(set.byVenue).length ? venueKeysForLeads(open) : new Map<string, string[]>(),
  ]);
  return leads.map((l) => ({
    ...l,
    q: queueItem(
      {
        ...l,
        lastContactAt: contacted.get(l.id) ?? null,
        hasVisit: visits.coming.has(l.id),
        everVisited: visits.any.has(l.id),
        advanceThisMonth: advanced.has(l.id),
        venueId: venues.get(l.id)?.[0] ?? null,
      },
      now,
      set,
    ),
  }));
}

type Facet = "status" | "source" | "owner" | "show";

function passes(l: Placed, p: LeadQueueParams, ...except: Facet[]): boolean {
  if (!except.includes("status") && p.statuses.length && !p.statuses.includes(l.status)) return false;
  if (!except.includes("source") && p.sources.length && !p.sources.includes(l.source)) return false;
  if (!except.includes("owner") && p.owners.length && !p.owners.includes(l.assignedToId ?? NO_OWNER)) return false;
  if (!except.includes("show") && p.show && !l.q.views.includes(p.show)) return false;
  return true;
}

/** Blank values always go last, whichever way the column is sorted. */
function byValue(get: (l: Placed) => number | string | null, desc: boolean) {
  return (a: Placed, b: Placed) => {
    const x = get(a);
    const y = get(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return desc ? -c : c;
  };
}

async function sorted(leads: Placed[], p: LeadQueueParams): Promise<Placed[]> {
  const s = p.sort;
  if (s.by === "todo") return [...leads].sort((a, b) => compareQueue(a.q, b.q));
  if (s.by === "cold") {
    return [...leads].sort(
      (a, b) =>
        (a.lastTouchedAt?.getTime() ?? 0) - (b.lastTouchedAt?.getTime() ?? 0) || a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }
  const ms = (d: Date | null) => d?.getTime() ?? null;
  if (s.by === "name") {
    const names = await prisma.contact.findMany({
      where: { id: { in: [...new Set(leads.map((l) => l.contactId))] } },
      select: { id: true, firstName: true, lastName: true },
    });
    const byId = new Map(names.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim().toLowerCase()]));
    return [...leads].sort(byValue((l) => byId.get(l.contactId) || null, s.desc));
  }
  const get: Record<Exclude<typeof s.by, "name">, (l: Placed) => number | null> = {
    event: (l) => ms(l.eventDate),
    value: (l) => (l.estimatedValue === null ? null : Number(l.estimatedValue)),
    score: (l) => l.score,
    ai: (l) => l.aiScore,
    touches: (l) => l.touchCount,
    touched: (l) => ms(l.lastTouchedAt),
    modified: (l) => ms(l.lastModifiedAt),
    created: (l) => ms(l.createdAt),
  };
  return [...leads].sort(byValue(get[s.by], s.desc));
}

function tally<K extends string>(leads: Placed[], keys: (l: Placed) => readonly K[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const l of leads) for (const k of keys(l)) out[k] = (out[k] ?? 0) + 1;
  return out;
}

const STATUSES: ReadonlySet<string> = new Set(Object.values(LeadStatus));
const SOURCES: ReadonlySet<string> = new Set(Object.values(LeadSource));

/** A status or source that doesn't exist (a mistyped or old link) is ignored, not matched against nothing. */
function known(p: LeadQueueParams): LeadQueueParams {
  return { ...p, statuses: p.statuses.filter((s) => STATUSES.has(s)), sources: p.sources.filter((s) => SOURCES.has(s)) };
}

export interface LeadQueueStats {
  total: number;
  hot: number;
  won: number;
  lost: number;
  pipelineValue: number;
  /** Neither Won nor Lost: the leads the pipeline value adds up. */
  open: number;
  /** Came in during the last seven days. */
  newThisWeek: number;
  /** Hot leads whose next step is due today. */
  hotDueToday: number;
  /** Twelve three-day steps ending today: arrivals, hot leads' arrivals, closings. */
  trends: { created: number[]; hot: number[]; won: number[] };
}

/** The manager strip: totals for everyone, and the open table. */
export interface LeadTeam {
  by: "person" | "property" | null;
  total: TeamNumbers;
  /** This month's bookings against target: everyone's for a manager, your own otherwise. */
  month: TeamTarget;
  rows: TeamRow[];
  /** By person only: the Head of Sales, who leads the list with the team's numbers. */
  head: { id: string; name: string } | null;
  /** May the viewer open Rules and targets? */
  canSetUp: boolean;
  /** The dates the numbers are for: `closed` = picked as closing days. Null = both kinds are set, and the numbers follow the list. */
  period: { from: string | null; to: string | null; closed: boolean } | null;
}

export interface LeadQueueData {
  /** The view drawn: what the address asked for, unless the switch for it is off. */
  layout: QueueLayout;
  /** Leads in the list the rows are a page of. Equal to `total`, except on the agenda, where it is one day's leads. */
  listed: number;
  /** Set for the agenda: the day shown, the days around it, and what has no day. */
  agenda: AgendaStrip | null;
  rows: LeadQueueRow[];
  /** Set for the board: cards and true totals per status. */
  board: { status: string; total: number; rows: LeadQueueRow[] }[] | null;
  total: number;
  page: number;
  pageCount: number;
  rowsPerPage: number;
  stats: LeadQueueStats;
  groupCounts: Partial<Record<QueueGroup, number>>;
  viewCounts: Record<QueueView, number>;
  /** With every filter except the quick filter: the "All" chip. */
  viewTotal: number;
  statusCounts: Partial<Record<string, number>>;
  sourceCounts: Partial<Record<string, number>>;
  ownerOptions: { value: string; label: string; count: number }[];
  occasionOptions: { value: string; label: string; count: number }[];
  scope: LeadScope;
  canViewAll: boolean;
  /** A lead manager: the team numbers, the team picker and the routing inbox. */
  manages: boolean;
  viewerTeam: string | null;
  teamFilter: string | null;
  truncated: boolean;
  team: LeadTeam;
  /** Server time the timers start from, so the first paint matches. */
  now: string;
}

/** The dates the strip's numbers are for: came-in dates if set, else closing dates. An unreadable day is no date. */
export function stripPeriod(f: LeadQueueParams["filters"]): LeadTeam["period"] {
  const day = (v?: string) => (v && istDayWindow(v) ? v : null);
  const came = { from: day(f.createdFrom), to: day(f.createdTo) };
  const won = { from: day(f.wonFrom), to: day(f.wonTo) };
  const hasWon = !!(f.wonFrom || f.wonTo);
  if ((came.from || came.to) && hasWon) return null;
  return hasWon ? { ...won, closed: true } : { ...came, closed: false };
}

/** The strip's two groups. `closed` null = no dates to tell them apart: count Won among the same leads. */
interface StripLeads {
  cameIn: Placed[];
  closed: Placed[] | null;
}

/**
 * A lead that came in in September and closed in December is a December
 * booking (owner, 29 Dec 2026). So with dates chosen, Bookings needs the leads
 * that closed in them, and every other number the leads that came in. `all` is
 * the list's own leads, one of the two; the other is read through the same filters.
 */
async function stripLeads(viewer: LeadViewer, p: LeadQueueParams, all: Placed[] | null, period: LeadTeam["period"], now: Date, rules: LeadRuleSet): Promise<StripLeads> {
  const read = async (filters: LeadQueueParams["filters"]) => placedLeads((await whereFor(viewer, { ...p, filters })).where, now, rules);
  const kept = (leads: Placed[]) => leads.filter((l) => passes(l, p, "owner", "status", "show"));
  if (!period || (!period.from && !period.to)) return { cameIn: kept(all ?? (await read(p.filters))), closed: null };
  const from = period.from ?? undefined;
  const to = period.to ?? undefined;
  const none = { createdFrom: undefined, createdTo: undefined, wonFrom: undefined, wonTo: undefined };
  const [cameIn, closed] = await Promise.all([
    (!period.closed && all) || read({ ...p.filters, ...none, createdFrom: from, createdTo: to }),
    (period.closed && all) || read({ ...p.filters, ...none, wonFrom: from, wonTo: to }),
  ]);
  return { cameIn: kept(cameIn), closed: kept(closed) };
}

/** Both groups under every key either of them has. */
function groupStrip(leads: StripLeads, keys: (l: Placed) => readonly string[], always: Iterable<string> = []): Map<string, StripLeads> {
  const came = groupLeads(leads.cameIn, keys);
  const closed = leads.closed && groupLeads(leads.closed, keys);
  const all = new Set([...came.keys(), ...(closed?.keys() ?? []), ...always]);
  return new Map([...all].map((k) => [k, { cameIn: came.get(k) ?? [], closed: closed && (closed.get(k) ?? []) }]));
}

/**
 * Counted over the list's own filters except owner, status and quick filter,
 * which are what each number sets when it is pressed.
 */
async function loadTeam(viewer: LeadViewer, all: Placed[], p: LeadQueueParams, everyone: boolean, now: Date, rules: LeadRuleSet): Promise<LeadTeam> {
  const period = stripPeriod(p.filters);
  const numbers = ({ cameIn, closed }: StripLeads) => {
    const slim = (leads: Placed[]) => leads.map((l) => ({ ...l, views: l.q.views }));
    return teamNumbers(slim(cameIn), closed ? slim(closed) : undefined);
  };
  const base = await stripLeads(viewer, p, all, period, now, rules);
  const by = everyone ? p.by : null;
  const [month, head, canSetUp] = await Promise.all([
    monthAgainstTarget(everyone ? null : viewer.id, now),
    by === "person" ? loadSalesHead() : null,
    everyone ? mayChangeTargets(viewer) : false,
  ]);

  let rows: TeamRow[] = [];
  if (by === "person") {
    // Someone with a target or a booking this month shows even with no lead in these dates.
    const groups = groupStrip(base, (l) => [l.assignedToId ?? NO_OWNER], month.keys());
    const users = await prisma.user.findMany({
      where: { id: { in: [...groups.keys()] } },
      select: { id: true, name: true, email: true, isActive: true },
    });
    const names = new Map(users.map((u) => [u.id, `${u.name ?? u.email}${u.isActive ? "" : " (left)"}`]));
    rows = [...groups].map(([key, leads]) => ({
      key,
      label: key === NO_OWNER ? "Unassigned" : (names.get(key) ?? "Unknown"),
      numbers: numbers(leads),
      month: month.get(key) ?? null,
    }));
  } else if (by === "property") {
    // Pressing a row sets the Property filter, so the rows are counted without it.
    const anywhere = p.filters.venueId
      ? await stripLeads(viewer, { ...p, filters: { ...p.filters, venueId: undefined } }, null, period, now, rules)
      : base;
    const keys = await venueKeysForLeads([...anywhere.cameIn, ...(anywhere.closed ?? [])]);
    const groups = groupStrip(anywhere, (l) => keys.get(l.id) ?? [NO_HALL]);
    const venues = await prisma.venue.findMany({ where: { id: { in: [...groups.keys()] } }, select: { id: true, name: true } });
    const names = new Map([...venues.map((v) => [v.id, shortHallName(v.name)] as const), [NO_HALL, "No property recorded"], [OUTSIDE_HALL, "Outside hall"]]);
    rows = [...groups].map(([key, leads]) => ({ key, label: names.get(key) ?? "Unknown", numbers: numbers(leads), month: null }));
  }
  const last = (r: TeamRow) => (r.key === NO_OWNER || r.key === NO_HALL || r.key === OUTSIDE_HALL ? 1 : 0);
  rows.sort((a, b) => last(a) - last(b) || b.numbers.leads - a.numbers.leads || a.label.localeCompare(b.label));
  return { by, total: numbers(base), month: everyone ? sumMonth(month.values()) : (month.get(viewer.id) ?? NO_MONTH), rows, head, canSetUp, period };
}

export async function loadLeadQueue(viewer: LeadViewer, asked: LeadQueueParams, now: Date = new Date()): Promise<LeadQueueData> {
  const p = known(asked);
  const { where, scope, canViewAll, manages, viewerTeam, teamFilter } = await whereFor(viewer, p);
  const rules = await loadLeadRules();
  const all = await placedLeads(where, now, rules);
  const matched = all.filter((l) => passes(l, p));

  // The cards follow every filter except the quick one, so each opens as many leads as it says.
  const forViews = all.filter((l) => passes(l, p, "show"));
  const hot = forViews.filter((l) => l.q.views.includes("hot"));
  const won = forViews.filter((l) => l.status === "WON");
  const open = forViews.filter((l) => !CLOSED.has(l.status));
  const stats: LeadQueueStats = {
    total: forViews.length,
    hot: hot.length,
    won: won.length,
    lost: forViews.length - won.length - open.length,
    pipelineValue: open.reduce((sum, l) => sum + Number(l.estimatedValue ?? 0), 0),
    open: open.length,
    newThisWeek: forViews.filter((l) => isNewThisWeek(l.createdAt, now)).length,
    hotDueToday: hot.filter((l) => l.q.views.includes("today")).length,
    trends: {
      created: trendOf(forViews.map((l) => l.createdAt), now),
      hot: trendOf(hot.map((l) => l.createdAt), now),
      won: trendOf([...(await closedDays(won.map((l) => l.id)))].map(([, day]) => day.at), now),
    },
  };

  const views = tally(forViews, (l) => l.q.views);
  const ownerCounts = tally(all.filter((l) => passes(l, p, "owner")), (l) => [l.assignedToId ?? NO_OWNER]);
  // A ticked owner with no leads left still filters the list, so it stays visible at 0.
  for (const id of p.owners) ownerCounts[id] ??= 0;

  const ordered = await sorted(matched, p);
  // The agenda lists one day: the leads whose next step is due on it, earliest first.
  const steps = matched.map((l) => ({ l, dueAt: l.q.action?.dueAt ?? null, closed: CLOSED.has(l.status) }));
  const agenda = p.layout === "agenda" ? agendaStrip(steps, { day: p.day, from: p.from }, now) : null;
  const listed = agenda
    ? steps
        .filter((s) => agendaDay(s) === agenda.day)
        .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!) || a.l.id.localeCompare(b.l.id))
        .map((s) => s.l)
    : ordered;
  const pageCount = Math.max(1, Math.ceil(listed.length / p.rows));
  const page = Math.min(p.page, pageCount);
  // Names only for owners of leads this viewer can see, never for an id put in the address.
  const seen = new Set(all.map((l) => l.assignedToId));
  const ownerIds = Object.keys(ownerCounts).filter((id) => seen.has(id));
  // Occasions are counted as if none were picked, so the others stay on offer.
  const forOccasions = p.filters.occasion
    ? await placedLeads((await whereFor(viewer, { ...p, filters: { ...p.filters, occasion: undefined } })).where, now, rules)
    : all;
  const occasions = new Map<string | null, number>();
  for (const l of forOccasions) if (passes(l, p)) occasions.set(l.eventType, (occasions.get(l.eventType) ?? 0) + 1);
  const [rows, board, owners, team] = await Promise.all([
    p.layout === "board" ? [] : fullRows(listed.slice((page - 1) * p.rows, page * p.rows), viewer),
    p.layout === "board" ? boardColumns(ordered, viewer) : null,
    prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, email: true, isActive: true } }),
    loadTeam(viewer, all, p, manages && scope === "all", now, rules),
  ]);
  const ownerName = new Map(owners.map((u) => [u.id, `${u.name ?? u.email}${u.isActive ? "" : " (left)"}`]));

  return {
    layout: p.layout,
    listed: listed.length,
    agenda,
    rows: serialize(rows),
    board: board && serialize(board),
    total: matched.length,
    page,
    pageCount,
    rowsPerPage: p.rows,
    stats,
    groupCounts: tally(matched, (l) => [l.q.group]),
    viewCounts: Object.fromEntries(QUEUE_VIEWS.map((v) => [v, views[v] ?? 0])) as Record<QueueView, number>,
    viewTotal: forViews.length,
    statusCounts: tally<string>(all.filter((l) => passes(l, p, "status")), (l) => [l.status]),
    sourceCounts: tally<string>(all.filter((l) => passes(l, p, "source")), (l) => [l.source]),
    ownerOptions: Object.entries(ownerCounts)
      .map(([value, count]) => ({ value, label: value === NO_OWNER ? "Unassigned" : (ownerName.get(value) ?? "Unknown"), count: count ?? 0 }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    occasionOptions: buildOccasionOptions([...occasions].map(([eventType, count]) => ({ eventType, count }))),
    scope,
    canViewAll,
    manages,
    viewerTeam,
    teamFilter,
    truncated: all.length >= MAX_MATCHED,
    team,
    now: now.toISOString(),
  };
}

async function boardColumns(ordered: Placed[], viewer: LeadViewer) {
  const byStatus = new Map<string, Placed[]>();
  for (const l of ordered) {
    const column = byStatus.get(l.status);
    if (column) column.push(l);
    else byStatus.set(l.status, [l]);
  }
  const rows = await fullRows([...byStatus.values()].flatMap((ls) => ls.slice(0, BOARD_CARDS_PER_STATUS)), viewer);
  return [...byStatus].map(([status, ls]) => ({ status, total: ls.length, rows: rows.filter((r) => r.status === status) }));
}

/** The ids the list shows across all its pages, for the export. */
export async function leadQueueIds(viewer: LeadViewer, asked: LeadQueueParams): Promise<string[]> {
  const p = known(asked);
  const { where } = await whereFor(viewer, p);
  return (await placedLeads(where, new Date())).filter((l) => passes(l, p)).map((l) => l.id);
}

/** Campaign names with counts, for the filter panel. Read only when the panel opens. */
export async function leadCampaignOptions(viewer: LeadViewer, asked: LeadQueueParams): Promise<{ value: string; count: number }[]> {
  const p = known(asked);
  const { where } = await whereFor(viewer, { ...p, campaign: null });
  const [rows, matched] = await Promise.all([campaignRows(), placedLeads(where, new Date())]);
  const ids = new Set(matched.filter((l) => passes(l, p)).map((l) => l.id));
  const counts = new Map<string, number>();
  for (const r of rows) {
    const label = campaignLabel(r);
    if (label && ids.has(r.leadId)) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

