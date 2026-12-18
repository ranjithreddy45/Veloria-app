import "server-only";
import { LeadSource, LeadStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { serialize, type Serialized } from "@/lib/utils";
import { buildLeadListWhere, type LeadScope, type LeadViewer } from "@/lib/crm/lead-filters";
import { withOccasionValues } from "@/lib/crm/occasion-values";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import { buildOccasionOptions } from "@/lib/crm/occasion";
import { campaignLabel } from "@/lib/crm/campaign-label";
import { istAt, istDateKeyOf } from "@/lib/crm/follow-up-time";
import { compareQueue, queueItem, QUEUE_VIEWS, type QueueGroup, type QueueItem, type QueueView } from "@/lib/crm/lead-queue";
import { NO_OWNER, type LeadQueueParams } from "@/lib/crm/lead-queue-params";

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
} satisfies Prisma.LeadSelect;

const ROW = {
  ...SLIM,
  title: true,
  guestCount: true,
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
  assignedTo: { select: { id: true, name: true, isActive: true } },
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

async function fullRows(placed: Placed[]) {
  const ids = placed.map((l) => l.id);
  if (ids.length === 0) return [];
  const [rows, halls] = await Promise.all([
    prisma.lead.findMany({ where: { id: { in: ids } }, select: ROW }),
    // A missing hall name must not cost the whole list.
    hallsForLeads(ids).catch((e: unknown) => {
      console.error("[LEAD_QUEUE_HALLS_ERROR]", e);
      return new Map<string, never>();
    }),
  ]);
  const byId = new Map<string, FullRow>(rows.map((r) => [r.id, r]));
  return placed.flatMap((p) => {
    const row = byId.get(p.id);
    return row ? [{ ...row, hall: halls.get(p.id) ?? null, group: p.q.group, action: p.q.action }] : [];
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
async function lastContacts(open: Slim[]): Promise<Map<string, Date>> {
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

/** Leads with a site visit still to come, today included. */
async function leadsWithVisits(now: Date): Promise<Set<string>> {
  const today = istAt(istDateKeyOf(now), 0);
  const [visits, tasks] = await Promise.all([
    prisma.siteVisitBooking.findMany({
      where: { leadId: { not: null }, scheduledAt: { gte: today }, status: { in: ["REQUESTED", "CONFIRMED", "RESCHEDULED"] } },
      select: { leadId: true },
    }),
    prisma.task.findMany({
      where: { leadId: { not: null }, taskType: "SHOW_AROUND", status: { not: "DONE" }, dueDate: { gte: today } },
      select: { leadId: true },
    }),
  ]);
  return new Set([...visits, ...tasks].map((v) => v.leadId!));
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
async function placedLeads(where: Prisma.LeadWhereInput, now: Date): Promise<Placed[]> {
  const [leads, visits] = await Promise.all([
    prisma.lead.findMany({ where, select: SLIM, orderBy: [{ score: "desc" }, { createdAt: "desc" }, { id: "asc" }], take: MAX_MATCHED }),
    leadsWithVisits(now),
  ]);
  const contacted = await lastContacts(leads.filter((l) => !CLOSED.has(l.status)));
  return leads.map((l) => ({
    ...l,
    q: queueItem({ ...l, lastContactAt: contacted.get(l.id) ?? null, hasVisit: visits.has(l.id) }, now),
  }));
}

type Facet = "status" | "source" | "owner" | "show";

function passes(l: Placed, p: LeadQueueParams, except?: Facet): boolean {
  if (except !== "status" && p.statuses.length && !p.statuses.includes(l.status)) return false;
  if (except !== "source" && p.sources.length && !p.sources.includes(l.source)) return false;
  if (except !== "owner" && p.owners.length && !p.owners.includes(l.assignedToId ?? NO_OWNER)) return false;
  if (except !== "show" && p.show && !l.q.views.includes(p.show)) return false;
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
}

export interface LeadQueueData {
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
  viewerTeam: string | null;
  teamFilter: string | null;
  truncated: boolean;
  /** Server time the timers start from, so the first paint matches. */
  now: string;
}

export async function loadLeadQueue(viewer: LeadViewer, asked: LeadQueueParams, now: Date = new Date()): Promise<LeadQueueData> {
  const p = known(asked);
  const { where, scope, canViewAll, viewerTeam, teamFilter } = await whereFor(viewer, p);
  const all = await placedLeads(where, now);
  const matched = all.filter((l) => passes(l, p));

  const pageCount = Math.max(1, Math.ceil(matched.length / p.rows));
  const page = Math.min(p.page, pageCount);

  const stats: LeadQueueStats = { total: matched.length, hot: 0, won: 0, lost: 0, pipelineValue: 0 };
  for (const l of matched) {
    if (l.q.views.includes("hot")) stats.hot += 1;
    if (l.status === "WON") stats.won += 1;
    else if (l.status === "LOST") stats.lost += 1;
    else stats.pipelineValue += Number(l.estimatedValue ?? 0);
  }

  const forViews = all.filter((l) => passes(l, p, "show"));
  const views = tally(forViews, (l) => l.q.views);
  const ownerCounts = tally(all.filter((l) => passes(l, p, "owner")), (l) => [l.assignedToId ?? NO_OWNER]);
  // A ticked owner with no leads left still filters the list, so it stays visible at 0.
  for (const id of p.owners) ownerCounts[id] ??= 0;

  const ordered = await sorted(matched, p);
  // Names only for owners of leads this viewer can see, never for an id put in the address.
  const seen = new Set(all.map((l) => l.assignedToId));
  const ownerIds = Object.keys(ownerCounts).filter((id) => seen.has(id));
  // Occasions are counted as if none were picked, so the others stay on offer.
  const forOccasions = p.filters.occasion
    ? await placedLeads((await whereFor(viewer, { ...p, filters: { ...p.filters, occasion: undefined } })).where, now)
    : all;
  const occasions = new Map<string | null, number>();
  for (const l of forOccasions) if (passes(l, p)) occasions.set(l.eventType, (occasions.get(l.eventType) ?? 0) + 1);
  const [rows, board, owners] = await Promise.all([
    p.layout === "list" ? fullRows(ordered.slice((page - 1) * p.rows, page * p.rows)) : [],
    p.layout === "board" ? boardColumns(ordered) : null,
    prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, email: true, isActive: true } }),
  ]);
  const ownerName = new Map(owners.map((u) => [u.id, `${u.name ?? u.email}${u.isActive ? "" : " (left)"}`]));

  return {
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
    viewerTeam,
    teamFilter,
    truncated: all.length >= MAX_MATCHED,
    now: now.toISOString(),
  };
}

async function boardColumns(ordered: Placed[]) {
  const byStatus = new Map<string, Placed[]>();
  for (const l of ordered) {
    const column = byStatus.get(l.status);
    if (column) column.push(l);
    else byStatus.set(l.status, [l]);
  }
  const rows = await fullRows([...byStatus.values()].flatMap((ls) => ls.slice(0, BOARD_CARDS_PER_STATUS)));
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

