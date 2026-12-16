import type { Prisma } from "@prisma/client";
import {
  effectiveDue,
  formatIstTime,
  formatFollowUp,
  istAt,
  istDateKeyOf,
  isUntimedFollowUp,
} from "@/lib/crm/follow-up-time";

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
//   5. STALE_NEW     Still at New, no call or note logged, older than 7 days.
//                    Web/ad/push leads carry no follow-up date, so without this
//                    they would vanish into the score-ordered mass.
//   6. OTHER_OPEN    Everything else still open, by score (the old order).
//   7. CLOSED        Won / Lost, by score.
//
// "Handled" = a qualifying call to the client or a note on the lead — the same
// test the missed-follow-up alert uses (QUALIFYING_CALL below). Display only:
// nothing here writes to a lead. Pure: no database, safe in tests.
// ============================================================

/**
 * A call that counts as us reaching (or trying to reach) the client: one we
 * placed, or one that connected / ended in a callback or wrong-number outcome.
 * An inbound ring nobody answered is a client waiting on US, not contact.
 */
export const QUALIFYING_CALL = {
  OR: [
    { communication: { direction: "OUTBOUND" } },
    { disposition: { in: ["COMPLETED", "CALLBACK_REQUESTED", "WRONG_NUMBER"] } },
  ],
} satisfies Prisma.CallLogWhereInput;

export type WorklistBucket =
  | "NEW_UNCALLED"
  | "DUE_NOW"
  | "OVERDUE"
  | "LATER_TODAY"
  | "STALE_NEW"
  | "OTHER_OPEN"
  | "CLOSED";

const RANK: Record<WorklistBucket, number> = {
  NEW_UNCALLED: 0,
  DUE_NOW: 1,
  OVERDUE: 2,
  LATER_TODAY: 3,
  STALE_NEW: 4,
  OTHER_OPEN: 5,
  CLOSED: 6,
};

/** How far back "new" reaches before a lead drops to STALE_NEW. */
export const NEW_LEAD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Contact this long before a follow-up was due counts as handling it. */
const HANDLED_LEAD_MS = 60 * 60 * 1000;
/** A call made just before a web/ad lead was saved still counts. */
const CALL_BEFORE_CREATE_MS = 10 * 60 * 1000;
/**
 * A phone-enquiry lead is created FROM a call, and the call row carries the
 * real call time while the lead carries the (up to hourly) sync time.
 */
const PHONE_CALL_BEFORE_CREATE_MS = 3 * 60 * 60 * 1000;

const CLOSED_STATUSES = new Set(["WON", "LOST"]);

export interface WorklistInput {
  status: string;
  source?: string | null;
  createdAt: Date;
  followUpDate: Date | null;
  score: number;
  /** Latest qualifying call to the lead's contact or note on the lead, or null. */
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
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 1) return "just now";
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

  // Only leads still at New: a rep who rang from a personal phone and moved
  // the lead on has spoken to them, even though no call was logged.
  if (l.status === "NEW") {
    const before = l.source === "PHONE_INQUIRY" ? PHONE_CALL_BEFORE_CREATE_MS : CALL_BEFORE_CREATE_MS;
    const contacted = !!l.lastContactAt && l.lastContactAt.getTime() >= l.createdAt.getTime() - before;
    if (!contacted) {
      const age = nowMs - l.createdAt.getTime();
      const fresh = age <= NEW_LEAD_WINDOW_MS;
      return {
        bucket: fresh ? "NEW_UNCALLED" : "STALE_NEW",
        rank: fresh ? RANK.NEW_UNCALLED : RANK.STALE_NEW,
        label: `New: no call logged (${age < 60_000 ? "just now" : `waiting ${waited(age)}`})`,
        urgent: fresh,
        key: l.createdAt.getTime(),
      };
    }
  }

  if (l.followUpDate) {
    const due = effectiveDue(l.followUpDate);
    const dueMs = due.getTime();
    const untimed = isUntimedFollowUp(l.followUpDate);
    const handled = !!l.lastContactAt && l.lastContactAt.getTime() >= dueMs - HANDLED_LEAD_MS;
    const startToday = istAt(istDateKeyOf(now), 0).getTime();
    const endToday = startToday + 24 * 60 * 60 * 1000;

    if (dueMs <= nowMs && !handled) {
      if (dueMs >= startToday) {
        return {
          bucket: "DUE_NOW",
          rank: RANK.DUE_NOW,
          label: untimed ? "Follow-up due today (no time set)" : `Follow-up due ${formatIstTime(l.followUpDate)}`,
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
        label: untimed ? `Today, by ${formatIstTime(due)}` : `Today ${formatIstTime(l.followUpDate)}`,
        urgent: false,
        key: dueMs,
      };
    }
    if (dueMs >= endToday) {
      return {
        bucket: "OTHER_OPEN",
        rank: RANK.OTHER_OPEN,
        label: `Next: ${formatFollowUp(l.followUpDate)}`,
        urgent: false,
        key: -l.score,
      };
    }
    // Past and handled: contact happened, but no next follow-up was set.
    return { bucket: "OTHER_OPEN", rank: RANK.OTHER_OPEN, label: "No next follow-up set", urgent: false, key: -l.score };
  }
  return { bucket: "OTHER_OPEN", rank: RANK.OTHER_OPEN, label: "No follow-up set", urgent: false, key: -l.score };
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
