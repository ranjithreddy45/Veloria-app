// ============================================================
// Storing a scorecard's inputs (AC 12). The snapshot keeps the exact facts,
// integrity and dispute inputs the engine was given, as JSON; recalculating
// turns them back into the same objects (dates included) and scores again.
// Pure.
// ============================================================

import type { DisputeInput, IntegrityInput, ScorecardFacts, DisciplineFacts } from "./scorecard";

/** Every date-valued field name in the facts (scorecard.ts and the discipline facts). */
const DATE_KEYS = new Set(["dueAt", "doneAt", "start", "end", "decidedAt", "at", "day90At", "exitAt", "lastAt", "periodEndsAt"]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export interface StoredInputs {
  facts: ScorecardFacts;
  integrityFlags: IntegrityInput[];
  disputes: DisputeInput[];
  shadow: boolean;
  /** The companies the subject's grant covered. */
  companies: string[];
  asOf: string;
}

/** Plain JSON for the snapshot's `inputs` column. */
export function toStored<T>(x: T): unknown {
  return JSON.parse(JSON.stringify(x));
}

/** Turn stored JSON back into facts: ISO strings in date fields become Dates again. */
export function reviveDates<T>(x: unknown): T {
  const walk = (v: unknown, key: string | null): unknown => {
    if (Array.isArray(v)) return v.map((e) => walk(e, null));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, e]) => [k, walk(e, k)]));
    if (key && DATE_KEYS.has(key) && typeof v === "string" && ISO.test(v)) return new Date(v);
    return v;
  };
  return walk(x, null) as T;
}

export function readStoredInputs(json: unknown): StoredInputs {
  const raw = (json ?? {}) as Partial<StoredInputs>;
  return {
    facts: reviveDates<ScorecardFacts>(raw.facts ?? {}),
    integrityFlags: raw.integrityFlags ?? [],
    disputes: raw.disputes ?? [],
    shadow: !!raw.shadow,
    companies: raw.companies ?? [],
    asOf: raw.asOf ?? new Date(0).toISOString(),
  };
}

export const readDisciplineFacts = (json: unknown): DisciplineFacts => reviveDates<DisciplineFacts>(json ?? {});

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isPeriodKey = (s: string | null | undefined): s is string => !!s && MONTH.test(s);
