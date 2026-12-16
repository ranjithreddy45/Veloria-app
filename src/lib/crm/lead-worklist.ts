import { effectiveDue, formatIstTime, formatFollowUp, istAt, istDateKeyOf } from "@/lib/crm/follow-up-time";

// ============================================================
// The lead list as a to-do list (owner request, 16 Dec 2026).
// ------------------------------------------------------------
// The list used to open sorted by score (budget, event date, guests, source).
// Score never asked "is this client waiting on us right now?", so a lead due a
// call this afternoon could sit on page 3, and a brand-new enquiry nobody had
// rung sat below big-budget leads handled yesterday. Live data, 30 days to
// 16 Dec: Google Ads leads waited a median 14 hours for a first call.
//
// Order now, top to bottom:
//   1. NEW_UNCALLED  Still at New (last 7 days), no call or note logged yet.
//                    Longest-waiting first, so overnight leads go in the order
//                    they arrived.
//   2. DUE_NOW       Follow-up fell due earlier today, nothing logged since.
//                    Earliest first.
//   3. OVERDUE       Follow-up fell due on an earlier day, nothing logged since.
//                    Most recently missed first: yesterday's promise matters
//                    more than one missed in October, and ~870 old automatic
//                    follow-ups would otherwise bury today's.
//   4. LATER_TODAY   Follow-up later today. Earliest first.
//   5. OTHER_OPEN    Everything else still open, by score (the old order).
//   6. CLOSED        Won / Lost, by score.
//
// "Handled" = a call to the client or a note on the lead (the same test the
// missed-follow-up alert uses). Display only: nothing here writes to a lead.
// Pure: no database, safe in tests.
// ============================================================

export type WorklistBucket = "NEW_UNCALLED" | "DUE_NOW" | "OVERDUE" | "LATER_TODAY" | "OTHER_OPEN" | "CLOSED";

const RANK: Record<WorklistBucket, number> = {
  NEW_UNCALLED: 0,
  DUE_NOW: 1,
  OVERDUE: 2,
  LATER_TODAY: 3,
  OTHER_OPEN: 4,
  CLOSED: 5,
};

/** How far back "new" reaches. Older untouched leads still surface via their follow-up. */
export const NEW_LEAD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Contact this long before a follow-up was due counts as handling it. */
const HANDLED_LEAD_MS = 60 * 60 * 1000;
/** A call made just before the lead was saved (a phone enquiry) still counts. */
const CALL_BEFORE_CREATE_MS = 10 * 60 * 1000;

const CLOSED_STATUSES = new Set(["WON", "LOST"]);

export interface WorklistInput {
  status: string;
  createdAt: Date;
  followUpDate: Date | null;
  score: number;
  /** Latest call to the lead's contact or note on the lead, or null. */
  lastContactAt: Date | null;
}

export interface WorklistItem {
  bucket: WorklistBucket;
  rank: number;
  /** Short text for the "Next step" column. */
  label: string;
  /** True for the two "act now" buckets (red in the list). */
  urgent: boolean;
  /** Sort key inside the bucket (ms). */
  key: number;
}

function waited(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

export function worklistItem(l: WorklistInput, now: Date = new Date()): WorklistItem {
  const nowMs = now.getTime();
  if (CLOSED_STATUSES.has(l.status)) {
    return { bucket: "CLOSED", rank: RANK.CLOSED, label: "", urgent: false, key: -l.score };
  }

  const contacted = l.lastContactAt && l.lastContactAt.getTime() >= l.createdAt.getTime() - CALL_BEFORE_CREATE_MS;
  // Only leads still at New: a rep who rang from a personal phone and moved
  // the lead on has spoken to them, even though no call was logged.
  if (l.status === "NEW" && !contacted && nowMs - l.createdAt.getTime() <= NEW_LEAD_WINDOW_MS) {
    return {
      bucket: "NEW_UNCALLED",
      rank: RANK.NEW_UNCALLED,
      label: `New: no call logged (waiting ${waited(nowMs - l.createdAt.getTime())})`,
      urgent: true,
      key: l.createdAt.getTime(),
    };
  }

  if (l.followUpDate) {
    const due = effectiveDue(l.followUpDate);
    const dueMs = due.getTime();
    const handled = !!l.lastContactAt && l.lastContactAt.getTime() >= dueMs - HANDLED_LEAD_MS;
    const today = istDateKeyOf(now);
    const startToday = istAt(today, 0).getTime();
    const endToday = startToday + 24 * 60 * 60 * 1000;

    if (dueMs <= nowMs && !handled) {
      if (dueMs >= startToday) {
        return {
          bucket: "DUE_NOW",
          rank: RANK.DUE_NOW,
          label: `Follow-up due ${formatIstTime(l.followUpDate)}`,
          urgent: true,
          key: dueMs,
        };
      }
      return {
        bucket: "OVERDUE",
        rank: RANK.OVERDUE,
        label: `Follow-up missed: ${formatFollowUp(l.followUpDate)}`,
        urgent: false,
        key: -dueMs,
      };
    }
    if (dueMs > nowMs && dueMs < endToday) {
      return {
        bucket: "LATER_TODAY",
        rank: RANK.LATER_TODAY,
        label: `Today ${formatIstTime(l.followUpDate)}`,
        urgent: false,
        key: dueMs,
      };
    }
    if (dueMs >= endToday) {
      return { bucket: "OTHER_OPEN", rank: RANK.OTHER_OPEN, label: `Next: ${formatFollowUp(l.followUpDate)}`, urgent: false, key: -l.score };
    }
  }
  return { bucket: "OTHER_OPEN", rank: RANK.OTHER_OPEN, label: l.followUpDate ? "" : "No follow-up set", urgent: false, key: -l.score };
}

/**
 * Sort rows into the to-do order. Stable: ties keep their incoming order
 * (score desc, newest first from the database).
 */
export function sortWorklist<T>(rows: T[], itemOf: (row: T) => WorklistItem): T[] {
  return rows
    .map((row, i) => ({ row, i, w: itemOf(row) }))
    .sort((a, b) => a.w.rank - b.w.rank || a.w.key - b.w.key || a.i - b.i)
    .map((x) => x.row);
}
