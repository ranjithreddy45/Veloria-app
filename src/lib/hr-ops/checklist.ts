// ============================================================
// Recurring checklists and recurring tasks (spec 5, 3.4) — pure rules.
// Periods, deadlines on the owner's calendar, when an item is generated,
// what "on time" means, the auto-complete rules and the spec 5.2 seeds.
// No database access: src/lib/hr-ops/server/checklists.ts feeds it.
// ============================================================

import { isWorkingDay, istTime, shiftDayKey, weekdayOf, workingWindow, type WorkCalendar } from "./calendar";

export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY";
export type ChecklistStatus = "OPEN" | "DONE" | "AUTO_DONE" | "LATE_DONE" | "MISSED";
export type Verification = "AUTO" | "EVIDENCE" | "VERIFIER";
export type EvidenceRule = "NONE" | "NOTE" | "FILE";

export interface Period {
  key: string;
  /** First and last IST day of the period (inclusive). */
  firstDay: string;
  lastDay: string;
  /** The instant the period ends (00:00 IST the day after lastDay). */
  endsAt: Date;
}

/** ISO-8601 week of an IST day: "2026-W52" (weeks start on Monday). */
export function isoWeekKey(dayKey: string): string {
  const wd = weekdayOf(dayKey) || 7; // 1 = Mon … 7 = Sun
  const thursday = shiftDayKey(dayKey, 4 - wd);
  const year = Number(thursday.slice(0, 4));
  const jan1 = `${year}-01-01`;
  const days = Math.round((Date.parse(`${thursday}T00:00:00Z`) - Date.parse(`${jan1}T00:00:00Z`)) / 86_400_000);
  return `${year}-W${String(Math.floor(days / 7) + 1).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The period of this frequency that contains the IST day. */
export function periodOf(freq: Frequency, dayKey: string): Period {
  let firstDay: string;
  let lastDay: string;
  let key: string;
  if (freq === "DAILY") {
    firstDay = lastDay = key = dayKey;
  } else if (freq === "WEEKLY") {
    const wd = weekdayOf(dayKey) || 7;
    firstDay = shiftDayKey(dayKey, 1 - wd);
    lastDay = shiftDayKey(firstDay, 6);
    key = isoWeekKey(dayKey);
  } else {
    const [y, m] = [Number(dayKey.slice(0, 4)), Number(dayKey.slice(5, 7))];
    key = dayKey.slice(0, 7);
    firstDay = `${key}-01`;
    lastDay = `${key}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
  }
  return { key, firstDay, lastDay, endsAt: istTime(shiftDayKey(lastDay, 1), "00:00") };
}

export interface DueRule {
  frequency: Frequency;
  /** WEEKLY: 1 = Monday … 7 = Sunday; MONTHLY: 1–28. Null = the period's last working day. */
  dueDay: number | null;
  /** "HH:MM" IST; null = the end of the owner's working day. */
  dueTime: string | null;
}

function daysOf(p: Period): string[] {
  const out: string[] = [];
  for (let d = p.firstDay; d <= p.lastDay; d = shiftDayKey(d, 1)) out.push(d);
  return out;
}

/**
 * When an item is due in a period, on the owner's calendar. The nominal day
 * (dueDay, or the last day) moves to the nearest earlier working day in the
 * period — or, if there is none before it, the next one after. Null when the
 * owner has no working day in the period at all (weekly off, holidays, leave):
 * nothing is due then (spec 5.1, 7).
 */
export function dueAtIn(rule: DueRule, p: Period, cal: WorkCalendar): Date | null {
  const days = daysOf(p);
  let nominal: string;
  if (rule.frequency === "DAILY" || rule.dueDay == null) nominal = p.lastDay;
  else if (rule.frequency === "WEEKLY") nominal = shiftDayKey(p.firstDay, Math.min(7, Math.max(1, rule.dueDay)) - 1);
  else nominal = `${p.key}-${String(Math.min(28, Math.max(1, rule.dueDay))).padStart(2, "0")}`;
  const i = days.indexOf(nominal);
  const candidates = [...days.slice(0, i + 1).reverse(), ...days.slice(i + 1)];
  const day = candidates.find((d) => isWorkingDay(cal, d));
  if (!day) return null;
  if (rule.dueTime) return istTime(day, rule.dueTime);
  return workingWindow(cal, day)!.end;
}

/**
 * Should the item for the period containing `now` be generated now?
 * Daily items exist only on the owner's working days (spec 5.1). An item is
 * never created already late — if the deadline has passed by the time the job
 * first sees the period (the module was just switched on, or the owner was on
 * leave on the due day), that period is skipped.
 */
export function shouldGenerate(rule: DueRule, todayKey: string, cal: WorkCalendar, now: Date): { period: Period; dueAt: Date } | null {
  if (rule.frequency === "DAILY" && !isWorkingDay(cal, todayKey)) return null;
  const period = periodOf(rule.frequency, todayKey);
  const dueAt = dueAtIn(rule, period, cal);
  if (!dueAt || dueAt <= now) return null;
  return { period, dueAt };
}

/** The status an item takes when completed at `at` (the DB applies the same rule to its own clock). */
export function completionStatus(dueAt: Date, at: Date, auto: boolean): ChecklistStatus {
  if (at > dueAt) return "LATE_DONE";
  return auto ? "AUTO_DONE" : "DONE";
}

export const CHECKLIST_STATUS_LABEL: Record<ChecklistStatus, string> = {
  OPEN: "Open",
  DONE: "Done",
  AUTO_DONE: "Done (automatic)",
  LATE_DONE: "Done late",
  MISSED: "Missed",
};

export function isClosed(s: ChecklistStatus): boolean {
  return s === "DONE" || s === "AUTO_DONE" || s === "LATE_DONE";
}

// ------------------------------------------------------------
// Auto-complete rules (spec 5.1: "wherever the data proves it")
// ------------------------------------------------------------
export interface AutoFacts {
  /** Leave applications in the company still pending beyond the limit. */
  leavePendingBeyondLimit: number;
  /** Attendance regularisation requests in the company pending beyond the limit. */
  regularizationsPendingBeyondLimit: number;
  /** The owner has submitted the end-of-day report for the item's day. */
  eodSubmitted: boolean;
  /** The owner's overdue HR tasks still waiting for a delay explanation. */
  explanationsPending: number;
  /** The limit used, in hours. */
  pendingLimitHours: number;
}

export interface AutoRule {
  label: string;
  check: (f: AutoFacts) => { done: boolean; detail: string };
  /**
   * A "nothing waiting right now" rule: true at midnight proves nothing about the day, so it is judged only
   * in the final hour before the item's deadline (or after it, as late). Only a rule tied to the item's own
   * record (the day's report) is judged at any time — and only that one can close a missed item late.
   */
  judgeNearDeadline: boolean;
}

/** How long before the deadline a "nothing waiting" rule starts being judged. */
export const AUTO_JUDGE_WINDOW_MS = 60 * 60_000;

/** May the system complete this AUTO item now? */
export function autoMayComplete(rule: AutoRule, item: { status: string; dueAt: Date }, now: Date): boolean {
  if (item.status === "MISSED") return !rule.judgeNearDeadline;
  return !rule.judgeNearDeadline || now.getTime() >= item.dueAt.getTime() - AUTO_JUDGE_WINDOW_MS;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const AUTO_RULES: Record<string, AutoRule> = {
  "leave-applications": {
    label: "No leave application pending beyond the limit",
    judgeNearDeadline: true,
    check: (f) => ({
      done: f.leavePendingBeyondLimit === 0,
      detail: f.leavePendingBeyondLimit === 0 ? `No leave application waiting more than ${f.pendingLimitHours} h` : `${plural(f.leavePendingBeyondLimit, "leave application")} waiting more than ${f.pendingLimitHours} h`,
    }),
  },
  "attendance-regularizations": {
    label: "No attendance correction pending beyond the limit",
    judgeNearDeadline: true,
    check: (f) => ({
      done: f.regularizationsPendingBeyondLimit === 0,
      detail: f.regularizationsPendingBeyondLimit === 0 ? `No attendance correction waiting more than ${f.pendingLimitHours} h` : `${plural(f.regularizationsPendingBeyondLimit, "attendance correction")} waiting more than ${f.pendingLimitHours} h`,
    }),
  },
  "eod-submitted": {
    label: "End-of-day report submitted",
    judgeNearDeadline: false,
    check: (f) => ({ done: f.eodSubmitted, detail: f.eodSubmitted ? "Report submitted" : "Report not submitted yet" }),
  },
  "delay-explanations": {
    label: "Every overdue task explained",
    judgeNearDeadline: true,
    check: (f) => ({
      done: f.explanationsPending === 0,
      detail: f.explanationsPending === 0 ? "No overdue task waiting for an explanation" : `${plural(f.explanationsPending, "overdue task")} waiting for an explanation`,
    }),
  },
};

/** Validation shared by the template editor and the seeds. Returns an error message or null. */
export function checkItemDefinition(i: { title: string; frequency: Frequency; completionCriteria: string; verification: Verification; autoRuleKey: string | null; evidenceRule: EvidenceRule; dueDay: number | null; dueTime: string | null }): string | null {
  if (i.title.trim().length < 3) return "Give the item a title.";
  if (i.completionCriteria.trim().length < 5) return "Say what counts as done (completion criteria).";
  if (i.verification === "AUTO" && (!i.autoRuleKey || !AUTO_RULES[i.autoRuleKey])) return "An automatic item needs a data rule.";
  if (i.verification !== "AUTO" && i.autoRuleKey) return "Only automatic items have a data rule.";
  if (i.verification === "EVIDENCE" && i.evidenceRule === "NONE") return "Proof is the verification here — ask for a note or a file.";
  if (i.frequency === "DAILY" && i.dueDay != null) return "A daily item has no due day.";
  if (i.frequency === "WEEKLY" && i.dueDay != null && (i.dueDay < 1 || i.dueDay > 7)) return "Weekly due day is 1 (Monday) to 7 (Sunday).";
  if (i.frequency === "MONTHLY" && i.dueDay != null && (i.dueDay < 1 || i.dueDay > 28)) return "Monthly due day is 1 to 28.";
  if (i.dueTime != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(i.dueTime)) return "Due time is HH:MM.";
  return null;
}

// ------------------------------------------------------------
// Spec 5.2 seeds
// ------------------------------------------------------------
export interface SeedItem {
  key: string;
  title: string;
  frequency: Frequency;
  completionCriteria: string;
  verification: Verification;
  autoRuleKey?: string;
  evidenceRule: EvidenceRule;
  dueDay?: number;
  dueTime?: string;
}
export interface SeedTemplate {
  key: string;
  name: string;
  active: boolean;
  items: SeedItem[];
}

const note = (key: string, title: string, frequency: Frequency, completionCriteria: string, extra: Partial<SeedItem> = {}): SeedItem => ({ key, title, frequency, completionCriteria, verification: "EVIDENCE", evidenceRule: "NOTE", ...extra });
const auto = (key: string, title: string, autoRuleKey: string, completionCriteria: string): SeedItem => ({ key, title, frequency: "DAILY", completionCriteria, verification: "AUTO", autoRuleKey, evidenceRule: "NONE" });

export const SEED_TEMPLATES: SeedTemplate[] = [
  {
    key: "hr-daily",
    name: "HR daily",
    active: true,
    items: [
      note("d-attendance", "Review attendance", "DAILY", "Today's attendance checked for every company; one line on what was found."),
      note("d-late-absent", "Review late arrivals and unauthorised absences", "DAILY", "Late arrivals and unauthorised absences listed and followed up."),
      auto("d-discrepancies", "Follow up attendance discrepancies", "attendance-regularizations", "No attendance correction request waiting beyond the limit."),
      auto("d-leave", "Review leave applications", "leave-applications", "No leave application waiting beyond the limit."),
      note("d-requirements", "Review pending recruitment requirements", "DAILY", "Open requirements reviewed; blockers noted."),
      note("d-sourcing", "Source and shortlist candidates", "DAILY", "Candidates sourced and shortlisted today, with numbers."),
      note("d-interviews", "Conduct or coordinate interviews", "DAILY", "Today's interviews held or rescheduled with a reason."),
      note("d-shortlisted", "Follow up shortlisted candidates", "DAILY", "Every shortlisted candidate contacted or a next step set."),
      note("d-joiners", "Follow up upcoming joiners", "DAILY", "Every upcoming joiner contacted; joining dates confirmed."),
      note("d-grievances", "Review grievances", "DAILY", "Open grievances reviewed; next steps set."),
      note("d-onboarding-docs", "Follow up onboarding documents", "DAILY", "Missing onboarding documents chased."),
      note("d-exits", "Review pending exits and handovers", "DAILY", "Pending exits and handovers reviewed."),
      note("d-crm", "Update CRM records", "DAILY", "Today's changes entered in the CRM."),
      auto("d-overdue", "Review overdue responsibilities", "delay-explanations", "Every overdue HR task has its delay explained."),
      { ...auto("d-eod", "Submit the end-of-day report", "eod-submitted", "The end-of-day report is submitted."), dueTime: "19:00" },
    ],
  },
  {
    key: "hr-weekly",
    name: "HR weekly",
    active: true,
    items: [
      note("w-manpower", "Department-wise manpower requirements", "WEEKLY", "Requirements per department confirmed with each head."),
      note("w-pipeline", "Recruitment pipeline", "WEEKLY", "Pipeline reviewed position by position."),
      note("w-pending-hiring", "Pending hiring requirements", "WEEKLY", "Every pending requirement has an owner and date."),
      note("w-conversion", "Interview and offer conversion", "WEEKLY", "Interview-to-offer and offer-to-join numbers for the week."),
      note("w-new-employees", "New-employee performance follow-up", "WEEKLY", "Each new employee's manager asked for feedback."),
      note("w-probation", "Probation review", "WEEKLY", "Probations ending soon listed with review dates."),
      note("w-attendance", "Attendance analysis", "WEEKLY", "Week's attendance patterns summarised."),
      note("w-grievance", "Grievance review", "WEEKLY", "Open grievances reviewed with ages."),
      note("w-documents", "Pending documentation", "WEEKLY", "Missing documents listed per employee."),
      note("w-head-feedback", "Department-head feedback", "WEEKLY", "Feedback collected from department heads."),
      note("w-attrition", "Attrition and retention", "WEEKLY", "Resignations and at-risk employees reviewed."),
      note("w-compliance", "HR compliance", "WEEKLY", "Compliance items for the week checked."),
      note("w-mgmt-report", "Weekly management report", "WEEKLY", "Report sent to management.", { evidenceRule: "FILE" }),
    ],
  },
  {
    key: "hr-monthly",
    name: "HR monthly",
    active: true,
    items: [
      { key: "m-payroll", title: "Payroll preparation and verification", frequency: "MONTHLY", completionCriteria: "Payroll prepared and checked against attendance and changes.", verification: "VERIFIER", evidenceRule: "NOTE" },
      note("m-attendance-recon", "Attendance reconciliation", "MONTHLY", "Month's attendance reconciled with the muster."),
      note("m-leave-recon", "Leave balance reconciliation", "MONTHLY", "Leave balances reconciled."),
      note("m-statutory", "Statutory compliance tracking", "MONTHLY", "Every statutory item for the month tracked with status."),
      note("m-performance", "Performance reviews", "MONTHLY", "Reviews due this month done or scheduled."),
      note("m-confirmations", "Probation confirmations", "MONTHLY", "Confirmations due this month issued or deferred with a reason."),
      note("m-onboarding-exit", "Onboarding and exit analysis", "MONTHLY", "Joiners and leavers analysed."),
      note("m-recruitment-cost", "Recruitment cost analysis", "MONTHLY", "Cost per hire and spend by source."),
      note("m-attrition", "Attrition analysis", "MONTHLY", "Monthly attrition by department."),
      note("m-manpower-cost", "Department-wise manpower cost", "MONTHLY", "Manpower cost per department."),
      note("m-engagement", "Engagement activities", "MONTHLY", "Engagement activities held or planned."),
      note("m-policy", "Policy compliance", "MONTHLY", "Policy exceptions reviewed."),
      note("m-performance-report", "Monthly HR performance report", "MONTHLY", "Report sent to management.", { evidenceRule: "FILE" }),
      note("m-planning", "Recruitment and manpower planning", "MONTHLY", "Next month's hiring plan agreed."),
    ],
  },
  {
    key: "hr-scorecard",
    name: "Scorecard essentials",
    active: true,
    items: [
      note("s-personnel-file", "Complete personnel file for every joiner within 7 days", "WEEKLY", "Every employee who joined more than 7 days ago has a complete personnel file; list any gaps."),
      note("s-bench", "Standby bench of 3 pre-screened candidates per repeat role", "WEEKLY", "For each repeat role, 3 pre-screened candidates are ready; list the roles short of 3."),
      note("s-statutory-calendar", "Statutory due dates filed with proof (PF, ESI, Professional Tax, Labour Welfare Fund, Shops & Establishments)", "MONTHLY", "Each filing due this month paid or filed on time, with proof attached.", { evidenceRule: "FILE", dueDay: 15 }),
      { key: "s-payroll-inputs", title: "Payroll inputs submitted by cut-off", frequency: "MONTHLY", completionCriteria: "Attendance, leave, joiners, exits and changes sent to payroll by the cut-off.", verification: "VERIFIER", evidenceRule: "NOTE", dueDay: 25 },
      note("s-kra", "Scored monthly KRA collected for every employee by the 5th", "MONTHLY", "Every employee has a scored KRA for last month; list any missing.", { dueDay: 5 }),
      note("s-exit-interviews", "Exit interview for every resignation", "WEEKLY", "Every resignation this week has an exit interview recorded."),
      note("s-hiring-tracker", "Weekly hiring tracker by Monday 10:00", "WEEKLY", "Hiring tracker shared with management.", { evidenceRule: "FILE", dueDay: 1, dueTime: "10:00" }),
      note("s-monthly-report", "Monthly HR report by the 5th", "MONTHLY", "Last month's HR report sent to management.", { evidenceRule: "FILE", dueDay: 5 }),
    ],
  },
  {
    key: "hr-suggested",
    name: "Suggested additions",
    active: false,
    items: [
      note("x-offer-checkin", "Weekly check-in with every candidate who has accepted an offer", "WEEKLY", "Every accepted-offer candidate contacted this week."),
      note("x-fnf", "Full-and-final settlement and asset recovery for exits", "MONTHLY", "Every exit this month settled and assets recovered, or a date set."),
    ],
  },
];
