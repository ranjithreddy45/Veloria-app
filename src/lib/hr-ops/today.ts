// ============================================================
// The HR "Today" page (release 2, SIMPLE_HR_BRIEF): pure helpers that turn a
// person's tasks, daily checks, daily report and hiring steps into one list,
// sorted by urgency, each row one sentence with one verb button. Client-safe:
// nothing here reads the database, the session or the clock (callers pass
// `now`). Times are India time, through the HR-ops calendar helpers.
// ============================================================

import type { Hue } from "@/components/shared/status-pill";
import { istDayKey, shiftDayKey } from "./calendar";
import type { HrTaskPriority } from "./labels";
import type { HrTaskStatus } from "./task-machine";

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** How far ahead "later this week" looks, in calendar days after today. */
export const LATER_DAYS = 6;

// ------------------------------------------------------------
// Row model
// ------------------------------------------------------------

/** Where a row sits in the one list: overdue → due today → routines → hiring steps → later this week. */
export type TodayBand = "overdue" | "today" | "routine" | "hiring" | "later";
export const BAND_RANK: Record<TodayBand, number> = { overdue: 0, today: 1, routine: 2, hiring: 3, later: 4 };

/** The one button on a row: a simple change done in place, or a link to the page with the form. */
export type TodayAction =
  | { kind: "task"; taskId: string; to: "ACKNOWLEDGED" | "IN_PROGRESS" | "SUBMITTED"; expectedStatus: HrTaskStatus; label: string; done: string }
  | { kind: "check"; itemId: string; label: string }
  | { kind: "link"; href: string; label: string };

export interface TodayTag {
  label: string;
  hue: Hue;
}

export interface TodayRow {
  id: string;
  band: TodayBand;
  /** The short left label: "3 days late", "Due 5:00 pm", "Daily checks", "Hiring". */
  when: string;
  /** Filled dot (late or due today) vs hollow (routine, later). */
  urgent: boolean;
  sentence: string;
  /** At most two (rule 4). */
  tags: TodayTag[];
  action: TodayAction | null;
  /** Order inside the band (ms since epoch). */
  sortAt: number;
  /** The daily checks still to tick, under the "Daily checks" row. */
  children?: TodayRow[];
}

export interface TodayDecision {
  id: string;
  kind: string;
  title: string;
  who: string | null;
  /** "Waiting 3 days", "Since 4:10 pm". */
  when: string;
  overdue: boolean;
  href: string;
}

export interface TodayAttention {
  id: string;
  title: string;
  impact: "HIGH" | "MEDIUM" | "LOW";
  /** "Open 3 days". */
  when: string;
  href: string;
}

export interface TodayModules {
  tasks: boolean;
  checklists: boolean;
  eod: boolean;
  recruitment: boolean;
}

export interface TodayData {
  firstName: string;
  greeting: string;
  /** Rows needing the person today (every band but "later"), plus decisions waiting on them. */
  needsYouCount: number;
  isManagement: boolean;
  canAssign: boolean;
  canSeeNumbers: boolean;
  modules: TodayModules;
  /** Sorted; "later" rows last. */
  doToday: TodayRow[];
  /** Null: the person decides nothing (the section isn't drawn). */
  decisions: { count: number; items: TodayDecision[] } | null;
  /** Null: not management, or dashboards are off. */
  attention: { total: number; items: TodayAttention[]; message: string | null } | null;
  /** Tasks I gave that aren't done, and tasks I sent for checking. */
  waiting: TodayRow[];
  /** One sentence each. */
  done: string[];
  /** Sections that couldn't load, in plain words. */
  problems: string[];
}

// ------------------------------------------------------------
// Words for times (IST)
// ------------------------------------------------------------

const istParts = (d: Date) => {
  const x = new Date(d.getTime() + IST_MS);
  return { h: x.getUTCHours(), m: x.getUTCMinutes(), day: x.getUTCDate(), month: x.getUTCMonth(), weekday: x.getUTCDay() };
};
const dayDiff = (fromKey: string, toKey: string) => Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS);

/** "5:00 pm", "12:30 pm", "9:05 am" in IST. */
export function istClock(d: Date): string {
  const { h, m } = istParts(d);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** "21 Dec" in IST. */
export function istDay(d: Date): string {
  const { day, month } = istParts(d);
  return `${day} ${MONTHS[month]}`;
}

/** "Good morning" before noon IST, "Good afternoon" until 5 pm, then "Good evening". */
export function greetingFor(now: Date): string {
  const { h } = istParts(now);
  if (h >= 4 && h < 12) return "Good morning";
  if (h >= 12 && h < 17) return "Good afternoon";
  return "Good evening";
}

/** The first word of a name, for the greeting. */
export function firstNameOf(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first || "there";
}

/** "Late since 5:00 pm" (same day), "1 day late", "3 days late". */
export function lateLabel(dueAt: Date, now: Date): string {
  const days = dayDiff(istDayKey(dueAt), istDayKey(now));
  if (days <= 0) return `Late since ${istClock(dueAt)}`;
  return `${days} day${days === 1 ? "" : "s"} late`;
}

/** "Due 5:00 pm" (today), "Due tomorrow 5:00 pm", "Due Thu 5:00 pm" (this week), "Due 28 Dec". */
export function dueLabel(dueAt: Date, now: Date): string {
  const days = dayDiff(istDayKey(now), istDayKey(dueAt));
  if (days <= 0) return `Due ${istClock(dueAt)}`;
  if (days === 1) return `Due tomorrow ${istClock(dueAt)}`;
  if (days <= LATER_DAYS) return `Due ${WEEKDAYS[istParts(dueAt).weekday]} ${istClock(dueAt)}`;
  return `Due ${istDay(dueAt)}`;
}

/** The left label for something with a deadline: late, or when it is due. */
export function whenLabel(dueAt: Date, now: Date): string {
  return dueAt.getTime() < now.getTime() ? lateLabel(dueAt, now) : dueLabel(dueAt, now);
}

/** "Since 4:10 pm" (today), "Since yesterday", "Waiting 3 days". */
export function waitingLabel(since: Date, now: Date): string {
  const days = dayDiff(istDayKey(since), istDayKey(now));
  if (days <= 0) return `Since ${istClock(since)}`;
  if (days === 1) return "Since yesterday";
  return `Waiting ${days} days`;
}

/** Which band a deadline puts a row in; null when it is further away than this week. */
export function bandForDue(dueAt: Date, now: Date): "overdue" | "today" | "later" | null {
  if (dueAt.getTime() < now.getTime()) return "overdue";
  const key = istDayKey(dueAt);
  const today = istDayKey(now);
  if (key === today) return "today";
  if (key <= shiftDayKey(today, LATER_DAYS)) return "later";
  return null;
}

/** The header line under the greeting. */
export function headline(count: number): string {
  if (count <= 0) return "All clear for today.";
  return count === 1 ? "1 thing needs you today." : `${count} things need you today.`;
}

// ------------------------------------------------------------
// Sorting and counting
// ------------------------------------------------------------

export function sortRows(rows: TodayRow[]): TodayRow[] {
  return [...rows].sort((a, b) => BAND_RANK[a.band] - BAND_RANK[b.band] || a.sortAt - b.sortAt || a.sentence.localeCompare(b.sentence));
}

/** Rows that need the person today: every band except "later this week". */
export function countNeedsYou(rows: TodayRow[]): number {
  return rows.filter((r) => r.band !== "later").length;
}

const capTags = (tags: (TodayTag | null | false | undefined)[]): TodayTag[] => tags.filter((t): t is TodayTag => !!t).slice(0, 2);

// ------------------------------------------------------------
// Tasks
// ------------------------------------------------------------

export interface TodayTaskInput {
  id: string;
  title: string;
  status: HrTaskStatus;
  priority: HrTaskPriority;
  currentDueAt: string;
  overdue: boolean;
  /** Overdue and the reason for delay isn't written yet: nothing else moves until it is (spec 4.2). */
  explanationDue: boolean;
  /** Proof is required and none is attached yet. */
  evidenceMissing: boolean;
  /** The category completes itself on sending (no checker). */
  autoVerify: boolean;
}

/** The next step on my own task, as one button. Null when it waits on someone else (sent for checking, done). */
export function nextTaskAction(t: TodayTaskInput): TodayAction | null {
  const href = `/hr-ops/tasks/${t.id}`;
  if (t.status === "SUBMITTED" || t.status === "COMPLETED" || t.status === "CANCELLED") return null;
  if (t.explanationDue) return { kind: "link", href, label: "Reason for delay" };
  switch (t.status) {
    case "ASSIGNED":
      return { kind: "task", taskId: t.id, to: "ACKNOWLEDGED", expectedStatus: t.status, label: "Got it", done: "Noted. It's on your list." };
    case "ACKNOWLEDGED":
      return { kind: "task", taskId: t.id, to: "IN_PROGRESS", expectedStatus: t.status, label: "Start", done: "Started." };
    case "AWAITING_INFO":
    case "BLOCKED":
      return { kind: "task", taskId: t.id, to: "IN_PROGRESS", expectedStatus: t.status, label: "Resume", done: "Back in progress." };
    case "REOPENED":
      return { kind: "task", taskId: t.id, to: "IN_PROGRESS", expectedStatus: t.status, label: "Start again", done: "Back in progress." };
    case "IN_PROGRESS":
      if (t.evidenceMissing) return { kind: "link", href, label: "Add proof" };
      return t.autoVerify
        ? { kind: "task", taskId: t.id, to: "SUBMITTED", expectedStatus: t.status, label: "Mark done", done: "Done." }
        : { kind: "task", taskId: t.id, to: "SUBMITTED", expectedStatus: t.status, label: "Send for checking", done: "Sent for checking." };
    default:
      return { kind: "link", href, label: "Open" };
  }
}

const PRIORITY_TAG: Partial<Record<HrTaskPriority, TodayTag>> = { CRITICAL: { label: "Critical", hue: "red" }, HIGH: { label: "High", hue: "orange" } };
const STATE_TAG: Partial<Record<HrTaskStatus, TodayTag>> = {
  REOPENED: { label: "Sent back", hue: "pink" },
  BLOCKED: { label: "Stuck", hue: "orange" },
  AWAITING_INFO: { label: "Stuck", hue: "amber" },
};

/** One of my tasks as a row, or null when it isn't for this list (waiting on others, or due after this week). */
export function taskRow(t: TodayTaskInput, now: Date): TodayRow | null {
  const action = nextTaskAction(t);
  if (!action) return null;
  const due = new Date(t.currentDueAt);
  const band = t.overdue ? "overdue" : bandForDue(due, now);
  if (!band) return null;
  return {
    id: `task:${t.id}`,
    band,
    when: whenLabel(due, now),
    urgent: band === "overdue" || band === "today",
    sentence: t.title,
    tags: capTags([STATE_TAG[t.status], PRIORITY_TAG[t.priority], t.evidenceMissing && { label: "Needs proof", hue: "violet" }]),
    action,
    sortAt: due.getTime(),
  };
}

// ------------------------------------------------------------
// Daily checks (checklists)
// ------------------------------------------------------------

export interface TodayCheckInput {
  id: string;
  title: string;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  periodKey: string;
  dueAt: string;
  status: "OPEN" | "DONE" | "AUTO_DONE" | "LATE_DONE" | "MISSED";
  verification: "AUTO" | "EVIDENCE" | "VERIFIER";
  evidenceRule: "NONE" | "NOTE" | "FILE";
  completedAt: string | null;
}

const CHECKS_HREF = "/hr-ops/checklists";
const FREQ_WORD = { DAILY: "Daily check", WEEKLY: "Weekly check", MONTHLY: "Monthly check" } as const;
const isDoneCheck = (s: TodayCheckInput["status"]) => s === "DONE" || s === "AUTO_DONE" || s === "LATE_DONE";

/** May it be ticked here with one click? Only when it needs no note or file, and the CRM doesn't tick it itself. */
export function canTickInPlace(c: Pick<TodayCheckInput, "status" | "verification" | "evidenceRule">): boolean {
  return (c.status === "OPEN" || c.status === "MISSED") && c.verification !== "AUTO" && c.evidenceRule === "NONE";
}

function checkAction(c: TodayCheckInput): TodayAction {
  if (canTickInPlace(c)) return { kind: "check", itemId: c.id, label: "Tick" };
  if (c.verification === "AUTO") return { kind: "link", href: CHECKS_HREF, label: "Open checks" };
  return { kind: "link", href: CHECKS_HREF, label: c.evidenceRule === "FILE" ? "Add proof" : "Add a note" };
}

export interface TodayChecksResult {
  rows: TodayRow[];
  /** Ticked today (any frequency). */
  doneToday: number;
  /** All of today's daily checks are ticked. */
  dailyAllDone: { total: number } | null;
}

/**
 * Today's daily checks as one "Daily checks — 6 of 9 ticked" row (with the
 * ones left underneath), weekly and monthly checks by their deadline, missed
 * checks still to close, and days still needing a reason.
 */
export function checkRows(items: TodayCheckInput[], missedDays: { dayKey: string }[], now: Date): TodayChecksResult {
  const today = istDayKey(now);
  const rows: TodayRow[] = [];
  const daily = items.filter((i) => i.frequency === "DAILY" && i.periodKey === today);
  const others = items.filter((i) => !(i.frequency === "DAILY" && i.periodKey === today));
  let dailyAllDone: TodayChecksResult["dailyAllDone"] = null;

  if (daily.length) {
    const done = daily.filter((i) => isDoneCheck(i.status)).length;
    const left = daily.filter((i) => i.status === "OPEN").sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.title.localeCompare(b.title));
    const late = left.filter((i) => new Date(i.dueAt).getTime() < now.getTime()).length;
    if (left.length) {
      rows.push({
        id: "checks:today",
        band: "routine",
        when: "Daily checks",
        urgent: late > 0,
        sentence: `${done} of ${daily.length} ticked`,
        tags: capTags([late > 0 && { label: `${late} late`, hue: "red" }]),
        action: { kind: "link", href: CHECKS_HREF, label: "Open checks" },
        sortAt: 0,
        children: left.map((c) => ({
          id: `check:${c.id}`,
          band: "routine" as const,
          when: whenLabel(new Date(c.dueAt), now),
          urgent: new Date(c.dueAt).getTime() < now.getTime(),
          sentence: c.title,
          tags: capTags([c.verification === "AUTO" && { label: "Ticks itself", hue: "teal" }]),
          action: checkAction(c),
          sortAt: new Date(c.dueAt).getTime(),
        })),
      });
    } else if (done === daily.length) {
      dailyAllDone = { total: daily.length };
    }
  }

  for (const c of others.filter((i) => i.status === "OPEN")) {
    const due = new Date(c.dueAt);
    const band = bandForDue(due, now);
    if (!band) continue;
    const word = c.frequency === "DAILY" ? `${FREQ_WORD.DAILY} (${istDay(due)})` : FREQ_WORD[c.frequency];
    rows.push({
      id: `check:${c.id}`,
      band,
      when: whenLabel(due, now),
      urgent: band !== "later",
      sentence: `${word}: ${c.title}`,
      tags: [],
      action: checkAction(c),
      sortAt: due.getTime(),
    });
  }

  const missed = items.filter((i) => i.status === "MISSED").sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  if (missed.length === 1) {
    const c = missed[0];
    rows.push({
      id: `check:${c.id}`,
      band: "overdue",
      when: lateLabel(new Date(c.dueAt), now),
      urgent: true,
      sentence: `${FREQ_WORD[c.frequency]}: ${c.title} (missed, still to close)`,
      tags: [],
      action: checkAction(c),
      sortAt: new Date(c.dueAt).getTime(),
    });
  } else if (missed.length > 1) {
    rows.push({
      id: "checks:missed",
      band: "overdue",
      when: lateLabel(new Date(missed[0].dueAt), now),
      urgent: true,
      sentence: `${missed.length} missed checks still to close`,
      tags: [],
      action: { kind: "link", href: CHECKS_HREF, label: "Close them" },
      sortAt: new Date(missed[0].dueAt).getTime(),
    });
  }

  if (missedDays.length) {
    const first = [...missedDays].sort((a, b) => a.dayKey.localeCompare(b.dayKey))[0];
    const n = missedDays.length;
    rows.push({
      id: "checks:reasons",
      band: "overdue",
      when: `${dayDiff(first.dayKey, today)} day${dayDiff(first.dayKey, today) === 1 ? "" : "s"} late`,
      urgent: true,
      sentence: `Reason for ${n} missed day${n === 1 ? "" : "s"} of daily checks`,
      tags: [],
      action: { kind: "link", href: CHECKS_HREF, label: "Give reason" },
      sortAt: Date.parse(`${first.dayKey}T00:00:00Z`),
    });
  }

  const doneToday = items.filter((i) => i.completedAt && istDayKey(new Date(i.completedAt)) === today).length;
  return { rows, doneToday, dailyAllDone };
}

// ------------------------------------------------------------
// Daily report
// ------------------------------------------------------------

export function eodRow(eod: { due: boolean; submitted: boolean; dueAt: string } | null, now: Date): { row: TodayRow | null; done: string | null } {
  if (!eod || !eod.due) return { row: null, done: null };
  if (eod.submitted) return { row: null, done: "Daily report sent" };
  const due = new Date(eod.dueAt);
  const late = due.getTime() < now.getTime();
  return {
    row: {
      id: "eod:today",
      band: late ? "overdue" : "routine",
      when: late ? lateLabel(due, now) : istClock(due),
      urgent: late,
      sentence: "Daily report",
      tags: [],
      action: { kind: "link", href: "/hr-ops/eod", label: "Write report" },
      sortAt: due.getTime(),
    },
    done: null,
  };
}

// ------------------------------------------------------------
// Hiring steps (my part in hiring)
// ------------------------------------------------------------

export interface TodayHiringInput {
  candidates: { id: string; name: string; declaredEvaluation: boolean }[];
  interviews: { id: string; candidateId: string; round: string; scheduledAt: string; feedbackDueAt: string | null }[];
  evaluations: { id: string; candidateId: string }[];
}

const MY_PART_HREF = "/hr-ops/recruitment/my-part";

/** Interview feedback I owe and evaluations I haven't declared on. Approvals go to "To decide". */
export function hiringRows(part: TodayHiringInput, now: Date): TodayRow[] {
  const name = (id: string) => part.candidates.find((c) => c.id === id)?.name || "a candidate";
  const rows: TodayRow[] = [];
  for (const i of part.interviews) {
    const due = i.feedbackDueAt ? new Date(i.feedbackDueAt) : null;
    const late = !!due && due.getTime() < now.getTime();
    rows.push({
      id: `interview:${i.id}`,
      band: late ? "overdue" : "hiring",
      when: late && due ? lateLabel(due, now) : "Hiring",
      urgent: late,
      sentence: `Interview feedback for ${name(i.candidateId)} (${i.round})`,
      tags: capTags([!late && due && bandForDue(due, now) === "today" && { label: dueLabel(due, now), hue: "amber" }]),
      action: { kind: "link", href: MY_PART_HREF, label: "Give feedback" },
      sortAt: (due ?? new Date(i.scheduledAt)).getTime(),
    });
  }
  for (const e of part.evaluations) {
    if (part.candidates.find((c) => c.id === e.candidateId)?.declaredEvaluation) continue;
    rows.push({
      id: `evaluation:${e.id}`,
      band: "hiring",
      when: "Hiring",
      urgent: false,
      sentence: `Evaluate ${name(e.candidateId)}: first say whether you know them`,
      tags: [],
      action: { kind: "link", href: MY_PART_HREF, label: "Declare" },
      sortAt: Number.MAX_SAFE_INTEGER,
    });
  }
  return rows;
}

// ------------------------------------------------------------
// Waiting on others, done today
// ------------------------------------------------------------

export interface TodayWaitingInput {
  id: string;
  title: string;
  status: HrTaskStatus;
  currentDueAt: string;
  submittedAt: string | null;
  overdue: boolean;
  /** I gave it to someone else (else: it is mine and I sent it for checking). */
  gaveIt: boolean;
  assigneeFirstName: string;
}

export function waitingRow(t: TodayWaitingInput, now: Date): TodayRow {
  const href = `/hr-ops/tasks/${t.id}`;
  const due = new Date(t.currentDueAt);
  const submitted = t.status === "SUBMITTED";
  const since = t.submittedAt ? new Date(t.submittedAt) : null;
  let sentence: string;
  if (submitted && !t.gaveIt) sentence = `${t.title}: you sent it for checking`;
  else if (submitted) sentence = `${t.title}: ${t.assigneeFirstName} sent it; waiting to be checked`;
  else if (t.status === "BLOCKED" || t.status === "AWAITING_INFO") sentence = `${t.title}: with ${t.assigneeFirstName}, stuck waiting on someone`;
  else sentence = `${t.title}: with ${t.assigneeFirstName}`;
  return {
    id: `waiting:${t.id}`,
    band: "later",
    when: submitted && since ? waitingLabel(since, now) : whenLabel(due, now),
    urgent: t.overdue,
    sentence,
    tags: capTags([t.overdue && { label: "Late", hue: "red" }]),
    action: { kind: "link", href, label: "Open" },
    sortAt: (submitted && since ? since : due).getTime(),
  };
}

export interface TodayDoneTaskInput {
  title: string;
  status: HrTaskStatus;
}

/** The "Done today" lines, in a fixed order: tasks, then checks, then the report. */
export function doneLines(p: { tasks: TodayDoneTaskInput[]; checksTicked: number; dailyAllDone: { total: number } | null; eod: string | null }): string[] {
  const out = p.tasks.map((t) => (t.status === "SUBMITTED" ? `${t.title}: sent for checking` : `${t.title}: done`));
  if (p.dailyAllDone) out.push(`All ${p.dailyAllDone.total} daily checks ticked`);
  else if (p.checksTicked > 0) out.push(`${p.checksTicked} check${p.checksTicked === 1 ? "" : "s"} ticked`);
  if (p.eod) out.push(p.eod);
  return out;
}

// ------------------------------------------------------------
// To decide, needs your attention
// ------------------------------------------------------------

/** Structurally the DecisionItem from lib/hr-ops/server/decisions.ts. */
export interface TodayDecisionInput {
  id: string;
  kind: string;
  title: string;
  who: string | null;
  waitingSince: string;
  dueAt: string | null;
  href: string;
  overdue: boolean;
}

export function decisionRow(d: TodayDecisionInput, now: Date): TodayDecision {
  return { id: d.id, kind: d.kind, title: d.title, who: d.who, when: waitingLabel(new Date(d.waitingSince), now), overdue: d.overdue, href: d.href };
}

/** "Open 3 days" from the attention panel's own age label. */
export function attentionWhen(ageLabel: string): string {
  return ageLabel ? `Open ${ageLabel}` : "";
}
