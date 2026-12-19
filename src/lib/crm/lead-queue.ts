import { effectiveDue, formatIstDate, formatIstTime, istAt, istClock, istDateKeyOf, isUntimedFollowUp } from "@/lib/crm/follow-up-time";
import { DEFAULT_LEAD_RULES, isGoodFit, staleSince, type LeadRuleSet } from "@/lib/crm/lead-rules";
import { worklistItem, type WorklistInput } from "@/lib/crm/lead-worklist";

// ============================================================
// The Leads page as one prioritised queue.
// ------------------------------------------------------------
// Every open lead is in exactly ONE group, and the list order, the group
// headings, the quick filters, their counts and the export all read that same
// answer. The old page counted "overdue" one way in the top strip and another
// way in the list, so the two never matched.
//
// Order (owner brief, 18 Dec 2026):
//   NEW       nobody has contacted them yet; newest first, because the call
//             that can still be made within 5 minutes is worth the most
//   OVERDUE   follow-up missed in the last 30 days; most recent first
//   TODAY     follow-up due today; earliest first
//   NO_STEP   open, but nothing planned next; best score first
//   UPCOMING  follow-up on a later day; soonest first
//   BACKLOG   follow-up missed more than 30 days ago
//   CLOSED    won or lost
//
// "Contacted" and "handled" are decided by lead-worklist.ts, unchanged.
// Display only: nothing here writes to a lead. Pure and safe in the browser.
// ============================================================

/** Times are India time. Display only: alerts and points still use their own 15 minutes. */
export const QUEUE_RULES = {
  /** A new lead should be called within this many working minutes. */
  firstCallMinutes: 5,
  workStartHour: 9,
  workEndHour: 19,
  /** A follow-up missed longer ago than this is old backlog, not today's work. */
  backlogAfterDays: 30,
  hotScore: 70,
} as const;

export const QUEUE_GROUPS = ["NEW", "OVERDUE", "TODAY", "NO_STEP", "UPCOMING", "BACKLOG", "CLOSED"] as const;
export type QueueGroup = (typeof QUEUE_GROUPS)[number];

export const QUEUE_GROUP_LABEL: Record<QueueGroup, string> = {
  NEW: "New, not contacted",
  OVERDUE: "Follow-up overdue",
  TODAY: "Due today",
  NO_STEP: "No next step",
  UPCOMING: "Coming up",
  BACKLOG: "Old backlog (over 30 days late)",
  CLOSED: "Won or lost",
};

/** Quick filters: the `show` key in the address. */
export const QUEUE_VIEWS = [
  "uncontacted", "overdue", "today", "visits", "hot", "fit", "stale", "nostep", "backlog",
  // Opened by a number on the manager strip; no button of their own.
  "replied", "visited", "wonmonth",
] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];
/** The ones with a button above the list. The rest show as a chip only while on. */
export const QUEUE_CHIPS: readonly QueueView[] = QUEUE_VIEWS.slice(0, 9);

export const QUEUE_VIEW_LABEL: Record<QueueView, string> = {
  uncontacted: "Uncontacted",
  overdue: "Overdue",
  today: "Due today",
  visits: "Site visits",
  hot: "Hot",
  fit: "Good fit",
  stale: "Stale",
  nostep: "No next step",
  backlog: "Old backlog",
  replied: "Replied to",
  visited: "Site visit booked or done",
  wonmonth: "Won this month",
};

export function isQueueView(v: unknown): v is QueueView {
  return typeof v === "string" && (QUEUE_VIEWS as readonly string[]).includes(v);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

/**
 * `from` plus working minutes. A lead that arrives at 11 PM is due a few
 * minutes after the office opens, not in the middle of the night.
 */
export function addWorkingMinutes(from: Date, minutes: number): Date {
  const { workStartHour, workEndHour } = QUEUE_RULES;
  let at = from;
  const { hour } = istClock(from);
  if (hour < workStartHour) at = istAt(istDateKeyOf(from), workStartHour);
  else if (hour >= workEndHour) at = istAt(istDateKeyOf(from, 1), workStartHour);

  let left = minutes * MIN_MS;
  for (;;) {
    const close = istAt(istDateKeyOf(at), workEndHour).getTime();
    const room = close - at.getTime();
    if (left <= room) return new Date(at.getTime() + left);
    left -= room;
    at = istAt(istDateKeyOf(at, 1), workStartHour);
  }
}

export interface QueueAction {
  /** What to do, in two or three words. */
  verb: string;
  /** When, in words. Empty for a new lead: the running timer says it. */
  when: string;
  /** late = act now, past due; now = due today; calm = nothing pressing. */
  tone: "late" | "now" | "calm";
  /** ISO time this is due, or null. */
  dueAt: string | null;
}

export interface QueueInput extends WorklistInput {
  lastTouchedAt: Date | null;
  /** A site visit still to come. */
  hasVisit: boolean;
  /** Any site visit that was not cancelled, past ones too. */
  everVisited?: boolean;
  eventDate?: Date | null;
  guestCount?: number | null;
  /** The property the lead is about, for that property's guest rule. */
  venueId?: string | null;
  firstRespondedAt?: Date | null;
  wonAt?: Date | null;
}

export interface QueueItem {
  group: QueueGroup;
  action: QueueAction | null;
  /** Sort position inside the group. */
  key: [number, number];
  views: QueueView[];
  /** When it last had attention, if that is too long ago. */
  staleSince: Date | null;
  goodFit: boolean;
}

export function queueItem(l: QueueInput, now: Date = new Date(), rules: LeadRuleSet = DEFAULT_LEAD_RULES): QueueItem {
  const w = worklistItem(l, now);
  const closed = w.bucket === "CLOSED";
  const { group, action, key } = place(l, w, now);
  const stale = staleSince(l, rules, now);
  const goodFit = isGoodFit(l, rules, now);

  const views: QueueView[] = [];
  if (!closed) {
    if (group === "NEW" || !l.lastTouchedAt) views.push("uncontacted");
    if (group === "OVERDUE") views.push("overdue");
    if (group === "TODAY") views.push("today");
    if (l.hasVisit) views.push("visits");
    if (l.status === "QUALIFIED" || l.score >= QUEUE_RULES.hotScore) views.push("hot");
    if (group === "NO_STEP") views.push("nostep");
    if (group === "BACKLOG") views.push("backlog");
    if (goodFit) views.push("fit");
    if (stale) views.push("stale");
  }
  if (l.firstRespondedAt) views.push("replied");
  if (l.everVisited) views.push("visited");
  if (l.status === "WON" && l.wonAt && istDateKeyOf(l.wonAt).slice(0, 7) === istDateKeyOf(now).slice(0, 7)) views.push("wonmonth");
  return { group, action, key, views, staleSince: stale, goodFit };
}

function place(
  l: QueueInput,
  w: ReturnType<typeof worklistItem>,
  now: Date,
): Pick<QueueItem, "group" | "action" | "key"> {
  if (w.bucket === "CLOSED") return { group: "CLOSED", action: null, key: [0, w.key] };

  if (w.bucket === "NEW_UNCALLED" || w.bucket === "STALE_NEW") {
    const due = addWorkingMinutes(l.createdAt, QUEUE_RULES.firstCallMinutes);
    return {
      group: "NEW",
      action: { verb: "Call now", when: "", tone: now > due ? "late" : "now", dueAt: due.toISOString() },
      key: [0, -l.createdAt.getTime()],
    };
  }

  const due = l.followUpDate ? effectiveDue(l.followUpDate) : null;

  if (w.bucket === "DUE_NOW" || w.bucket === "LATER_TODAY") {
    const untimed = isUntimedFollowUp(l.followUpDate!);
    return {
      group: "TODAY",
      action: {
        verb: "Follow up",
        when: untimed ? `today, by ${formatIstTime(due!)}` : `today, ${formatIstTime(l.followUpDate!)}`,
        tone: w.bucket === "DUE_NOW" ? "late" : "now",
        dueAt: due!.toISOString(),
      },
      key: [0, due!.getTime()],
    };
  }

  if (w.bucket === "OVERDUE") {
    const late = now.getTime() - due!.getTime();
    const days = Math.max(1, calendarDaysBetween(due!, now));
    return {
      group: late > QUEUE_RULES.backlogAfterDays * DAY_MS ? "BACKLOG" : "OVERDUE",
      action: {
        verb: "Follow up",
        when: `${days} day${days === 1 ? "" : "s"} late (${formatIstDate(due!)})`,
        tone: "late",
        dueAt: due!.toISOString(),
      },
      key: [0, -due!.getTime()],
    };
  }

  // OTHER_OPEN: a later follow-up, or nothing planned.
  if (due && due > now) {
    const untimed = isUntimedFollowUp(l.followUpDate!);
    return {
      group: "UPCOMING",
      action: {
        verb: "Follow up",
        when: untimed ? formatIstDate(l.followUpDate!) : `${formatIstDate(l.followUpDate!)}, ${formatIstTime(l.followUpDate!)}`,
        tone: "calm",
        dueAt: due.toISOString(),
      },
      key: [0, due.getTime()],
    };
  }
  return {
    group: "NO_STEP",
    action: { verb: "Set a next step", when: "nothing planned", tone: "now", dueAt: null },
    key: [0, -l.score],
  };
}

/** Whole days on India's calendar: 11 PM to 9 AM the next morning is 1. */
function calendarDaysBetween(a: Date, b: Date): number {
  return Math.round((istAt(istDateKeyOf(b), 0).getTime() - istAt(istDateKeyOf(a), 0).getTime()) / DAY_MS);
}

export function compareQueue(a: QueueItem, b: QueueItem): number {
  return (
    QUEUE_GROUPS.indexOf(a.group) - QUEUE_GROUPS.indexOf(b.group) ||
    a.key[0] - b.key[0] ||
    a.key[1] - b.key[1]
  );
}

/** "just now", "14 min", "3 h", "8 d". */
export function shortSpan(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / MIN_MS);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

export interface ResponseClock {
  text: string;
  late: boolean;
}

/** The running timer on a new lead. `dueAt` is when its first call was due. */
export function responseClock(createdAt: Date, dueAt: Date, now: Date): ResponseClock {
  const waiting = now.getTime() - createdAt.getTime();
  const span = waiting < MIN_MS ? "just in" : `waiting ${shortSpan(waiting)}`;
  if (now > dueAt) return { text: `${span}, late`, late: true };
  const left = dueAt.getTime() - now.getTime();
  // More than the target still to go means it arrived outside working hours.
  if (left > QUEUE_RULES.firstCallMinutes * MIN_MS) {
    return { text: `by ${formatIstTime(dueAt)} (after hours)`, late: false };
  }
  return { text: `${span}, ${Math.max(1, Math.ceil(left / MIN_MS))} min left`, late: false };
}
