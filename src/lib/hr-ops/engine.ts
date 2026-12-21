// ============================================================
// HR-ops follow-up engine — pure (spec 4.1). Given a task, the rules, the
// assignee's calendar and "now", it says what should happen: reminders,
// overdue notices, the delay-explanation demand, escalations, the daily
// follow-up, the leave hand-over prompt. The runner turns these intents into
// keyed deliveries, so evaluating the same task twice never sends twice.
// Time is always passed in; tests control the clock.
// ============================================================

import {
  addWorkingMinutes,
  istDayKey,
  isWorkingDay,
  lastWorkingMomentAtOrBefore,
  workingMinutesBetween,
  type WorkCalendar,
} from "./calendar";
import type { HrTaskStatus } from "./task-machine";

export type RuleTrigger =
  | "UNACKNOWLEDGED"
  | "BEFORE_DUE"
  | "DUE"
  | "OVERDUE_EXPLAIN"
  | "ESCALATE_MANAGER"
  | "ESCALATE_MANAGEMENT"
  | "ESCALATE_CEO"
  | "DAILY_SUMMARY"
  | "APPROVAL_DUE"
  | "APPROVAL_ESCALATE";

export type RuleUnit = "MINUTES" | "HOURS" | "WORKING_DAYS";

export interface ReminderRule {
  key: string;
  trigger: RuleTrigger;
  /** How many `unit`s. */
  amount: number;
  /** WORKING_DAYS are always working time; MINUTES/HOURS follow `workingTime`. */
  unit: RuleUnit;
  workingTime: boolean;
  active: boolean;
}

/** The spec 4.1 defaults. Management edits them; this list seeds the table. */
export const DEFAULT_RULES: (ReminderRule & { label: string })[] = [
  { key: "unacknowledged", label: "Not acknowledged within the time below → remind the assignee", trigger: "UNACKNOWLEDGED", amount: 2, unit: "HOURS", workingTime: true, active: true },
  { key: "due-24h", label: "Before the deadline (upcoming) → reminder", trigger: "BEFORE_DUE", amount: 24, unit: "HOURS", workingTime: false, active: true },
  { key: "due-2h", label: "Before the deadline (priority) → reminder", trigger: "BEFORE_DUE", amount: 2, unit: "HOURS", workingTime: false, active: true },
  { key: "due", label: "Deadline crossed → overdue notice", trigger: "DUE", amount: 0, unit: "MINUTES", workingTime: false, active: true },
  { key: "explain", label: "Overdue by the time below → delay explanation required", trigger: "OVERDUE_EXPLAIN", amount: 2, unit: "HOURS", workingTime: true, active: true },
  { key: "escalate-manager", label: "Overdue by → escalate to the reporting manager", trigger: "ESCALATE_MANAGER", amount: 1, unit: "WORKING_DAYS", workingTime: true, active: true },
  { key: "escalate-management", label: "Overdue by → escalate to management", trigger: "ESCALATE_MANAGEMENT", amount: 2, unit: "WORKING_DAYS", workingTime: true, active: true },
  { key: "escalate-ceo", label: "Overdue by → critical escalation to the CEO", trigger: "ESCALATE_CEO", amount: 3, unit: "WORKING_DAYS", workingTime: true, active: true },
  { key: "daily", label: "Until resolved → one daily follow-up in the overdue summary", trigger: "DAILY_SUMMARY", amount: 0, unit: "MINUTES", workingTime: true, active: true },
  { key: "approval-due", label: "Approval past its due time → remind the approver", trigger: "APPROVAL_DUE", amount: 0, unit: "MINUTES", workingTime: false, active: true },
  { key: "approval-escalate", label: "Approval past due by → escalate to the CEO", trigger: "APPROVAL_ESCALATE", amount: 1, unit: "WORKING_DAYS", workingTime: true, active: true },
];

/** Length of a working day on this calendar, in minutes. */
export function dayLengthMinutes(cal: WorkCalendar): number {
  const [sh, sm] = cal.workStart.split(":").map(Number);
  const [eh, em] = cal.workEnd.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}

/** A rule's threshold in minutes (working minutes when it is a working-time rule). */
export function ruleMinutes(rule: Pick<ReminderRule, "amount" | "unit">, cal: WorkCalendar): number {
  if (rule.unit === "WORKING_DAYS") return rule.amount * dayLengthMinutes(cal);
  if (rule.unit === "HOURS") return rule.amount * 60;
  return rule.amount;
}

/** Is this rule measured in working time? */
export function isWorkingRule(rule: Pick<ReminderRule, "unit" | "workingTime">): boolean {
  return rule.unit === "WORKING_DAYS" || rule.workingTime;
}

export const ESCALATION_LEVELS = ["MANAGER", "MANAGEMENT", "CEO"] as const;
export type EscalationLevel = (typeof ESCALATION_LEVELS)[number];
const LEVEL_OF: Partial<Record<RuleTrigger, EscalationLevel>> = {
  ESCALATE_MANAGER: "MANAGER",
  ESCALATE_MANAGEMENT: "MANAGEMENT",
  ESCALATE_CEO: "CEO",
};

export type Priority = "CRITICAL" | "HIGH" | "NORMAL" | "LOW";

export type Intent =
  | { kind: "REMINDER" | "OVERDUE" | "EXPLANATION"; ruleKey: string; occurrence: string; audience: "ASSIGNEE"; priority: Priority; title: string }
  | { kind: "ESCALATION"; ruleKey: string; occurrence: string; levels: EscalationLevel[]; priority: Priority; title: string }
  | { kind: "DAILY"; ruleKey: string; occurrence: string; dayKey: string }
  | { kind: "LEAVE_REASSIGN"; ruleKey: "leave"; occurrence: string; audience: "MANAGER"; priority: Priority; title: string };

export interface EngineTask {
  code: string;
  status: HrTaskStatus;
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  assignedAt: Date;
  currentDueAt: Date;
}

export interface EngineContext {
  now: Date;
  /** The assignee's calendar, with holidays and their approved leave. */
  calendar: WorkCalendar;
  /** Confirmed external-dependency periods (excluded from the overdue clock). */
  exclusions?: { startedAt: Date; endedAt: Date | null }[];
  /** An explanation exists for the current deadline. */
  explanationGiven: boolean;
}

/** Working minutes the task has been overdue, minus confirmed external-dependency time. */
export function overdueWorkingMinutes(task: Pick<EngineTask, "currentDueAt">, ctx: EngineContext): number {
  if (ctx.now <= task.currentDueAt) return 0;
  let total = workingMinutesBetween(ctx.calendar, task.currentDueAt, ctx.now);
  for (const x of ctx.exclusions ?? []) {
    const a = new Date(Math.max(x.startedAt.getTime(), task.currentDueAt.getTime()));
    const b = new Date(Math.min((x.endedAt ?? ctx.now).getTime(), ctx.now.getTime()));
    if (b > a) total -= workingMinutesBetween(ctx.calendar, a, b);
  }
  return Math.max(0, total);
}

/** Has the delay explanation become due and not been given? (spec 4.2) */
export function explanationPending(task: Pick<EngineTask, "status" | "currentDueAt">, rules: ReminderRule[], ctx: EngineContext): boolean {
  const rule = rules.find((r) => r.trigger === "OVERDUE_EXPLAIN" && r.active);
  if (!rule || ctx.explanationGiven) return false;
  if (!["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "REOPENED"].includes(task.status)) return false;
  return overdueWorkingMinutes(task, ctx) >= ruleMinutes(rule, ctx.calendar);
}

/** "in 2 hours", "within a day", "in 3 days" — never a wrong "tomorrow". */
function dueIn(minutes: number): string {
  if (minutes < 60) return `in ${minutes} minutes`;
  if (minutes < 24 * 60) return `in ${Math.round(minutes / 60)} hour${minutes < 120 ? "" : "s"}`;
  if (minutes === 24 * 60) return "within a day";
  return `in ${Math.round(minutes / 1440)} days`;
}

const ASSIGNEE_OPEN: HrTaskStatus[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "REOPENED"];

/** The first day of the leave stretch that contains `day` (for a once-per-leave prompt). */
function leaveStretchStart(cal: WorkCalendar, day: string): string {
  const leave = new Set(Array.isArray(cal.leaveDays) ? cal.leaveDays : cal.leaveDays ? [...cal.leaveDays] : []);
  let d = day;
  for (let i = 0; i < 60; i++) {
    const prev = new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    if (!leave.has(prev)) return d;
    d = prev;
  }
  return d;
}

/**
 * What the rules say should happen to this task now. Completed, cancelled and
 * submitted tasks produce nothing for the assignee (AC 15).
 */
export function evaluateTask(task: EngineTask, rules: ReminderRule[], ctx: EngineContext): Intent[] {
  if (!ASSIGNEE_OPEN.includes(task.status)) return [];
  const out: Intent[] = [];
  const active = rules.filter((r) => r.active);
  const due = task.currentDueAt;
  const dueKey = due.toISOString();
  const today = istDayKey(ctx.now);
  const leave = new Set(Array.isArray(ctx.calendar.leaveDays) ? ctx.calendar.leaveDays : ctx.calendar.leaveDays ? [...ctx.calendar.leaveDays] : []);
  const onLeave = leave.has(today);

  // On approved leave: no reminders to the assignee; urgent work goes to the manager to reassign.
  if (onLeave) {
    if (task.priority === "HIGH" || task.priority === "CRITICAL") {
      out.push({ kind: "LEAVE_REASSIGN", ruleKey: "leave", occurrence: leaveStretchStart(ctx.calendar, today), audience: "MANAGER", priority: "HIGH", title: `${task.code}: assignee on leave — reassign?` });
    }
    return out;
  }

  const beforeDue: { off: number; intent: Intent }[] = [];
  for (const r of active) {
    const off = ruleMinutes(r, ctx.calendar);
    switch (r.trigger) {
      case "UNACKNOWLEDGED":
        if (task.status === "ASSIGNED" && workingMinutesBetween(ctx.calendar, task.assignedAt, ctx.now) >= off) {
          out.push({ kind: "REMINDER", ruleKey: r.key, occurrence: task.assignedAt.toISOString(), audience: "ASSIGNEE", priority: "NORMAL", title: `Please acknowledge ${task.code}` });
        }
        break;
      case "BEFORE_DUE": {
        const target = new Date(due.getTime() - off * 60_000);
        const sendAt = lastWorkingMomentAtOrBefore(ctx.calendar, target);
        // Created after the reminder point → skip it (spec 4.1).
        if (!sendAt || sendAt < task.assignedAt) break;
        if (ctx.now >= sendAt && ctx.now < due) {
          beforeDue.push({ off, intent: { kind: "REMINDER", ruleKey: r.key, occurrence: dueKey, audience: "ASSIGNEE", priority: off <= 180 ? "HIGH" : "NORMAL", title: `${task.code} is due ${dueIn(off)}` } });
        }
        break;
      }
      case "DUE":
        if (ctx.now >= due) out.push({ kind: "OVERDUE", ruleKey: r.key, occurrence: dueKey, audience: "ASSIGNEE", priority: "HIGH", title: `${task.code} is overdue` });
        break;
      case "OVERDUE_EXPLAIN":
        if (!ctx.explanationGiven && overdueWorkingMinutes(task, ctx) >= off) {
          out.push({ kind: "EXPLANATION", ruleKey: r.key, occurrence: dueKey, audience: "ASSIGNEE", priority: "HIGH", title: `${task.code}: explain the delay` });
        }
        break;
      case "DAILY_SUMMARY":
        if (ctx.now > due && isWorkingDay(ctx.calendar, today)) out.push({ kind: "DAILY", ruleKey: r.key, occurrence: `${dueKey}:${today}`, dayKey: today });
        break;
      default:
        break;
    }
  }

  // Two pre-deadline reminders landing in the same window (e.g. both moved to
  // Saturday evening before a Monday-morning deadline): send only the nearer one.
  if (beforeDue.length) out.push(beforeDue.sort((x, y) => x.off - y.off)[0].intent);

  // Escalation: every level reached, as one intent; the runner resolves people
  // and sends each person one message at the highest level they hold (spec 1.3).
  const om = overdueWorkingMinutes(task, ctx);
  const reached = active
    .filter((r) => LEVEL_OF[r.trigger] && om >= ruleMinutes(r, ctx.calendar))
    .map((r) => LEVEL_OF[r.trigger]!)
    .sort((a, b) => ESCALATION_LEVELS.indexOf(a) - ESCALATION_LEVELS.indexOf(b));
  if (reached.length) {
    const top = reached[reached.length - 1];
    out.push({
      kind: "ESCALATION",
      ruleKey: `escalate-${top.toLowerCase()}`,
      occurrence: dueKey,
      levels: Array.from(new Set(reached)),
      priority: top === "CEO" ? "CRITICAL" : "HIGH",
      title: top === "CEO" ? `Critical: ${task.code} overdue 3+ working days` : `${task.code} is overdue — escalated`,
    });
  }
  return out;
}

/**
 * Who gets an escalation message: resolve every level reached, remove
 * duplicates, and give each person ONE message at the highest level they hold
 * (spec 1.3, AC 4). A person is messaged again only when their highest
 * reached level goes up (e.g. a manager who is also the CEO hears at day 1 as
 * manager and at day 3 as CEO, never twice for the same level).
 */
export function escalationRecipients(
  levels: EscalationLevel[],
  peopleByLevel: Partial<Record<EscalationLevel, string[]>>,
  opts: { exclude?: (string | null | undefined)[]; alreadyAt?: ReadonlyMap<string, EscalationLevel> } = {},
): { userId: string; level: EscalationLevel }[] {
  const exclude = new Set(opts.exclude?.filter(Boolean) as string[]);
  const best = new Map<string, EscalationLevel>();
  for (const level of levels) {
    for (const u of peopleByLevel[level] ?? []) {
      if (exclude.has(u)) continue;
      const cur = best.get(u);
      if (!cur || ESCALATION_LEVELS.indexOf(level) > ESCALATION_LEVELS.indexOf(cur)) best.set(u, level);
    }
  }
  const out: { userId: string; level: EscalationLevel }[] = [];
  for (const [userId, level] of best) {
    const prev = opts.alreadyAt?.get(userId);
    if (prev && ESCALATION_LEVELS.indexOf(prev) >= ESCALATION_LEVELS.indexOf(level)) continue;
    out.push({ userId, level });
  }
  return out;
}

/** When an approval (extension decision, verification) is due, and whether it is late enough to escalate. */
export function evaluateApproval(
  item: { dueAt: Date },
  rules: ReminderRule[],
  ctx: { now: Date; calendar: WorkCalendar },
): { remind: boolean; escalate: boolean } {
  const due = rules.find((r) => r.trigger === "APPROVAL_DUE" && r.active);
  const esc = rules.find((r) => r.trigger === "APPROVAL_ESCALATE" && r.active);
  const remind = !!due && ctx.now.getTime() >= item.dueAt.getTime() + ruleMinutes(due, ctx.calendar) * 60_000;
  const escalate = !!esc && ctx.now > item.dueAt && workingMinutesBetween(ctx.calendar, item.dueAt, ctx.now) >= ruleMinutes(esc, ctx.calendar);
  return { remind, escalate };
}

/** The next moment a held message may go out (start of the next working window). */
export function nextSendWindow(cal: WorkCalendar, at: Date): Date {
  return addWorkingMinutes(cal, at, 0);
}
