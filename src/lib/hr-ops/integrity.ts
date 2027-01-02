// ============================================================
// Integrity checks (spec 9) — pure detectors over facts.
//
// Each detector returns flags for management review: what was seen, the
// records that show it (evidence ids), how serious it looks, and the person
// concerned. Flags are worded neutrally ("needs review") and never as
// misconduct. They decide nothing: a reviewer records an outcome —
// explained, corrected or confirmed — and only a CONFIRMED flag may change a
// score (scorecard.ts reads `recordIds` of confirmed flags only).
//
// Every flag has a dedupe key, so a scan that runs twice raises nothing new.
// No database access: server/integrity-scan.ts feeds it (DECISIONS D100).
// ============================================================

import { formatDateTime } from "@/lib/utils";
import { istDayKey, workingDaysBetween, type WorkCalendar } from "./calendar";
import { DUPLICATE_SIMILARITY, titleSimilarity } from "./duplicates";
import type { IntegrityInput, Ref } from "./scorecard";

export type FlagKind =
  | "DUPLICATE_TASK"
  | "BULK_UPDATE"
  | "REPEATED_EXTENSIONS"
  | "REPEATED_REOPEN"
  | "RECRUITMENT_NO_PROGRESS"
  | "EOD_MISMATCH"
  | "CLOSED_RECORD_EDIT_ATTEMPT"
  | "UNDECLARED_LINK";

export const FLAG_KIND_LABEL: Record<FlagKind, string> = {
  DUPLICATE_TASK: "Possible duplicate tasks",
  BULK_UPDATE: "Many records changed in a few minutes",
  REPEATED_EXTENSIONS: "Deadline extended repeatedly",
  REPEATED_REOPEN: "Task sent back more than once",
  RECRUITMENT_NO_PROGRESS: "Recruitment without recent progress",
  EOD_MISMATCH: "End-of-day report differs from CRM records",
  CLOSED_RECORD_EDIT_ATTEMPT: "Attempt to change a closed record",
  UNDECLARED_LINK: "Possible link not declared",
};

export type Severity = "LOW" | "MEDIUM" | "HIGH";
export type FlagStatus = "OPEN" | "EXPLAINED" | "CORRECTED" | "CONFIRMED";
export type ReviewOutcome = Exclude<FlagStatus, "OPEN">;
export const OUTCOME_LABEL: Record<ReviewOutcome, string> = { EXPLAINED: "Explained", CORRECTED: "Corrected", CONFIRMED: "Confirmed" };

export interface IntegrityFlag {
  kind: FlagKind;
  /** Unique per finding: a repeated scan finds the same key and creates nothing. */
  dedupeKey: string;
  severity: Severity;
  /** The person concerned (actor or owner). */
  subjectUserId: string | null;
  subjectEmployeeId: string | null;
  companyId: string | null;
  /** Neutral, starts with "Needs review". */
  title: string;
  detail: string;
  /** Records that show what was seen. */
  evidence: Ref[];
  /** Records whose counted outcome a CONFIRMED review may change (scorecard). */
  recordIds: string[];
}

export interface IntegritySettings {
  /** Spec 9 default: 10 or more records changed by one person in 5 minutes. */
  bulkRecords: number;
  bulkMinutes: number;
  /** Spec 9 default: 2 or more extensions. */
  extensions: number;
  /** "Rejected or reopened more than once." */
  reopenedMoreThan: number;
  /** Working days with no meaningful recruitment activity (spec 6.2 default 3). */
  inactivityWorkingDays: number;
  /** Title similarity for duplicates (the task-creation warning uses the same). */
  duplicateSimilarity: number;
}

export const INTEGRITY_DEFAULTS: IntegritySettings = {
  bulkRecords: 10,
  bulkMinutes: 5,
  extensions: 2,
  reopenedMoreThan: 1,
  inactivityWorkingDays: 3,
  duplicateSimilarity: DUPLICATE_SIMILARITY,
};

export function checkIntegritySettings(s: IntegritySettings): string | null {
  const int = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  if (!int(s.bulkRecords, 2, 1000)) return "Bulk update: records is a whole number from 2 to 1000.";
  if (!int(s.bulkMinutes, 1, 120)) return "Bulk update: minutes is a whole number from 1 to 120.";
  if (!int(s.extensions, 1, 20)) return "Repeated extensions: 1 to 20.";
  if (!int(s.reopenedMoreThan, 0, 20)) return "Reopened more than: 0 to 20.";
  if (!int(s.inactivityWorkingDays, 1, 60)) return "Inactivity: 1 to 60 working days.";
  if (!(s.duplicateSimilarity > 0 && s.duplicateSimilarity <= 1)) return "Duplicate similarity is above 0 and at most 1.";
  return null;
}

/** Words a flag must never use: it reports what was seen, not a judgement (spec 9). */
const JUDGEMENT = /\b(fraud\w*|misconduct|cheat\w*|dishonest\w*|violat\w*|guilty|lie[ds]?|lying|fake\w*|manipulat\w*|tamper\w*|suspicious)\b/i;
export const isNeutral = (text: string): boolean => !JUDGEMENT.test(text);

const MIN = 60_000;
const uniq = <T>(xs: T[]) => [...new Set(xs)];
const byKey = (a: IntegrityFlag, b: IntegrityFlag) => a.dedupeKey.localeCompare(b.dedupeKey);

// ------------------------------------------------------------
// 1. Duplicate task entries
// ------------------------------------------------------------

export interface TaskRow {
  ref: Ref;
  title: string;
  companyId: string | null;
  assigneeEmployeeId: string;
  assignedById: string;
  assignedAt: Date;
  currentDueAt: Date;
  cancelled: boolean;
}

/** Same assignee, similar title, overlapping dates — the same test as the warning at creation (spec 3.3). Cancelled tasks are left out. */
export function detectDuplicateTasks(tasks: TaskRow[], s: IntegritySettings = INTEGRITY_DEFAULTS): IntegrityFlag[] {
  const out: IntegrityFlag[] = [];
  const byAssignee = new Map<string, TaskRow[]>();
  for (const t of tasks) if (!t.cancelled) byAssignee.set(t.assigneeEmployeeId, [...(byAssignee.get(t.assigneeEmployeeId) ?? []), t]);
  for (const list of byAssignee.values()) {
    list.sort((a, b) => a.assignedAt.getTime() - b.assignedAt.getTime() || a.ref.id.localeCompare(b.ref.id));
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        const overlap = a.assignedAt <= b.currentDueAt && b.assignedAt <= a.currentDueAt;
        if (!overlap || titleSimilarity(a.title, b.title) < s.duplicateSimilarity) continue;
        out.push({
          kind: "DUPLICATE_TASK",
          dedupeKey: `DUPLICATE_TASK:${[a.ref.id, b.ref.id].sort().join(":")}`,
          severity: "LOW",
          subjectUserId: b.assignedById,
          subjectEmployeeId: null,
          companyId: b.companyId,
          title: `Needs review: ${a.ref.label ?? a.ref.id} and ${b.ref.label ?? b.ref.id} may be the same task`,
          detail: `Same assignee, similar titles ("${a.title}" / "${b.title}") and overlapping dates. The later one was entered by the person concerned.`,
          evidence: [a.ref, b.ref],
          recordIds: [b.ref.id],
        });
      }
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// 2. Unusual bulk updates
// ------------------------------------------------------------

export interface ChangeEvent {
  /** The event row (task event, audit event, stage event…). */
  ref: Ref;
  actorId: string | null;
  /** The record changed. */
  record: Ref;
  at: Date;
  source: "UI" | "API" | "SYSTEM";
  companyId?: string | null;
}

/**
 * One person changing `bulkRecords` or more different records within any
 * `bulkMinutes` window (spec 9 default 10 in 5). Overlapping windows form one
 * burst. A burst is reported only once it has ended (no change by that person
 * within the window before `now`), so its key — the first event — is stable.
 * System jobs are never flagged.
 */
export function detectBulkUpdates(events: ChangeEvent[], now: Date, s: IntegritySettings = INTEGRITY_DEFAULTS): IntegrityFlag[] {
  const win = s.bulkMinutes * MIN;
  const byActor = new Map<string, ChangeEvent[]>();
  for (const e of events) if (e.actorId && e.source !== "SYSTEM") byActor.set(e.actorId, [...(byActor.get(e.actorId) ?? []), e]);
  const out: IntegrityFlag[] = [];
  for (const [actor, list] of byActor) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime() || a.ref.id.localeCompare(b.ref.id));
    // Mark every event inside a qualifying window.
    const marked = new Array<boolean>(list.length).fill(false);
    let j = 0;
    for (let i = 0; i < list.length; i++) {
      if (j < i) j = i;
      while (j + 1 < list.length && list[j + 1].at.getTime() - list[i].at.getTime() <= win) j++;
      const distinct = new Set(list.slice(i, j + 1).map((e) => `${e.record.type}:${e.record.id}`)).size;
      if (distinct >= s.bulkRecords) for (let k = i; k <= j; k++) marked[k] = true;
    }
    // Consecutive marked events within the window of each other form a burst.
    let burst: ChangeEvent[] = [];
    const flush = () => {
      if (!burst.length) return;
      const last = burst[burst.length - 1];
      // The burst could still grow while any following change sits within the window of the one before it.
      let chainEnd = last;
      for (const e of list) if (e.at > chainEnd.at && e.at.getTime() - chainEnd.at.getTime() <= win) chainEnd = e;
      const ended = now.getTime() - chainEnd.at.getTime() > win;
      if (ended) {
        const records = uniqBy(burst.map((e) => e.record), (r) => `${r.type}:${r.id}`);
        const minutes = Math.max(1, Math.ceil((last.at.getTime() - burst[0].at.getTime()) / MIN));
        out.push({
          kind: "BULK_UPDATE",
          dedupeKey: `BULK_UPDATE:${actor}:${burst[0].ref.id}`,
          severity: records.length >= 2 * s.bulkRecords ? "HIGH" : "MEDIUM",
          subjectUserId: actor,
          subjectEmployeeId: null,
          companyId: burst[0].companyId ?? null,
          title: `Needs review: ${records.length} records changed within ${minutes} minute(s)`,
          detail: `One person changed ${records.length} different records between ${formatDateTime(burst[0].at)} and ${formatDateTime(last.at)} (threshold ${s.bulkRecords} in ${s.bulkMinutes} minutes). This can be routine clean-up; the reviewer checks the changes.`,
          evidence: [...burst.map((e) => e.ref), ...records],
          recordIds: records.map((r) => r.id),
        });
      }
      burst = [];
    };
    for (let i = 0; i < list.length; i++) {
      if (!marked[i]) {
        flush();
        continue;
      }
      if (burst.length && list[i].at.getTime() - burst[burst.length - 1].at.getTime() > win) flush();
      burst.push(list[i]);
    }
    flush();
  }
  return out.sort(byKey);
}

function uniqBy<T>(xs: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
}

// ------------------------------------------------------------
// 3. Repeated deadline extensions
// ------------------------------------------------------------

export interface ExtensionRow {
  ref: Ref;
  status: "PENDING" | "APPROVED" | "REJECTED";
}

export interface TaskExtensions {
  task: Ref;
  companyId: string | null;
  assigneeEmployeeId: string;
  assigneeUserId: string | null;
  extensions: ExtensionRow[];
}

/** A task whose deadline was moved `extensions` (default 2) or more times. A new flag at each further extension. */
export function detectRepeatedExtensions(tasks: TaskExtensions[], s: IntegritySettings = INTEGRITY_DEFAULTS): IntegrityFlag[] {
  const out: IntegrityFlag[] = [];
  for (const t of tasks) {
    const approved = t.extensions.filter((e) => e.status === "APPROVED");
    if (approved.length < s.extensions) continue;
    out.push({
      kind: "REPEATED_EXTENSIONS",
      dedupeKey: `REPEATED_EXTENSIONS:${t.task.id}:${approved.length}`,
      severity: approved.length > s.extensions ? "HIGH" : "MEDIUM",
      subjectUserId: t.assigneeUserId,
      subjectEmployeeId: t.assigneeEmployeeId,
      companyId: t.companyId,
      title: `Needs review: ${t.task.label ?? t.task.id} has had its deadline extended ${approved.length} times`,
      detail: `${approved.length} approved extensions (threshold ${s.extensions}). Each was approved by management; the review looks at the pattern.`,
      evidence: [t.task, ...approved.map((e) => e.ref)],
      recordIds: [t.task.id],
    });
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// 4. Tasks rejected or reopened more than once
// ------------------------------------------------------------

export interface TaskHistory {
  task: Ref;
  companyId: string | null;
  assigneeEmployeeId: string;
  assigneeUserId: string | null;
  /** Status events (HrTaskEvent kind STATUS). */
  events: { ref: Ref; toStatus: string | null; at: Date }[];
}

/** A verifier rejection and a management reopen both move the task to REOPENED (spec 3.2). */
export function detectRepeatedReopens(tasks: TaskHistory[], s: IntegritySettings = INTEGRITY_DEFAULTS): IntegrityFlag[] {
  const out: IntegrityFlag[] = [];
  for (const t of tasks) {
    const reopens = t.events.filter((e) => e.toStatus === "REOPENED").sort((a, b) => a.at.getTime() - b.at.getTime());
    if (reopens.length <= s.reopenedMoreThan) continue;
    out.push({
      kind: "REPEATED_REOPEN",
      dedupeKey: `REPEATED_REOPEN:${t.task.id}:${reopens.length}`,
      severity: reopens.length > s.reopenedMoreThan + 1 ? "HIGH" : "MEDIUM",
      subjectUserId: t.assigneeUserId,
      subjectEmployeeId: t.assigneeEmployeeId,
      companyId: t.companyId,
      title: `Needs review: ${t.task.label ?? t.task.id} was sent back ${reopens.length} times`,
      detail: `Rejected at verification or reopened ${reopens.length} times. The review looks at why the work did not hold.`,
      evidence: [t.task, ...reopens.map((e) => e.ref)],
      recordIds: [t.task.id],
    });
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// 5. Recruitment records with no meaningful progress
// ------------------------------------------------------------

export interface RequisitionActivity {
  ref: Ref;
  companyId: string | null;
  ownerUserId: string;
  /** Running (approved and not on hold, filled or cancelled). */
  running: boolean;
  /** Latest of approval, last meaningful activity (spec 6.2) and last resume from hold. */
  lastActivityAt: Date;
  lastActivity: Ref | null;
  /** The owner's calendar (working days). */
  cal: WorkCalendar;
  /** Open Phase 4 INACTIVE delay flags, shown as evidence. */
  openDelayFlags?: Ref[];
}

/**
 * A running requisition with no meaningful activity for N working days on its
 * owner's calendar (spec 6.2/9). One flag per quiet spell: the key is the
 * last activity, so new activity starts a new spell.
 */
export function detectStalledRecruitment(reqs: RequisitionActivity[], now: Date, s: IntegritySettings = INTEGRITY_DEFAULTS): IntegrityFlag[] {
  const out: IntegrityFlag[] = [];
  for (const r of reqs) {
    if (!r.running) continue;
    const days = workingDaysBetween(r.cal, r.lastActivityAt, now);
    if (days < s.inactivityWorkingDays) continue;
    out.push({
      kind: "RECRUITMENT_NO_PROGRESS",
      dedupeKey: `RECRUITMENT_NO_PROGRESS:${r.ref.id}:${r.lastActivityAt.toISOString()}`,
      severity: days >= 2 * s.inactivityWorkingDays ? "HIGH" : "MEDIUM",
      subjectUserId: r.ownerUserId,
      subjectEmployeeId: null,
      companyId: r.companyId,
      title: `Needs review: ${r.ref.label ?? r.ref.id} has had no candidate progress for ${days} working days`,
      detail: `No candidate added, moved, interviewed or offered since ${formatDateTime(r.lastActivityAt)} (threshold ${s.inactivityWorkingDays} working days). Notes and edits don't count as progress.`,
      evidence: [r.ref, ...(r.lastActivity ? [r.lastActivity] : []), ...(r.openDelayFlags ?? [])],
      recordIds: [r.ref.id],
    });
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// 6. End-of-day claims that do not match CRM records
// ------------------------------------------------------------

export interface EodClaim {
  key: string;
  label: string;
  /** Records the report lists (e.g. tasks completed). */
  claimed?: Ref[];
  /** Records the CRM shows now for the same day and person. */
  actual?: Ref[];
  /** For counts the report states (e.g. interviews completed). */
  claimedCount?: number;
  actualCount?: number;
  /** The records behind the actual count. */
  actualRefs?: Ref[];
}

export interface EodReportClaims {
  report: Ref;
  companyId: string | null;
  employeeId: string;
  userId: string | null;
  dayKey: string;
  claims: EodClaim[];
}

/**
 * The report is filled by the system at submit time (D45), so a difference
 * usually means a record changed afterwards (a completion was rejected, an
 * interview was cancelled). One flag per report, listing every difference.
 * Run after the day closes.
 */
export function detectEodMismatches(reports: EodReportClaims[]): IntegrityFlag[] {
  const out: IntegrityFlag[] = [];
  for (const r of reports) {
    const diffs: string[] = [];
    const evidence: Ref[] = [r.report];
    for (const c of r.claims) {
      if (c.claimed) {
        const actual = new Set((c.actual ?? []).map((a) => a.id));
        const missing = c.claimed.filter((x) => !actual.has(x.id));
        if (missing.length) {
          diffs.push(`${c.label}: ${missing.map((m) => m.label ?? m.id).join(", ")} not shown in the CRM records`);
          evidence.push(...missing);
        }
      }
      if (c.claimedCount != null && c.actualCount != null && c.claimedCount > c.actualCount) {
        diffs.push(`${c.label}: report says ${c.claimedCount}, CRM records show ${c.actualCount}`);
        evidence.push(...(c.actualRefs ?? []));
      }
    }
    if (!diffs.length) continue;
    out.push({
      kind: "EOD_MISMATCH",
      dedupeKey: `EOD_MISMATCH:${r.report.id}`,
      severity: diffs.length > 1 ? "MEDIUM" : "LOW",
      subjectUserId: r.userId,
      subjectEmployeeId: r.employeeId,
      companyId: r.companyId,
      title: `Needs review: end-of-day report for ${r.dayKey} differs from the CRM records`,
      detail: `${diffs.join("; ")}. A record may have changed after the report was submitted.`,
      evidence: uniqBy(evidence, (x) => `${x.type}:${x.id}`),
      recordIds: [r.report.id],
    });
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// 7. Attempts to backdate or alter closed records
// ------------------------------------------------------------

export interface RefusedAttempt {
  /** The HrOpsAuditEvent with action GUARD_REFUSED (written by explainFailure). */
  ref: Ref;
  actorId: string | null;
  /** The record the attempt was on. */
  record: Ref;
  at: Date;
  /** The guard's message (what was refused). */
  message: string;
  companyId?: string | null;
}

/** Guard messages about times: an attempt to set or move a time the server stamps. */
const TIME_FIELD = /\b(completedAt|submittedAt|acknowledgedAt|verifiedAt|createdAt|dueAt|originalDueAt|currentDueAt|approvedAt|decidedAt|metAt|reasonAt|backdat\w*)\b|time|date/i;

/**
 * Refused changes to closed or stamped records, grouped per person per IST day
 * (run after the day closes, so the key is stable). One refusal on a stale
 * page is common, so it is LOW unless it targeted a server-stamped time.
 */
export function detectClosedRecordEditAttempts(attempts: RefusedAttempt[]): IntegrityFlag[] {
  const groups = new Map<string, RefusedAttempt[]>();
  for (const a of attempts) {
    if (!a.actorId) continue;
    const k = `${a.actorId}:${istDayKey(a.at)}`;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const out: IntegrityFlag[] = [];
  for (const [k, list] of groups) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime());
    const timeTargeted = list.some((a) => TIME_FIELD.test(a.message));
    const severity: Severity = timeTargeted || list.length >= 5 ? "HIGH" : list.length >= 2 ? "MEDIUM" : "LOW";
    const records = uniqBy(list.map((a) => a.record), (r) => `${r.type}:${r.id}`);
    out.push({
      kind: "CLOSED_RECORD_EDIT_ATTEMPT",
      dedupeKey: `CLOSED_RECORD_EDIT_ATTEMPT:${k}`,
      severity,
      subjectUserId: list[0].actorId,
      subjectEmployeeId: null,
      companyId: list[0].companyId ?? null,
      title: `Needs review: ${list.length} refused change(s) to closed records on ${k.slice(k.lastIndexOf(":") + 1)}`,
      detail: `The system refused: ${uniq(list.map((a) => a.message)).join("; ")}. Nothing was changed. ${timeTargeted ? "At least one attempt concerned a time the server sets." : "This can happen on a page opened before the record closed."}`,
      evidence: [...list.map((a) => a.ref), ...records],
      recordIds: records.map((r) => r.id),
    });
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// 8. Possible links not declared (spec 6.3 hard matches × declarations)
// ------------------------------------------------------------

export interface HardMatch {
  ref: Ref;
  candidateId: string;
  /** The matched employee's login. */
  userId: string | null;
  employeeId: string | null;
  status: "OPEN" | "CONFIRMED" | "DISMISSED";
  detail: string;
  companyId?: string | null;
}

export interface DeclarationRow {
  ref: Ref;
  candidateId: string;
  declarerUserId: string;
  relationship: "NONE" | "FAMILY" | "PERSONAL";
  at: Date;
}

export interface CandidateAction {
  /** Stage event, scorecard, approval decision, offer… */
  ref: Ref;
  candidateId: string;
  actorUserId: string;
  at: Date;
}

/**
 * A phone or email of a person matches the candidate's (Phase 4 hard match,
 * not dismissed), and that person declared "no relationship" or acted on the
 * candidate without declaring one. HIGH when they also acted on the candidate.
 * A dismissed match raises nothing.
 */
export function detectUndeclaredLinks(p: { matches: HardMatch[]; declarations: DeclarationRow[]; actions: CandidateAction[] }): IntegrityFlag[] {
  const out: IntegrityFlag[] = [];
  for (const m of p.matches) {
    if (m.status === "DISMISSED" || !m.userId) continue;
    const decl = p.declarations.filter((d) => d.candidateId === m.candidateId && d.declarerUserId === m.userId);
    const declaredRelation = decl.some((d) => d.relationship !== "NONE");
    if (declaredRelation) continue;
    const saidNone = decl.filter((d) => d.relationship === "NONE");
    const acted = p.actions.filter((a) => a.candidateId === m.candidateId && a.actorUserId === m.userId);
    if (!saidNone.length && !acted.length) continue;
    out.push({
      kind: "UNDECLARED_LINK",
      dedupeKey: `UNDECLARED_LINK:${m.ref.id}:${m.userId}`,
      severity: acted.length ? "HIGH" : "MEDIUM",
      subjectUserId: m.userId,
      subjectEmployeeId: m.employeeId,
      companyId: m.companyId ?? null,
      title: `Needs review: a contact detail match with a candidate was not declared`,
      detail: `${m.detail}. ${saidNone.length ? `"No relationship" was declared ${saidNone.length} time(s)` : "No declaration was made"}${acted.length ? `, and ${acted.length} action(s) were taken on the candidate` : ""}. A shared phone or email can have an innocent explanation.`,
      evidence: [m.ref, ...saidNone.map((d) => d.ref), ...acted.map((a) => a.ref)],
      recordIds: acted.map((a) => a.ref.id),
    });
  }
  return out.sort(byKey);
}

// ------------------------------------------------------------
// Review: a person records the outcome; the flag decides nothing
// ------------------------------------------------------------

export const MIN_REVIEW_NOTE = 10;

/** Who may close a flag, and how. The person concerned never reviews their own flag. */
export function checkReview(flag: { status: FlagStatus; subjectUserId: string | null }, review: { reviewerUserId: string; outcome: string; note: string }): string | null {
  if (flag.status !== "OPEN") return "This flag has already been reviewed.";
  if (!(["EXPLAINED", "CORRECTED", "CONFIRMED"] as string[]).includes(review.outcome)) return "Choose explained, corrected or confirmed.";
  if (flag.subjectUserId && flag.subjectUserId === review.reviewerUserId) return "The person concerned can't review their own flag.";
  if (review.note.trim().length < MIN_REVIEW_NOTE) return `Write what was found (at least ${MIN_REVIEW_NOTE} characters).`;
  return null;
}

/** The scorecard's view of reviewed flags: it applies CONFIRMED ones only, each within its kind's KPIs (FLAG_KPI_SCOPE). Sorted by id (D123). */
export function toScorecardIntegrity(flags: { id: string; status: FlagStatus; recordIds: string[]; kind?: string }[]): IntegrityInput[] {
  return [...flags].sort((a, b) => a.id.localeCompare(b.id)).map((f) => ({ id: f.id, status: f.status, recordIds: f.recordIds, ...(f.kind ? { kind: f.kind } : {}) }));
}

/** Only flags about the person scored count in their scorecard (D118): matched by user or employee id. */
export function flagsAboutSubject<T extends { subjectUserId: string | null; subjectEmployeeId: string | null }>(flags: T[], subject: { userId: string | null; employeeId: string }): T[] {
  return flags.filter((f) => (f.subjectUserId != null && f.subjectUserId === subject.userId) || (f.subjectEmployeeId != null && f.subjectEmployeeId === subject.employeeId));
}

/**
 * D122: the fast scan looks back a fixed window, so as a burst's oldest events
 * drop out the "same" burst would be re-found with a new first event (a new
 * key). A BULK_UPDATE flag that shares any change event with an existing
 * BULK_UPDATE flag for the same person is the same burst and is dropped.
 */
export function dropRepeatedBursts(found: IntegrityFlag[], existing: { subjectUserId: string | null; evidence: Ref[]; recordIds: string[] }[]): IntegrityFlag[] {
  const eventKeys = (evidence: Ref[], recordIds: string[]) => {
    const records = new Set(recordIds);
    return evidence.filter((r) => !records.has(r.id)).map((r) => `${r.type}:${r.id}`);
  };
  const seen = new Map<string, Set<string>>();
  for (const e of existing) {
    if (!e.subjectUserId) continue;
    const set = seen.get(e.subjectUserId) ?? new Set<string>();
    for (const k of eventKeys(e.evidence, e.recordIds)) set.add(k);
    seen.set(e.subjectUserId, set);
  }
  return found.filter((f) => {
    if (f.kind !== "BULK_UPDATE" || !f.subjectUserId) return true;
    const mine = eventKeys(f.evidence, f.recordIds);
    const set = seen.get(f.subjectUserId) ?? new Set<string>();
    if (mine.some((k) => set.has(k))) return false;
    for (const k of mine) set.add(k);
    seen.set(f.subjectUserId, set);
    return true;
  });
}

/** Run every detector over one scan's facts. */
export function runIntegrityScan(
  f: {
    tasks?: TaskRow[];
    changes?: ChangeEvent[];
    extensions?: TaskExtensions[];
    histories?: TaskHistory[];
    requisitions?: RequisitionActivity[];
    eodReports?: EodReportClaims[];
    refusedAttempts?: RefusedAttempt[];
    links?: { matches: HardMatch[]; declarations: DeclarationRow[]; actions: CandidateAction[] };
  },
  now: Date,
  s: IntegritySettings = INTEGRITY_DEFAULTS,
): IntegrityFlag[] {
  return [
    ...detectDuplicateTasks(f.tasks ?? [], s),
    ...detectBulkUpdates(f.changes ?? [], now, s),
    ...detectRepeatedExtensions(f.extensions ?? [], s),
    ...detectRepeatedReopens(f.histories ?? [], s),
    ...detectStalledRecruitment(f.requisitions ?? [], now, s),
    ...detectEodMismatches(f.eodReports ?? []),
    ...detectClosedRecordEditAttempts(f.refusedAttempts ?? []),
    ...(f.links ? detectUndeclaredLinks(f.links) : []),
  ];
}

/** Flags not seen before (by dedupe key) — what a scan inserts. */
export function newFlags(found: IntegrityFlag[], existingKeys: ReadonlySet<string>): IntegrityFlag[] {
  const seen = new Set(existingKeys);
  return found.filter((f) => (seen.has(f.dedupeKey) ? false : (seen.add(f.dedupeKey), true)));
}
