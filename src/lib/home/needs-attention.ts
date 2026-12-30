import { shiftDayKey } from "@/lib/crm/ist-month";

// ============================================================
// "Needs attention" on the dashboard: follow-ups, late payments and quotations
// waiting for approval, in one list. Pure: the wording, the order and the
// pages. The rows are read by needs-attention.server.ts (follow-ups,
// approvals) and by the Collections figures (payments).
// ============================================================

export type AttentionKind = "followup" | "payment" | "approval";

export interface AttentionRow {
  id: string;
  kind: AttentionKind;
  /** The customer. */
  name: string;
  /** What is waiting, in a few words. */
  what: string;
  /** Whose move it is; null = nobody holds it. */
  ownerId: string | null;
  ownerName: string | null;
  /** India day it fell due (follow-ups and payments). */
  dueKey: string | null;
  amount: number | null;
  href: string;
}

/** Rows shown at a time. */
export const ATTENTION_PAGE = 5;
/** Rows read per kind; beyond them the full list opens on its own page. */
export const ATTENTION_CAP = 40;

/** One of each in turn, each list keeping its own order, so no kind hides another. */
export function mixRows(lists: readonly (readonly AttentionRow[])[]): AttentionRow[] {
  const out: AttentionRow[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) out.push(l[i]!);
  return out;
}

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const DAY_YEAR = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "Today", "Yesterday", "17 Dec", or "17 Dec 2025" in another year. */
export function dueText(dueKey: string, todayKey: string): string {
  if (dueKey === todayKey) return "Today";
  if (dueKey === shiftDayKey(todayKey, -1)) return "Yesterday";
  return (dueKey.slice(0, 4) === todayKey.slice(0, 4) ? DAY : DAY_YEAR).format(new Date(`${dueKey}T00:00:00Z`));
}

/**
 * What the row's link says. Only the person who holds a lead is told to follow
 * it up; anyone else opens it, and the row names whose move it is.
 */
export function verbFor(row: Pick<AttentionRow, "kind" | "ownerId">, viewerId: string): string {
  if (row.kind === "approval") return "Review";
  if (row.kind === "payment") return "Open invoice";
  if (row.ownerId === viewerId) return "Follow up";
  return row.ownerId ? "Open lead" : "Assign";
}
