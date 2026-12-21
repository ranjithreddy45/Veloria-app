// ============================================================
// Likely-duplicate warning on task creation (spec 3.3): same assignee, a
// similar title, overlapping dates. A warning, never a block. Pure.
// ============================================================

const STOP = new Set(["the", "a", "an", "of", "for", "to", "and", "in", "on", "with", "by", "at", "from", "all", "&"]);

export function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

/** Jaccard similarity of the two titles' words, 0–1. */
export function titleSimilarity(a: string, b: string): number {
  const x = titleTokens(a);
  const y = titleTokens(b);
  if (x.size === 0 || y.size === 0) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / (x.size + y.size - common);
}

export interface DupCandidate {
  assigneeEmployeeId: string;
  title: string;
  startAt: Date;
  dueAt: Date;
}

export interface DupExisting {
  id: string;
  code: string;
  title: string;
  assigneeEmployeeId: string;
  assignedAt: Date;
  currentDueAt: Date;
}

export const DUPLICATE_SIMILARITY = 0.6;

export function likelyDuplicates(c: DupCandidate, existing: DupExisting[]): DupExisting[] {
  return existing.filter(
    (e) =>
      e.assigneeEmployeeId === c.assigneeEmployeeId &&
      titleSimilarity(c.title, e.title) >= DUPLICATE_SIMILARITY &&
      // The two date ranges overlap.
      e.assignedAt.getTime() <= c.dueAt.getTime() &&
      c.startAt.getTime() <= e.currentDueAt.getTime(),
  );
}
