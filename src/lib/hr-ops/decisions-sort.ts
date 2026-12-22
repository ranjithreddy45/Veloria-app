// ============================================================
// "To decide" (release 2, UX_REDESIGN_PROPOSAL 4.2): the pure parts — the
// kinds, the filter groups they fall in, the one order every reader uses, and
// "waiting 2 days". No Prisma, no session: safe for client components and tests.
// ============================================================

/** Every kind of decision the inbox lists. Stored nowhere: a label for the row and its filter chip. */
export const DECISION_KINDS = [
  "task_check", // a finished task waiting to be checked
  "daily_check", // a daily (weekly, monthly) check waiting to be checked
  "time_request", // someone asks for more time on a task
  "hiring_request", // a hiring request (requisition) to approve
  "hiring_approval", // an offer or stage-skip approval
  "hiring_conflict", // a possible conflict of interest to review
  "hiring_evaluator", // a candidate needs an independent evaluator
  "hiring_interview", // I owe interview feedback
  "hiring_declaration", // I must declare any relationship before evaluating
  "double_check", // a thing to double-check (integrity flag to review)
  "score_dispute", // a monthly score dispute to decide
] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

/** The filter chips, in the order they show: "All · Tasks to check · Time requests · Hiring · Double-checks · Score disputes". */
export const DECISION_GROUPS = ["tasks", "time", "hiring", "double", "disputes"] as const;
export type DecisionGroup = (typeof DECISION_GROUPS)[number];

export const DECISION_GROUP_LABEL: Record<DecisionGroup, string> = {
  tasks: "Tasks to check",
  time: "Time requests",
  hiring: "Hiring",
  double: "Double-checks",
  disputes: "Score disputes",
};

const GROUP_OF: Record<DecisionKind, DecisionGroup> = {
  task_check: "tasks",
  daily_check: "tasks",
  time_request: "time",
  hiring_request: "hiring",
  hiring_approval: "hiring",
  hiring_conflict: "hiring",
  hiring_evaluator: "hiring",
  hiring_interview: "hiring",
  hiring_declaration: "hiring",
  double_check: "double",
  score_dispute: "disputes",
};

/** The chip a kind belongs to. An unknown kind falls under Tasks rather than vanishing from the count. */
export function decisionGroup(kind: string): DecisionGroup {
  return GROUP_OF[kind as DecisionKind] ?? "tasks";
}

interface Sortable {
  id: string;
  kind: string;
  waitingSince: string;
  overdue: boolean;
}

/**
 * One order for every reader: overdue first, then oldest first (by when it
 * started waiting), then by kind and id so the order never jumps between loads.
 * Drops repeats of the same kind and id (one item is counted once).
 */
export function sortDecisions<T extends Sortable>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const i of items) {
    const key = `${i.kind}:${i.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(i);
  }
  return unique.sort(
    (a, b) =>
      Number(b.overdue) - Number(a.overdue) ||
      a.waitingSince.localeCompare(b.waitingSince) ||
      a.kind.localeCompare(b.kind) ||
      a.id.localeCompare(b.id),
  );
}

/** How many items each chip holds, plus "all". Chips with 0 are hidden by the page. */
export function countByGroup(items: readonly { kind: string }[]): Record<DecisionGroup | "all", number> {
  const out = { all: items.length, tasks: 0, time: 0, hiring: 0, double: 0, disputes: 0 };
  for (const i of items) out[decisionGroup(i.kind)] += 1;
  return out;
}

/** "Waiting 3 hours", "2 days", "just now" — how long it has waited, in plain words. */
export function waitedFor(sinceIso: string, now: number = Date.now()): string {
  const ms = Math.max(0, now - Date.parse(sinceIso));
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return minutes < 2 ? "just now" : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}
