// ============================================================
// End-of-day report timing (spec 7) — pure. Reminder at 18:30, due at 19:00
// (both configurable), then escalation; nothing due on a weekly off, holiday
// or approved leave; one consolidated summary to management per day.
// ============================================================

import { addWorkingMinutes, isWorkingDay, istTime, type WorkCalendar } from "./calendar";

export interface EodSettings {
  remindAt: string;
  dueAt: string;
  /** When management's daily summary goes out. */
  summaryAt: string;
  /** Working minutes after the deadline before the reporting manager is told. */
  escalateAfterWorkingMinutes: number;
}

export const EOD_DEFAULTS: EodSettings = { remindAt: "18:30", dueAt: "19:00", summaryAt: "19:30", escalateAfterWorkingMinutes: 60 };

/** Is a report due from this person on this IST day? */
export function eodDueOn(cal: WorkCalendar, dayKey: string): boolean {
  return isWorkingDay(cal, dayKey);
}

export function eodDueAt(dayKey: string, s: EodSettings): Date {
  return istTime(dayKey, s.dueAt);
}

export type EodIntent = { kind: "REMINDER" | "OVERDUE" | "ESCALATION"; ruleKey: "eod-remind" | "eod-missing" | "eod-escalate" };

/** What should have happened by `now` for one person's report for one day (deliveries are keyed, so repeats are harmless). */
export function evaluateEod(p: { dayKey: string; cal: WorkCalendar; now: Date; submitted: boolean; settings: EodSettings }): EodIntent[] {
  if (p.submitted || !eodDueOn(p.cal, p.dayKey)) return [];
  const out: EodIntent[] = [];
  const due = eodDueAt(p.dayKey, p.settings);
  const remind = istTime(p.dayKey, p.settings.remindAt);
  if (p.now >= remind && p.now < due) out.push({ kind: "REMINDER", ruleKey: "eod-remind" });
  if (p.now >= due) out.push({ kind: "OVERDUE", ruleKey: "eod-missing" });
  if (p.now >= addWorkingMinutes(p.cal, due, p.settings.escalateAfterWorkingMinutes)) out.push({ kind: "ESCALATION", ruleKey: "eod-escalate" });
  return out;
}

/** Management's summary for a day goes out once, any time from summaryAt that day until the end of the next day. */
export function summaryWindowOpen(dayKey: string, now: Date, s: EodSettings): boolean {
  return now >= istTime(dayKey, s.summaryAt) && now < new Date(istTime(dayKey, "00:00").getTime() + 2 * 86_400_000);
}

export function checkEodSettings(s: EodSettings): string | null {
  const t = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (![s.remindAt, s.dueAt, s.summaryAt].every((x) => t.test(x))) return "Times are HH:MM.";
  if (s.remindAt >= s.dueAt) return "The reminder must come before the deadline.";
  if (s.summaryAt < s.dueAt) return "Management's summary goes out after the deadline.";
  if (!Number.isInteger(s.escalateAfterWorkingMinutes) || s.escalateAfterWorkingMinutes < 0 || s.escalateAfterWorkingMinutes > 9 * 60 * 3) return "Escalation is 0 to 27 working hours after the deadline.";
  return null;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Mon 21 Dec" for "2026-12-21". */
export function dayLabel(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00Z`);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
}

/** What the system fills in (spec 7). Stored as JSON on the report at submit time. */
export interface EodSnapshot {
  dayKey: string;
  generatedAt: string;
  tasks: {
    completed: { code: string; title: string }[];
    dueToday: { code: string; title: string; status: string }[];
    overdue: { code: string; title: string; dueAt: string; reason: string | null }[];
    otherOpen: number;
  };
  /** open = not done yet; pastDue = the open ones already past their deadline (absent on reports saved before it existed). */
  checklist: { done: number; total: number; open: string[]; pastDue?: string[]; missed: string[] };
  /** candidatesContacted (Phase 4): distinct candidates the person added, moved, interviewed or offered that day — absent on reports saved before it existed. */
  recruitment: { candidatesAdded: number; interviewsCompleted: number; offersReleased: number; candidatesContacted?: number };
  employeeIssuesResolved: { code: string; title: string }[];
  attendanceCorrectionsDecided: number;
  pendingApprovals: { leave: number; attendanceCorrections: number };
  nextDay: { dayKey: string | null; tasks: { code: string; title: string; priority: string; dueAt: string }[]; checklist: string[] };
}

/** Does the snapshot show something the person must explain (overdue tasks, missed checklist items, or ones past their deadline)? Items not yet due don't count. */
export function needsExplanation(s: EodSnapshot): boolean {
  return s.tasks.overdue.length > 0 || s.checklist.missed.length > 0 || (s.checklist.pastDue ?? s.checklist.open).length > 0;
}
