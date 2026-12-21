// ============================================================
// Dashboard filters in the address bar (spec 10.1: day, week, month or a
// custom range; company, department, location, person, priority). Pure and
// client-safe. Ids only in the URL — never a name or any personal detail.
// Anything that does not parse falls back to the default period; values that
// are not plain ids are dropped.
// ============================================================

import { customRange, dayRange, monthRange, parseRange, weekRange, PRIORITIES, type DashboardFilter, type DateRange, type RangeKind, type TaskPriority } from "./dashboards";
import { istDayKey } from "./calendar";

export type RawQuery = Record<string, string | string[] | undefined>;
export type FilterDims = Omit<DashboardFilter, "asOf" | "range">;

const ID_RE = /^[\w.-]{1,64}$/;
const LOCATION_RE = /^[\w .,'-]{1,64}$/;

function asParams(q: RawQuery | URLSearchParams): URLSearchParams {
  if (q instanceof URLSearchParams) return q;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) for (const x of Array.isArray(v) ? v : v == null ? [] : [v]) p.append(k, x);
  return p;
}

/** The default period of each kind, as of now (IST). */
export function currentRange(kind: Exclude<RangeKind, "CUSTOM">, now: Date): DateRange {
  const day = istDayKey(now);
  return kind === "DAY" ? dayRange(day) : kind === "WEEK" ? weekRange(day) : monthRange(day.slice(0, 7));
}

/** "MONTH:2026-12" → the range; null when it does not parse. */
export function rangeOf(text: string | null | undefined): DateRange | null {
  if (!text) return null;
  const i = text.indexOf(":");
  if (i < 0) return null;
  try {
    return parseRange(text.slice(0, i), text.slice(i + 1));
  } catch {
    return null;
  }
}

export interface ParsedQuery {
  range: DateRange;
  dims: FilterDims;
  /** The range text as given was not understood, so the default was used. */
  rangeFallback: boolean;
}

export function parseFilterQuery(q: RawQuery | URLSearchParams, now: Date, defaultKind: Exclude<RangeKind, "CUSTOM"> = "MONTH"): ParsedQuery {
  const p = asParams(q);
  // A custom range from the form's from/to day fields wins; otherwise "range" (KIND:KEY).
  const from = p.get("from");
  const to = p.get("to");
  let range: DateRange | null = null;
  let rangeFallback = false;
  if (from && to) {
    try {
      range = customRange(from, to);
    } catch {
      rangeFallback = true;
    }
  }
  if (!range) {
    range = rangeOf(p.get("range"));
    if (p.get("range") && !range) rangeFallback = true;
  }
  const list = (k: string, re: RegExp) => {
    const xs = Array.from(new Set(p.getAll(k).map((x) => x.trim()).filter((x) => x && re.test(x)))).slice(0, 50);
    return xs.length ? xs : undefined;
  };
  const priorities = p.getAll("priority").filter((x): x is TaskPriority => (PRIORITIES as readonly string[]).includes(x));
  return {
    range: range ?? currentRange(defaultKind, now),
    rangeFallback,
    dims: {
      companyIds: list("company", ID_RE),
      departmentIds: list("department", ID_RE),
      locations: list("location", LOCATION_RE),
      people: list("person", ID_RE),
      priorities: priorities.length ? priorities : undefined,
    },
  };
}

/** The query string for a range and filters (the inverse of parseFilterQuery). */
export function filterQuery(range: DateRange, dims: FilterDims, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  p.set("range", `${range.kind}:${range.key}`);
  for (const [k, list] of [
    ["company", dims.companyIds],
    ["department", dims.departmentIds],
    ["location", dims.locations],
    ["person", dims.people],
    ["priority", dims.priorities],
  ] as const)
    for (const x of list ?? []) p.append(k, x);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

/** A saved view must parse to the same query it was saved as (no stray keys, ids only). */
export function cleanSavedQuery(query: string, now: Date): string | null {
  if (query.length > 2000) return null;
  const parsed = parseFilterQuery(new URLSearchParams(query.replace(/^\?/, "")), now);
  if (parsed.rangeFallback) return null;
  return filterQuery(parsed.range, parsed.dims);
}
