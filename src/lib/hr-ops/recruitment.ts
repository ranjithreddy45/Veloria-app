// ============================================================
// HR-ops recruitment rules (spec 6.1–6.3) — pure, unit-tested. Nothing here
// reads the database or the clock: the server passes rows and "now".
//
//  • the two linked pipelines: the position (requisition) and the candidate
//    (16 stages + 5 exits), mapped onto the ATS's smaller RecAppStage enum;
//  • stage moves: exits need a reason, skipping a mandatory stage needs an
//    approval, optional stages per band;
//  • hiring deadlines in calendar days (end of the IST day), milestones from
//    the stage history, delay and inactivity detection (working days);
//  • management clocks in calendar hours and the time they cost HR;
//  • fair hiring: conflicts, approver resolution (open item 1), blind
//    scorecards, offer prerequisites, hard matches (phone/email only).
// ============================================================

import { addWorkingDays, istDayKey, istTime, shiftDayKey, workingMinutesBetween, type WorkCalendar } from "./calendar";
import { ESCALATION_LEVELS, ruleMinutes, type EscalationLevel, type ReminderRule } from "./engine";
import type { HrOpsRole } from "./access";

// ------------------------------------------------------------
// Stages
// ------------------------------------------------------------
export const SPEC_STAGES = [
  "SOURCED",
  "RESUME_SCREENING",
  "HR_SCREENING",
  "INTERVIEW_SCHEDULED",
  "INTERVIEW_COMPLETED",
  "ASSESSMENT_COMPLETED",
  "REFERENCE_VERIFICATION",
  "SHORTLISTED",
  "SALARY_NEGOTIATION",
  "OFFER_RELEASED",
  "OFFER_ACCEPTED",
  "JOINING_CONFIRMED",
  "JOINED",
  "ONBOARDING_COMPLETED",
  "PROBATION_REVIEW",
  "CONFIRMATION",
] as const;
export type SpecStage = (typeof SPEC_STAGES)[number];

export const EXIT_STAGES = ["REJECTED", "WITHDRAWN", "NO_SHOW", "OFFER_DECLINED", "FAILED_TO_JOIN"] as const;
export type ExitStage = (typeof EXIT_STAGES)[number];
export type AnyStage = SpecStage | ExitStage;

export const STAGE_LABEL: Record<AnyStage, string> = {
  SOURCED: "Sourced",
  RESUME_SCREENING: "Resume screening",
  HR_SCREENING: "HR screening",
  INTERVIEW_SCHEDULED: "Interview scheduled",
  INTERVIEW_COMPLETED: "Interview completed",
  ASSESSMENT_COMPLETED: "Assessment completed",
  REFERENCE_VERIFICATION: "Reference verification",
  SHORTLISTED: "Shortlisted",
  SALARY_NEGOTIATION: "Salary negotiation",
  OFFER_RELEASED: "Offer released",
  OFFER_ACCEPTED: "Offer accepted",
  JOINING_CONFIRMED: "Joining confirmed",
  JOINED: "Joined",
  ONBOARDING_COMPLETED: "Onboarding completed",
  PROBATION_REVIEW: "Probation review",
  CONFIRMATION: "Confirmation",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  NO_SHOW: "Interview no-show",
  OFFER_DECLINED: "Offer declined",
  FAILED_TO_JOIN: "Failed to join",
};

export const isSpecStage = (s: string | null | undefined): s is SpecStage => !!s && (SPEC_STAGES as readonly string[]).includes(s);
export const isExitStage = (s: string | null | undefined): s is ExitStage => !!s && (EXIT_STAGES as readonly string[]).includes(s);
export const isAnyStage = (s: string | null | undefined): s is AnyStage => isSpecStage(s) || isExitStage(s);
export const stageRank = (s: SpecStage): number => SPEC_STAGES.indexOf(s);

/** The spine — never optional for any band. */
const SPINE: SpecStage[] = ["SOURCED", "INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED", "OFFER_RELEASED", "OFFER_ACCEPTED", "JOINED"];
/** Stages a band may make optional (spec 6.1 "stages can be made optional by role band"). */
export const SKIPPABLE_STAGES: SpecStage[] = SPEC_STAGES.filter((s) => !SPINE.includes(s));

/** The ATS's own application stages (RecAppStage). */
export const LEGACY_APP_STAGES = ["SCREENING", "SUBMISSIONS", "INTERVIEW", "OFFERED", "HIRED", "REJECTED", "ARCHIVED"] as const;
export type LegacyAppStage = (typeof LEGACY_APP_STAGES)[number];

/** Where each spec stage shows in the ATS's own screens (the coarse RecAppStage). */
export function legacyStageFor(s: AnyStage): LegacyAppStage {
  switch (s) {
    case "SOURCED":
    case "RESUME_SCREENING":
      return "SCREENING";
    case "HR_SCREENING":
      return "SUBMISSIONS";
    case "OFFER_RELEASED":
    case "OFFER_ACCEPTED":
    case "JOINING_CONFIRMED":
      return "OFFERED";
    case "JOINED":
    case "ONBOARDING_COMPLETED":
    case "PROBATION_REVIEW":
    case "CONFIRMATION":
      return "HIRED";
    case "REJECTED":
    case "NO_SHOW":
      return "REJECTED";
    case "WITHDRAWN":
    case "OFFER_DECLINED":
    case "FAILED_TO_JOIN":
      return "ARCHIVED";
    default:
      return "INTERVIEW"; // INTERVIEW_SCHEDULED … SALARY_NEGOTIATION
  }
}

/** The spec stage an application is at: its recorded one, else a reading of its ATS stage (applications made before the switch). */
export function currentStage(hrStage: string | null | undefined, legacy: string): AnyStage {
  if (isAnyStage(hrStage)) return hrStage;
  return LEGACY_ENTRY[legacy as LegacyAppStage] ?? "SOURCED";
}

/** The spec stage a pick in the ATS's own stage menu means. */
const LEGACY_ENTRY: Record<LegacyAppStage, AnyStage> = {
  SCREENING: "SOURCED",
  SUBMISSIONS: "HR_SCREENING",
  INTERVIEW: "INTERVIEW_SCHEDULED",
  OFFERED: "OFFER_RELEASED",
  HIRED: "JOINED",
  REJECTED: "REJECTED",
  ARCHIVED: "WITHDRAWN",
};

/**
 * A pick in the ATS's stage menu, as a spec stage: no move when the current
 * stage already shows as that ATS stage; otherwise the first spec stage of it.
 */
export function targetForLegacyPick(current: AnyStage, picked: LegacyAppStage): AnyStage | null {
  if (legacyStageFor(current) === picked) return null;
  return picked === "SCREENING" ? "RESUME_SCREENING" : LEGACY_ENTRY[picked];
}

/** Exits and the stages each may leave from (none after joining: that is an employee exit, not a candidate one). */
const EXIT_FROM: Record<ExitStage, (s: SpecStage) => boolean> = {
  REJECTED: (s) => stageRank(s) < stageRank("JOINED"),
  WITHDRAWN: (s) => stageRank(s) < stageRank("JOINED"),
  NO_SHOW: (s) => s === "INTERVIEW_SCHEDULED",
  OFFER_DECLINED: (s) => s === "OFFER_RELEASED" || s === "OFFER_ACCEPTED",
  FAILED_TO_JOIN: (s) => s === "OFFER_ACCEPTED" || s === "JOINING_CONFIRMED",
};

export interface MoveCheck {
  ok: boolean;
  error?: string;
  /** Mandatory stages the move jumps over. */
  skipped: SpecStage[];
  /** Ok only with an approval of this exact skip. */
  needsApproval: boolean;
  backward: boolean;
  /** Counts as meaningful activity (spec 6.2): a forward move or an exit. */
  meaningful: boolean;
}

const fail = (error: string, extra: Partial<MoveCheck> = {}): MoveCheck => ({ ok: false, error, skipped: [], needsApproval: false, backward: false, meaningful: false, ...extra });
export const MIN_REASON = 5;

/** Is this stage move allowed (spec 6.1)? */
export function checkMove(p: { from: AnyStage; to: AnyStage; optionalStages: readonly string[]; reason?: string | null; approvedSkip?: boolean }): MoveCheck {
  const reason = (p.reason ?? "").trim();
  if (p.from === p.to) return fail("The candidate is already at that stage.");
  if (isExitStage(p.from)) return fail(`The candidate has left this process (${STAGE_LABEL[p.from]}). Add a new application to restart.`);
  if (isExitStage(p.to)) {
    if (!EXIT_FROM[p.to](p.from)) return fail(`"${STAGE_LABEL[p.to]}" doesn't apply at "${STAGE_LABEL[p.from]}".`);
    if (reason.length < MIN_REASON) return fail(`Give the reason for "${STAGE_LABEL[p.to]}" — it is mandatory.`);
    return { ok: true, skipped: [], needsApproval: false, backward: false, meaningful: true };
  }
  const a = stageRank(p.from);
  const b = stageRank(p.to);
  if (b < a) {
    if (a >= stageRank("JOINED") && b < stageRank("JOINED")) return fail("A candidate who has joined can't be moved back before joining.");
    if (reason.length < MIN_REASON) return fail("Moving a candidate back needs a reason.");
    return { ok: true, skipped: [], needsApproval: false, backward: true, meaningful: false };
  }
  const skipped = SPEC_STAGES.slice(a + 1, b).filter((s) => !p.optionalStages.includes(s));
  if (skipped.length && !p.approvedSkip) {
    return fail(`This skips ${skipped.map((s) => STAGE_LABEL[s]).join(", ")} — a mandatory stage for this band. Request approval.`, { skipped, needsApproval: true });
  }
  return { ok: true, skipped, needsApproval: false, backward: false, meaningful: true };
}

/** Furthest stage reachable from `from` towards `to` without skipping a mandatory stage (for "the system ticks it itself"). */
export function canAutoAdvance(from: AnyStage, to: SpecStage, optionalStages: readonly string[]): boolean {
  if (!isSpecStage(from) || stageRank(to) <= stageRank(from)) return false;
  return SPEC_STAGES.slice(stageRank(from) + 1, stageRank(to)).every((s) => optionalStages.includes(s));
}

// ------------------------------------------------------------
// Band policy and deadlines (spec 6.2) — calendar days
// ------------------------------------------------------------
export const BANDS = ["A", "B", "C", "D", "LAUNCH"] as const;
export type Band = (typeof BANDS)[number];
export type Urgency = "NORMAL" | "URGENT";
export type Complexity = "STANDARD" | "COMPLEX";

export const BAND_LABEL: Record<Band, string> = {
  A: "A · Frontline",
  B: "B · Executive",
  C: "C · Manager",
  D: "D · Head",
  LAUNCH: "New venue launch",
};

export interface BandPolicy {
  key: string;
  band: Band;
  urgency: Urgency | null;
  complexity: Complexity | null;
  shortlistDays: number;
  offerDays: number;
  joinDays: number;
  countFrom: "APPROVAL" | "SIGNING";
  optionalStages: string[];
  active: boolean;
}

export const policyKey = (band: Band, urgency: Urgency | null, complexity: Complexity | null) => `${band}|${urgency ?? "*"}|${complexity ?? "*"}`;

/** The spec 6.2 table (HR Manager's charter). New venue launch: shortlist from the bench, 3 / 7 days from signing. */
export const DEFAULT_BAND_POLICIES: BandPolicy[] = [
  { band: "A", shortlistDays: 2, offerDays: 5, joinDays: 7, countFrom: "APPROVAL", optionalStages: ["ASSESSMENT_COMPLETED", "REFERENCE_VERIFICATION", "SALARY_NEGOTIATION"] },
  { band: "B", shortlistDays: 4, offerDays: 12, joinDays: 21, countFrom: "APPROVAL", optionalStages: ["REFERENCE_VERIFICATION"] },
  { band: "C", shortlistDays: 7, offerDays: 25, joinDays: 45, countFrom: "APPROVAL", optionalStages: [] },
  { band: "D", shortlistDays: 10, offerDays: 40, joinDays: 75, countFrom: "APPROVAL", optionalStages: [] },
  { band: "LAUNCH", shortlistDays: 0, offerDays: 3, joinDays: 7, countFrom: "SIGNING", optionalStages: ["RESUME_SCREENING", "HR_SCREENING", "ASSESSMENT_COMPLETED", "REFERENCE_VERIFICATION"] },
].map((p) => ({ ...p, band: p.band as Band, urgency: null, complexity: null, active: true, key: policyKey(p.band as Band, null, null), countFrom: p.countFrom as "APPROVAL" | "SIGNING" }));

/** The most specific active policy for a band, urgency and complexity (a row naming a different value never applies). */
export function pickPolicy<P extends Pick<BandPolicy, "band" | "urgency" | "complexity" | "active">>(rows: P[], band: Band, urgency: Urgency, complexity: Complexity): P | null {
  let best: P | null = null;
  let bestScore = -1;
  for (const r of rows) {
    if (!r.active || r.band !== band) continue;
    if (r.urgency != null && r.urgency !== urgency) continue;
    if (r.complexity != null && r.complexity !== complexity) continue;
    const score = (r.urgency != null ? 1 : 0) + (r.complexity != null ? 1 : 0);
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

export function checkPolicy(p: Pick<BandPolicy, "shortlistDays" | "offerDays" | "joinDays" | "optionalStages">): string | null {
  const days = [p.shortlistDays, p.offerDays, p.joinDays];
  if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 365)) return "Days are whole numbers from 0 to 365.";
  if (p.shortlistDays > p.offerDays || p.offerDays > p.joinDays) return "Deadlines must run in order: shortlist ≤ offer accepted ≤ joined.";
  if (p.joinDays < 1) return "Joining needs at least one day.";
  const bad = p.optionalStages.filter((s) => !(SKIPPABLE_STAGES as string[]).includes(s));
  if (bad.length) return `These stages can never be optional: ${bad.join(", ")}.`;
  return null;
}

/** A calendar-day deadline: the end (23:59 IST) of the day N days after the start's IST day. */
export function dayDeadline(start: Date, days: number): Date {
  return istTime(shiftDayKey(istDayKey(start), days), "23:59");
}

export function deadlinesFrom(start: Date, p: Pick<BandPolicy, "shortlistDays" | "offerDays" | "joinDays">) {
  return { shortlistDueAt: dayDeadline(start, p.shortlistDays), offerDueAt: dayDeadline(start, p.offerDays), joinDueAt: dayDeadline(start, p.joinDays) };
}

/** When the hiring clock starts: approval, or — for a new venue launch — the signing date. */
export function clockStart(p: { countFrom: string; approvedAt: Date; signingDate: Date | null }): Date {
  return p.countFrom === "SIGNING" && p.signingDate ? p.signingDate : p.approvedAt;
}

// ------------------------------------------------------------
// Requisition status (position pipeline)
// ------------------------------------------------------------
export const REQ_STATUSES = ["RAISED", "APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING", "ON_HOLD", "FILLED", "CANCELLED"] as const;
export type ReqStatus = (typeof REQ_STATUSES)[number];
export const REQ_STATUS_LABEL: Record<ReqStatus, string> = {
  RAISED: "Waiting for approval",
  APPROVED: "Approved",
  JD_FINALISED: "JD finalised",
  PUBLISHED: "Published",
  SOURCING: "Sourcing",
  ON_HOLD: "On hold",
  FILLED: "Filled",
  CANCELLED: "Cancelled",
};
/** The hiring clock runs, delays and inactivity are checked. */
export const ACTIVE_REQ: ReqStatus[] = ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"];
export const isActiveReq = (s: string) => (ACTIVE_REQ as string[]).includes(s);

/** The furthest position step reached — the status a requisition is in while active (or goes back to after a hold). */
export function furthestStep(p: { jdFinalisedAt: Date | null; publishedAt: Date | null; hasCandidates: boolean }): ReqStatus {
  if (p.hasCandidates) return "SOURCING";
  if (p.publishedAt) return "PUBLISHED";
  if (p.jdFinalisedAt) return "JD_FINALISED";
  return "APPROVED";
}

// ------------------------------------------------------------
// Milestones from the stage history, deadline states, inactivity
// ------------------------------------------------------------
export interface StageHit {
  applicationId: string | null;
  toStage: string | null;
  createdAt: Date;
}

/**
 * When the first shortlist happened, and when enough candidates (one per
 * position) had ever accepted and ever joined. "Ever": a candidate who
 * accepted and then failed to join still counts as an acceptance.
 */
export function milestonesFromHistory(events: StageHit[], positions: number) {
  const reach = (stage: SpecStage) => {
    const first = new Map<string, number>();
    for (const e of events) {
      if (!e.applicationId || !isSpecStage(e.toStage) || stageRank(e.toStage) < stageRank(stage)) continue;
      const t = e.createdAt.getTime();
      if (!first.has(e.applicationId) || t < first.get(e.applicationId)!) first.set(e.applicationId, t);
    }
    return [...first.values()].sort((a, b) => a - b);
  };
  const n = Math.max(1, positions);
  const at = (xs: number[], i: number) => (xs.length > i ? new Date(xs[i]) : null);
  return { firstShortlistAt: at(reach("SHORTLISTED"), 0), offersAcceptedAt: at(reach("OFFER_ACCEPTED"), n - 1), joinedAt: at(reach("JOINED"), n - 1) };
}

export type DeadlineKind = "SHORTLIST_DUE" | "OFFER_DUE" | "JOIN_DUE";
export const DELAY_LABEL: Record<DeadlineKind | "INACTIVE", string> = {
  SHORTLIST_DUE: "First shortlist",
  OFFER_DUE: "Offer accepted",
  JOIN_DUE: "Joined",
  INACTIVE: "No meaningful activity",
};

export interface DeadlineState {
  kind: DeadlineKind;
  dueAt: Date;
  metAt: Date | null;
  breached: boolean;
  /** Minutes past the deadline (to when it was met, or now). */
  lateMinutes: number;
  /** Whole calendar days left (negative = days over), counted on IST dates. */
  daysLeft: number;
}

export function deadlineStates(
  r: { shortlistDueAt: Date | null; offerDueAt: Date | null; joinDueAt: Date | null; firstShortlistAt: Date | null; offersAcceptedAt: Date | null; joinedAt: Date | null },
  now: Date,
): DeadlineState[] {
  const rows: [DeadlineKind, Date | null, Date | null][] = [
    ["SHORTLIST_DUE", r.shortlistDueAt, r.firstShortlistAt],
    ["OFFER_DUE", r.offerDueAt, r.offersAcceptedAt],
    ["JOIN_DUE", r.joinDueAt, r.joinedAt],
  ];
  return rows
    .filter((x): x is [DeadlineKind, Date, Date | null] => x[1] != null)
    .map(([kind, dueAt, metAt]) => {
      const end = metAt ?? now;
      const late = Math.max(0, Math.floor((end.getTime() - dueAt.getTime()) / 60_000));
      const daysLeft = Math.round((Date.parse(`${istDayKey(dueAt)}T00:00:00Z`) - Date.parse(`${istDayKey(now)}T00:00:00Z`)) / 86_400_000);
      return { kind, dueAt, metAt, breached: end > dueAt, lateMinutes: late, daysLeft };
    });
}

/** Spec 6.2: meaningful = a candidate moved stage, was added, was interviewed or received an offer. A note is not. */
export const MEANINGFUL_KINDS = ["ADDED", "STAGE", "EXIT", "INTERVIEW_HELD", "OFFER"] as const;
export function isMeaningful(kind: string, backward = false): boolean {
  return (MEANINGFUL_KINDS as readonly string[]).includes(kind) && !(kind === "STAGE" && backward);
}

/** No meaningful activity for N working days of the owner's calendar since `lastActivityAt`. */
export function inactivityState(p: { lastActivityAt: Date; cal: WorkCalendar; now: Date; days: number }): { inactive: boolean; since: Date } {
  const since = addWorkingDays(p.cal, p.lastActivityAt, p.days);
  return { inactive: p.now >= since, since };
}

/** Escalation levels reached for a delay that began at `since` (Phase 2's rules: 1/2/3 working days → manager/management/CEO). */
export function escalationReached(rules: ReminderRule[], cal: WorkCalendar, since: Date, now: Date): EscalationLevel[] {
  if (now <= since) return [];
  const minutes = workingMinutesBetween(cal, since, now);
  const levelOf: Record<string, EscalationLevel> = { ESCALATE_MANAGER: "MANAGER", ESCALATE_MANAGEMENT: "MANAGEMENT", ESCALATE_CEO: "CEO" };
  return rules
    .filter((r) => r.active && levelOf[r.trigger] && minutes >= ruleMinutes(r, cal))
    .map((r) => levelOf[r.trigger])
    .sort((a, b) => ESCALATION_LEVELS.indexOf(a) - ESCALATION_LEVELS.indexOf(b));
}

// ------------------------------------------------------------
// Management clocks — calendar hours (spec 6.2)
// ------------------------------------------------------------
export type ClockKind = "REQUISITION_DECISION" | "INTERVIEW_SLOT" | "FEEDBACK";
export const CLOCK_DEFAULT_HOURS: Record<ClockKind, number> = { REQUISITION_DECISION: 24, INTERVIEW_SLOT: 48, FEEDBACK: 24 };
export const CLOCK_LABEL: Record<ClockKind, string> = {
  REQUISITION_DECISION: "Requisition decision",
  INTERVIEW_SLOT: "Interview slot after shortlist",
  FEEDBACK: "Written interview feedback",
};

export function clockDueAt(startedAt: Date, hours: number): Date {
  return new Date(startedAt.getTime() + hours * 3_600_000);
}

/** Minutes past the clock's due time — lost to management, not to HR. */
export function clockLostMinutes(c: { dueAt: Date; metAt: Date | null }, now: Date): number {
  return Math.max(0, Math.floor(((c.metAt ?? now).getTime() - c.dueAt.getTime()) / 60_000));
}

/**
 * HR's share of a missed deadline: the lateness minus the management time
 * lost before the milestone was met (overlapping clocks counted once).
 */
export function hrAttributableLateMinutes(d: { dueAt: Date; metAt: Date | null }, clocks: { dueAt: Date; metAt: Date | null }[], now: Date): number {
  const end = (d.metAt ?? now).getTime();
  const late = Math.max(0, Math.floor((end - d.dueAt.getTime()) / 60_000));
  if (!late) return 0;
  const spans = clocks
    .map((c) => [c.dueAt.getTime(), Math.min((c.metAt ?? now).getTime(), end)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let lost = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of spans) {
    if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b);
    else {
      if (cur) lost += cur[1] - cur[0];
      cur = [a, b];
    }
  }
  if (cur) lost += cur[1] - cur[0];
  return Math.max(0, late - Math.floor(lost / 60_000));
}

// ------------------------------------------------------------
// Fair hiring (spec 6.3)
// ------------------------------------------------------------
export interface ConflictRow {
  userId: string | null;
  status: "OPEN" | "CONFIRMED" | "DISMISSED";
}

/** A declared or referral conflict, or a hard match not yet dismissed, blocks the person — everyone, founders included. */
export function isConflicted(conflicts: ConflictRow[], userId: string): boolean {
  return conflicts.some((c) => c.userId === userId && c.status !== "DISMISSED");
}

export type ApprovalKind = "SKIP_STAGE" | "OFFER_DEPT_HEAD" | "OFFER_BUDGET" | "OFFER_ABOVE_BAND" | "OFFER_LETTER" | "REQUISITION";
export const APPROVAL_LABEL: Record<ApprovalKind, string> = {
  SKIP_STAGE: "Skip a mandatory stage",
  OFFER_DEPT_HEAD: "Department-head approval",
  OFFER_BUDGET: "Salary and budget approval",
  OFFER_ABOVE_BAND: "Above-band offer (management)",
  OFFER_LETTER: "Offer-letter approval",
  REQUISITION: "Requisition",
};

const MGMT: HrOpsRole[] = ["CEO", "MANAGEMENT"];
const APPROVER_ROLES: Record<ApprovalKind, HrOpsRole[]> = {
  REQUISITION: MGMT,
  SKIP_STAGE: MGMT,
  OFFER_BUDGET: MGMT,
  OFFER_ABOVE_BAND: MGMT,
  OFFER_DEPT_HEAD: ["DEPARTMENT_HEAD"],
  OFFER_LETTER: ["HR_HEAD", ...MGMT],
};

export interface ApproverResolution {
  approvers: string[];
  /** Nobody unconflicted can approve: the approval stays blocked (open item 1). */
  blocked: boolean;
  /** Department heads were all conflicted or absent; management approves instead. */
  fellBack: boolean;
  why: string | null;
}

/**
 * Who may decide an approval: holders of the approver roles for its company,
 * never the requester, never anyone conflicted with the candidate. Open item 1:
 * when the MD is conflicted, another Management holder approves; if there is
 * none, the approval stays blocked. A department-head approval falls back to
 * management when no department head is free to decide.
 */
export function resolveApprovers(kind: ApprovalKind, p: { holders: { userId: string; role: HrOpsRole }[]; conflicted: ReadonlySet<string>; requesterId: string | null }): ApproverResolution {
  const pick = (roles: HrOpsRole[]) =>
    Array.from(new Set(p.holders.filter((h) => roles.includes(h.role) && h.userId !== p.requesterId && !p.conflicted.has(h.userId)).map((h) => h.userId)));
  let approvers = pick(APPROVER_ROLES[kind]);
  let fellBack = false;
  if (!approvers.length && kind === "OFFER_DEPT_HEAD") {
    approvers = pick(MGMT);
    fellBack = true;
  }
  if (approvers.length) return { approvers, blocked: false, fellBack, why: null };
  const anyHolder = p.holders.some((h) => (kind === "OFFER_DEPT_HEAD" ? [...APPROVER_ROLES[kind], ...MGMT] : APPROVER_ROLES[kind]).includes(h.role) && h.userId !== p.requesterId);
  return {
    approvers: [],
    blocked: true,
    fellBack,
    why: anyHolder ? "Every person who could approve this is conflicted with the candidate — it stays blocked until someone unconflicted holds the role." : "Nobody holds the role that approves this (other than the person asking).",
  };
}

/** Blind scorecards: an interviewer who still owes a scorecard for this candidate sees only their own. */
export function scorecardVisibility(p: {
  viewerUserId: string;
  interviews: { id: string; interviewerId: string | null; status: string }[];
  scorecards: { interviewId: string; interviewerUserId: string }[];
}): { seeOthers: boolean; owes: string[] } {
  const owes = p.interviews
    .filter((i) => i.interviewerId === p.viewerUserId && i.status !== "CANCELLED" && !p.scorecards.some((s) => s.interviewId === i.id && s.interviewerUserId === p.viewerUserId))
    .map((i) => i.id);
  return { seeOthers: owes.length === 0, owes };
}

export const SCORE_CRITERIA = ["Role knowledge", "Communication", "Problem solving", "Attitude and reliability", "Culture fit"] as const;
export const RECOMMENDATIONS = ["STRONG_YES", "YES", "NO", "STRONG_NO"] as const;
export const RECOMMENDATION_LABEL: Record<(typeof RECOMMENDATIONS)[number], string> = { STRONG_YES: "Strong yes", YES: "Yes", NO: "No", STRONG_NO: "Strong no" };

export type OfferApprovalKind = "OFFER_DEPT_HEAD" | "OFFER_BUDGET" | "OFFER_ABOVE_BAND" | "OFFER_LETTER";

/** An offer is above the band when its CTC is over the requisition's band top — or when no band top was set (the safe side). */
export function isAboveBand(ctc: number, bandMax: number | null): boolean {
  return bandMax == null || ctc > bandMax;
}

/** Spec 6.3: department-head approval, salary and budget approval, a documented selection reason, offer-letter approval; above the band, management too. */
export function offerPrerequisites(p: { selectionReason: string | null; approvals: Partial<Record<OfferApprovalKind, string>>; aboveBand: boolean }): { ready: boolean; missing: string[]; required: OfferApprovalKind[] } {
  const required: OfferApprovalKind[] = ["OFFER_DEPT_HEAD", "OFFER_BUDGET", "OFFER_LETTER", ...(p.aboveBand ? (["OFFER_ABOVE_BAND"] as const) : [])];
  const missing: string[] = [];
  if ((p.selectionReason ?? "").trim().length < 10) missing.push("Documented selection reason");
  for (const k of required) if (p.approvals[k] !== "APPROVED") missing.push(APPROVAL_LABEL[k]);
  return { ready: missing.length === 0, missing, required };
}

/** Digits only, the last 10 (Indian mobile without the country code); null when too short to mean anything. */
export function normalisePhone(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length < 7) return null;
  return d.slice(-10);
}

export function normaliseEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  return e.includes("@") ? e : null;
}

export interface EmployeeContact {
  employeeId: string;
  userId: string | null;
  /** The employee's own phone and their emergency contacts' phones. */
  phones: (string | null)[];
  emails: (string | null)[];
}

/** Possible undeclared links from hard matches only — a phone or email equal to an employee's record. Never a surname (spec 6.3). */
export function hardMatches(c: { phone: string | null; email: string | null }, employees: EmployeeContact[]): { employeeId: string; userId: string | null; field: "phone" | "email" }[] {
  const phone = normalisePhone(c.phone);
  const email = normaliseEmail(c.email);
  const out: { employeeId: string; userId: string | null; field: "phone" | "email" }[] = [];
  for (const e of employees) {
    if (phone && e.phones.some((x) => normalisePhone(x) === phone)) out.push({ employeeId: e.employeeId, userId: e.userId, field: "phone" });
    if (email && e.emails.some((x) => normaliseEmail(x) === email)) out.push({ employeeId: e.employeeId, userId: e.userId, field: "email" });
  }
  return out;
}

export const isReferral = (source: string | null | undefined) => /referr/i.test(source ?? "");

/** What is still missing from a candidate's mandatory record (spec 6.3): source, referral name if referred, the relationship declaration. */
export function candidateDeclarationGaps(p: { source: string | null; referralName: string | null; hasDeclaration: boolean }): string[] {
  const gaps: string[] = [];
  if (!(p.source ?? "").trim()) gaps.push("Source");
  if (isReferral(p.source) && !(p.referralName ?? "").trim()) gaps.push("Referral name");
  if (!p.hasDeclaration) gaps.push("Relationship declaration");
  return gaps;
}

/** Bench readiness per repeat role (KPI 5a reads this in Phase 5). */
export function benchReady(active: number, target: number): boolean {
  return active >= target;
}
