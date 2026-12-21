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

export interface ReminderRule {
  key: string;
  trigger: RuleTrigger;
  /** Minutes. With workingTime, a multiple of 1440 means that many whole working days. */
  offsetMinutes: number;
  workingTime: boolean;
  active: boolean;
}

/** The spec 4.1 defaults. Management edits them; this list seeds the table. */
export const DEFAULT_RULES: (ReminderRule & { label: string })[] = [
  { key: "unacknowledged", label: "Not acknowledged within 2 working hours → remind the assignee", trigger: "UNACKNOWLEDGED", offsetMinutes: 120, workingTime: true, active: true },
  { key: "due-24h", label: "24 hours before the deadline → upcoming-deadline reminder", trigger: "BEFORE_DUE", offsetMinutes: 24 * 60, workingTime: false, active: true },
  { key: "due-2h", label: "2 hours before the deadline → priority reminder", trigger: "BEFORE_DUE", offsetMinutes: 120, workingTime: false, active: true },
  { key: "due", label: "Deadline crossed → overdue notice", trigger: "DUE", offsetMinutes: 0, workingTime: false, active: true },
  { key: "explain", label: "2 working hours overdue → delay explanation required", trigger: "OVERDUE_EXPLAIN", offsetMinutes: 120, workingTime: true, active: true },
  { key: "escalate-manager", label: "1 working day overdue → escalate to the reporting manager", trigger: "ESCALATE_MANAGER", offsetMinutes: 1440, workingTime: true, active: true },
  { key: "escalate-management", label: "2 working days overdue → escalate to management", trigger: "ESCALATE_MANAGEMENT", offsetMinutes: 2880, workingTime: true, active: true },
  { key: "escalate-ceo", label: "3 working days overdue → critical escalation to the CEO", trigger: "ESCALATE_CEO", offsetMinutes: 4320, workingTime: true, active: true },
  { key: "daily", label: "Until resolved → one daily follow-up in the overdue summary", trigger: "DAILY_SUMMARY", offsetMinutes: 0, workingTime: true, active: true },
  { key: "approval-due", label: "Approval past its due time → remind the approver", trigger: "APPROVAL_DUE", offsetMinutes: 0, workingTime: false, active: true },
  { key: "approval-escalate", label: "Approval 1 working day past due → escalate to the CEO", trigger: "APPROVAL_ESCALATE", offsetMinutes: 1440, workingTime: true, active: true },
];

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

/** A rule offset as working minutes: whole days (multiples of 1440) become that many working days. */
export function workingOffset(rule: Pick<ReminderRule, "offsetMinutes" | "workingTime">, cal: WorkCalendar): number {
  if (!rule.workingTime || rule.offsetMinutes === 0 || rule.offsetMinutes % 1440 !== 0) return rule.offsetMinutes;
  const [sh, sm] = cal.workStart.split(":").map(Number);
  const [eh, em] = cal.workEnd.split(":").map(Number);
  return (rule.offsetMinutes / 1440) * (eh * 60 + em - (sh * 60 + sm));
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
  return overdueWorkingMinutes(task, ctx) >= workingOffset(rule, ctx.calendar);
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

  for (const r of active) {
    const off = workingOffset(r, ctx.calendar);
    switch (r.trigger) {
      case "UNACKNOWLEDGED":
        if (task.status === "ASSIGNED" && workingMinutesBetween(ctx.calendar, task.assignedAt, ctx.now) >= off) {
          out.push({ kind: "REMINDER", ruleKey: r.key, occurrence: task.assignedAt.toISOString(), audience: "ASSIGNEE", priority: "NORMAL", title: `Please acknowledge ${task.code}` });
        }
        break;
      case "BEFORE_DUE": {
        const target = new Date(due.getTime() - r.offsetMinutes * 60_000);
        const sendAt = lastWorkingMomentAtOrBefore(ctx.calendar, target);
        // Created after the reminder point → skip it (spec 4.1).
        if (!sendAt || sendAt < task.assignedAt) break;
        if (ctx.now >= sendAt && ctx.now < due) {
          out.push({ kind: "REMINDER", ruleKey: r.key, occurrence: dueKey, audience: "ASSIGNEE", priority: r.offsetMinutes <= 180 ? "HIGH" : "NORMAL", title: `${task.code} is due ${r.offsetMinutes <= 180 ? "soon" : "tomorrow"}` });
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

  // Escalation: every level reached, as one intent; the runner resolves people
  // and sends each person one message at the highest level they hold (spec 1.3).
  const om = overdueWorkingMinutes(task, ctx);
  const reached = active
    .filter((r) => LEVEL_OF[r.trigger] && om >= workingOffset(r, ctx.calendar))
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
  const remind = !!due && ctx.now.getTime() >= item.dueAt.getTime() + due.offsetMinutes * 60_000;
  const escalate = !!esc && ctx.now > item.dueAt && workingMinutesBetween(ctx.calendar, item.dueAt, ctx.now) >= workingOffset(esc, ctx.calendar);
  return { remind, escalate };
}

/** The next moment a held message may go out (start of the next working window). */
export function nextSendWindow(cal: WorkCalendar, at: Date): Date {
  return addWorkingMinutes(cal, at, 0);
}
