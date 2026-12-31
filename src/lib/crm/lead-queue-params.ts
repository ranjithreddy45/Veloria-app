import { isQueueView, type QueueView } from "@/lib/crm/lead-queue";
import type { LeadListFilters, LeadScope } from "@/lib/crm/lead-filters";

// ============================================================
// The Leads page's address, read in one place, so the page and the export can
// never understand the same link differently. Every older link still works
// (scope, status, createdFrom, createdTo, due, sort=cold ...).
// ============================================================

/** Columns the list can be sorted by. A leading "-" in the address means largest / newest first. */
export const QUEUE_SORT_COLUMNS = ["name", "event", "value", "score", "ai", "touches", "touched", "modified", "created"] as const;
export type QueueSortColumn = (typeof QUEUE_SORT_COLUMNS)[number];

export type QueueSort =
  | { by: "todo" }
  /** Left alone longest first; never contacted before everything. */
  | { by: "cold" }
  | { by: QueueSortColumn; desc: boolean };

export const ROWS_OPTIONS = [25, 50, 100] as const;

/** How the same leads are drawn. Focus and Agenda sit behind the leads_views switch. */
export const QUEUE_LAYOUTS = ["list", "board", "focus", "agenda"] as const;
export type QueueLayout = (typeof QUEUE_LAYOUTS)[number];

export function isQueueLayout(v: unknown): v is QueueLayout {
  return typeof v === "string" && (QUEUE_LAYOUTS as readonly string[]).includes(v);
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day written yyyy-mm-dd. */
export function isDayKey(v: unknown): v is string {
  if (typeof v !== "string" || !DAY_KEY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Owner filter value for a lead nobody owns. */
export const NO_OWNER = "NONE";

export interface LeadQueueParams {
  /** Filters the shared builder turns into SQL. `status` is left out: see `statuses`. */
  filters: LeadListFilters;
  statuses: string[];
  sources: string[];
  owners: string[];
  campaign: string | null;
  click: "yes" | "no" | null;
  show: QueueView | null;
  sort: QueueSort;
  layout: QueueLayout;
  /** Agenda: the India day shown (yyyy-mm-dd), and the first day of its strip. Null = today. */
  day: string | null;
  from: string | null;
  /** The manager table, when open. */
  by: "person" | "property" | null;
  page: number;
  rows: number;
}

export type RawParams = Record<string, string | string[] | undefined>;

const SCOPES: LeadScope[] = ["mine", "team", "all", "unassigned"];

function one(raw: RawParams, key: string): string | undefined {
  const v = raw[key];
  const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s || undefined;
}

function list(raw: RawParams, key: string): string[] {
  return [...new Set((one(raw, key) ?? "").split(",").map((v) => v.trim()).filter(Boolean))].slice(0, 50);
}

export function parseQueueSort(v: string | undefined): QueueSort {
  if (!v || v === "todo") return { by: "todo" };
  if (v === "cold") return { by: "cold" };
  // Older links: score and recent were always largest / newest first.
  if (v === "score") return { by: "score", desc: true };
  if (v === "recent") return { by: "created", desc: true };
  const desc = v.startsWith("-");
  const by = desc ? v.slice(1) : v;
  return (QUEUE_SORT_COLUMNS as readonly string[]).includes(by)
    ? { by: by as QueueSortColumn, desc }
    : { by: "todo" };
}

export function parseLeadQueueParams(raw: RawParams): LeadQueueParams {
  const scope = one(raw, "scope") as LeadScope | undefined;
  const show = one(raw, "show");
  const click = one(raw, "click");
  const page = Number(one(raw, "page"));
  const rows = Number(one(raw, "rows"));
  const by = one(raw, "by");
  const layout = one(raw, "layout");
  const day = one(raw, "day");
  const from = one(raw, "from");
  return {
    filters: {
      search: one(raw, "q"),
      scope: scope && SCOPES.includes(scope) ? scope : undefined,
      team: one(raw, "team"),
      venueId: one(raw, "venue"),
      area: one(raw, "area"),
      quality: one(raw, "quality"),
      eventFrom: one(raw, "eventFrom"),
      eventTo: one(raw, "eventTo"),
      createdFrom: one(raw, "createdFrom"),
      createdTo: one(raw, "createdTo"),
      wonFrom: one(raw, "wonFrom"),
      wonTo: one(raw, "wonTo"),
      soldFrom: one(raw, "soldFrom"),
      soldTo: one(raw, "soldTo"),
      enquirySource: one(raw, "channel"),
      occasion: one(raw, "occasion"),
      due: one(raw, "due"),
    },
    statuses: list(raw, "status"),
    sources: list(raw, "source"),
    owners: list(raw, "owner"),
    campaign: one(raw, "campaign") ?? null,
    click: click === "yes" || click === "no" ? click : null,
    show: isQueueView(show) ? show : null,
    sort: parseQueueSort(one(raw, "sort")),
    layout: isQueueLayout(layout) ? layout : "list",
    day: isDayKey(day) ? day : null,
    from: isDayKey(from) ? from : null,
    by: by === "person" || by === "property" ? by : null,
    page: Number.isInteger(page) && page > 0 ? page : 1,
    rows: (ROWS_OPTIONS as readonly number[]).includes(rows) ? rows : ROWS_OPTIONS[0],
  };
}

/** The address keys that narrow the list (what "Clear filters" clears). */
export const QUEUE_FILTER_KEYS = [
  "q", "show", "status", "source", "owner", "campaign", "click", "venue", "area", "quality",
  "eventFrom", "eventTo", "createdFrom", "createdTo", "wonFrom", "wonTo", "soldFrom", "soldTo", "channel", "occasion", "due",
] as const;
