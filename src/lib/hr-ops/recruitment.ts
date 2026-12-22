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

/**
 * The status moves a requisition may make (the database enforces the same,
 * D72): raised → approved or cancelled; while running only forward through the
 * position steps, or to on hold, filled or cancelled; from hold back to a
 * running step or cancelled; filled and cancelled are final.
 */
export function allowedStatusMove(from: ReqStatus, to: ReqStatus): boolean {
  if (from === to) return true;
  if (from === "FILLED" || from === "CANCELLED") return false;
  if (from === "RAISED") return to === "APPROVED" || to === "CANCELLED";
  if (from === "ON_HOLD") return isActiveReq(to) || to === "CANCELLED";
  if (to === "ON_HOLD" || to === "FILLED" || to === "CANCELLED") return true;
  return isActiveReq(to) && ACTIVE_REQ.indexOf(to) > ACTIVE_REQ.indexOf(from);
}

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
  r: {
    shortlistDueAt: Date | null; offerDueAt: Date | null; joinDueAt: Date | null; firstShortlistAt: Date | null; offersAcceptedAt: Date | null; joinedAt: Date | null;
    /** A filled or cancelled requisition stops counting at its close; one on hold at the start of the hold (its deadlines move on resume). */
    closedAt?: Date | null; heldAt?: Date | null;
  },
  nowIn: Date,
): DeadlineState[] {
  const stop = r.closedAt ?? r.heldAt ?? null;
  const now = stop && stop < nowIn ? stop : nowIn;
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

/** Spec 6.2: meaningful = a candidate moved stage (any direction), was added, was interviewed or received an offer. A note is not. */
export const MEANINGFUL_KINDS = ["ADDED", "STAGE", "EXIT", "INTERVIEW_HELD", "OFFER"] as const;
export function isMeaningful(kind: string): boolean {
  return (MEANINGFUL_KINDS as readonly string[]).includes(kind);
}

/** No meaningful activity for N working days of the owner's calendar since `lastActivityAt`. */
export function inactivityState(p: { lastActivityAt: Date; cal: WorkCalendar; now: Date; days: number }): { inactive: boolean; since: Date } {
  const since = addWorkingDays(p.cal, p.lastActivityAt, p.days);
  return { inactive: p.now >= since, since };
}

/**
 * How far back the working-minute count looks. Escalation thresholds are a
 * few working days; a year holds far more than any of them, so a delay older
 * than this has passed every level. Counting from 2020 would otherwise scan
 * thousands of days and hit the calendar's range limit (D68).
 */
export const ESCALATION_SCAN_DAYS = 366;

/** Escalation levels reached for a delay that began at `since` (Phase 2's rules: 1/2/3 working days → manager/management/CEO). */
export function escalationReached(rules: ReminderRule[], cal: WorkCalendar, since: Date, now: Date): EscalationLevel[] {
  if (now <= since) return [];
  const floor = new Date(now.getTime() - ESCALATION_SCAN_DAYS * 86_400_000);
  const minutes = workingMinutesBetween(cal, since > floor ? since : floor, now);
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

export interface Interval {
  from: Date;
  /** null = still open (to "now"). */
  to: Date | null;
}

/** Time on hold, from the requisition's history: each HELD up to the next RESUMED (or still on hold). */
export function holdIntervals(events: { kind: string; createdAt: Date }[], heldAt: Date | null): Interval[] {
  const out: Interval[] = [];
  let open: Date | null = null;
  for (const e of [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (e.kind === "HELD" && !open) open = e.createdAt;
    else if (e.kind === "RESUMED" && open) {
      out.push({ from: open, to: e.createdAt });
      open = null;
    }
  }
  if (open || heldAt) out.push({ from: open ?? heldAt!, to: null });
  return out;
}

type Span = [number, number];

function mergeSpans(spans: Span[]): Span[] {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Span[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The parts of `spans` outside every interval in `cut`. */
function subtractSpans(spans: Span[], cut: Span[]): Span[] {
  let out = mergeSpans(spans);
  for (const [ca, cb] of mergeSpans(cut)) {
    out = out.flatMap(([a, b]): Span[] => (cb <= a || ca >= b ? [[a, b]] : ([[a, Math.min(b, ca)], [Math.max(a, cb), b]] as Span[]).filter(([x, y]) => y > x)));
  }
  return out;
}

const spanMinutes = (spans: Span[]) => Math.floor(spans.reduce((t, [a, b]) => t + (b - a), 0) / 60_000);
const holdSpans = (holds: Interval[], now: Date): Span[] => holds.map((h) => [h.from.getTime(), (h.to ?? now).getTime()]);

export interface ClockRow {
  kind: ClockKind;
  dueAt: Date;
  metAt: Date | null;
  /** Set when the requisition was filled or cancelled with the clock still open. */
  closedAt?: Date | null;
}

/** When a clock stopped: met, closed with its requisition, or still running. */
export const clockEnd = (c: ClockRow, now: Date): Date => c.metAt ?? c.closedAt ?? now;

/** Minutes past the clock's due time, to when it was met or closed, leaving out time on hold. */
export function clockLostMinutes(c: ClockRow, now: Date, holds: Interval[] = []): number {
  return spanMinutes(subtractSpans([[c.dueAt.getTime(), clockEnd(c, now).getTime()]], holdSpans(holds, now)));
}

/**
 * Spec 6.2: only management's clocks are excluded from HR's figures. A clock
 * counts as management time when nobody owns it (a requisition decision), or
 * when its owner holds CEO, Management or Department Head and isn't the
 * requisition's owner — an interviewer or hiring manager who is HR itself
 * doesn't excuse HR (D70).
 */
export function isManagementClock(c: { ownerUserId: string | null }, p: { managementUserIds: ReadonlySet<string>; requisitionOwnerId: string }): boolean {
  if (!c.ownerUserId) return true;
  return c.ownerUserId !== p.requisitionOwnerId && p.managementUserIds.has(c.ownerUserId);
}

/**
 * HR's share of a missed deadline: the lateness minus the management time lost
 * while the hiring clock ran (D69).
 *  • The requisition-decision clock is left out: it runs before the hiring clock starts.
 *  • Each clock counts only after the hiring clock started (`clockStartAt`).
 *  • Time on hold is left out: the deadlines already moved by it.
 *  • Only clocks marked as management time count (`isManagementClock`); overlapping ones count once.
 */
export function hrAttributableLateMinutes(
  d: { dueAt: Date; metAt: Date | null },
  clocks: (ClockRow & { management: boolean })[],
  p: { clockStartAt: Date | null; holds: Interval[] },
  now: Date,
): number {
  const end = (d.metAt ?? now).getTime();
  const late = Math.max(0, Math.floor((end - d.dueAt.getTime()) / 60_000));
  if (!late) return 0;
  const floor = p.clockStartAt?.getTime() ?? -Infinity;
  const spans: Span[] = clocks
    .filter((c) => c.management && c.kind !== "REQUISITION_DECISION")
    .map((c) => [Math.max(c.dueAt.getTime(), floor), Math.min(clockEnd(c, now).getTime(), end)]);
  const lost = spanMinutes(subtractSpans(spans, holdSpans(p.holds, now)));
  return Math.max(0, late - lost);
}

/**
 * The spans `hrAttributableLateMinutes` takes off a deadline, one per piece of
 * each management clock (D69): management clocks only, never the requisition
 * decision, from the later of the clock's due time and the hiring clock's
 * start, to when it was met or closed (or now), minus time on hold. Not
 * clipped to the deadline's end and not merged: the scorecard does both
 * (`excludedMinutes`), so each span can name its clock (spec 8.3, Phase 5).
 */
export function managementLostSpans<C extends ClockRow & { management: boolean }>(
  clocks: C[],
  p: { clockStartAt: Date | null; holds: Interval[] },
  now: Date,
): { clock: C; from: Date; to: Date }[] {
  const floor = p.clockStartAt?.getTime() ?? -Infinity;
  const cut = holdSpans(p.holds, now);
  return clocks
    .filter((c) => c.management && c.kind !== "REQUISITION_DECISION")
    .flatMap((c) => subtractSpans([[Math.max(c.dueAt.getTime(), floor), clockEnd(c, now).getTime()]], cut).map(([a, b]) => ({ clock: c, from: new Date(a), to: new Date(b) })));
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

/**
 * Department heads for an offer: DEPARTMENT_HEAD grants for that department
 * (in that company or every company). A grant without a department doesn't
 * make someone head of every department (D71). Unknown department → nobody,
 * so the approval falls back to management.
 */
export function departmentHeadsFor(
  grants: { userId: string; role: HrOpsRole; legalEntityId: string | null; departmentId: string | null; location: string | null }[],
  legalEntityId: string | null,
  departmentId: string | null,
): { userId: string; role: HrOpsRole }[] {
  if (!departmentId) return [];
  return grants
    .filter((g) => g.role === "DEPARTMENT_HEAD" && g.departmentId === departmentId && g.location == null && (g.legalEntityId == null || g.legalEntityId === legalEntityId))
    .map((g) => ({ userId: g.userId, role: g.role }));
}

/**
 * Spec 6.2/6.3: an offer is made, released or accepted, and a candidate hired,
 * only inside a running hiring process: an application of this candidate to
 * the offer's position, a running (approved, not held, not closed) requisition
 * for it, the candidate at Shortlisted or later and not exited, and an
 * independent evaluator in place when anyone is conflicted (D73). Null = fine.
 */
export function offerFrameGap(p: { hasOpening: boolean; stage: AnyStage | null; requisitionStatus: string | null; evaluatorGap: string | null }): string | null {
  if (!p.hasOpening) return "An offer must be for a position the candidate applied to — pick the job opening.";
  if (!p.stage) return "The candidate hasn't applied to this position — add the application first.";
  if (!p.requisitionStatus) return "This position has no requisition — raise one and have management approve it before making an offer.";
  if (!isActiveReq(p.requisitionStatus)) return p.requisitionStatus === "RAISED" ? "The requisition isn't approved yet." : `The requisition is ${p.requisitionStatus.toLowerCase().replace("_", " ")} — no offers while it isn't running.`;
  if (isExitStage(p.stage)) return "The candidate has left this process.";
  if (stageRank(p.stage) < stageRank("SHORTLISTED")) return "The candidate must be shortlisted before an offer.";
  return p.evaluatorGap;
}

/** The candidate may be hired (employee created) only from Offer accepted or Joining confirmed — reached only through an accepted offer (D58, D74). */
export const HIRE_FROM: readonly SpecStage[] = ["OFFER_ACCEPTED", "JOINING_CONFIRMED"];
export const canHireFrom = (stage: AnyStage | null) => !!stage && (HIRE_FROM as readonly string[]).includes(stage);

/** Stages a person never picks directly: they follow the offer (released, accepted) or the hire (joining confirmed, joined) — D58. */
export const FOLLOWING_STAGES: readonly SpecStage[] = ["OFFER_RELEASED", "OFFER_ACCEPTED", "JOINING_CONFIRMED", "JOINED"];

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

// ------------------------------------------------------------
// Hiring requests (go-live fixes): raising a requisition without an ATS opening
// ------------------------------------------------------------
export const MAX_REQUEST_POSITIONS = 50;

/**
 * Cross-field checks for raising a requisition, after the form's own types are
 * checked. Either an existing ATS opening is picked, or the role, department,
 * company and headcount are given, and the server makes the opening.
 * Null = fine; otherwise the first problem, in plain words.
 */
export function raiseGap(p: {
  jobOpeningId: string | null;
  role: string | null;
  departmentId: string | null;
  legalEntityId: string | null;
  positions: number | null;
  ownerUserId: string | null;
  reason: string;
  band: Band;
  signingDate: Date | null;
  benchRoleId: string | null;
}): string | null {
  if (!p.jobOpeningId) {
    const role = (p.role ?? "").trim();
    if (role.length < 2) return "Name the role (for example \"Banquet captain\").";
    if (role.length > 120) return "Keep the role name under 120 characters.";
    if (!p.departmentId) return "Pick the department.";
    if (!p.legalEntityId) return "Pick the company.";
    if (p.positions == null || !Number.isInteger(p.positions) || p.positions < 1 || p.positions > MAX_REQUEST_POSITIONS) return `Give the number of people needed (1 to ${MAX_REQUEST_POSITIONS}).`;
  }
  if (!p.ownerUserId) return "Pick the owner: the HR person or recruiter accountable for the deadlines.";
  if (p.reason.trim().length < 10) return "Give the business reason (at least 10 characters).";
  if (p.signingDate && isNaN(p.signingDate.getTime())) return "Invalid signing date.";
  if (p.band === "LAUNCH" && !p.signingDate) return "A new venue launch counts from the signing date — enter it.";
  if (p.band === "LAUNCH" && !p.benchRoleId) return "A new venue launch shortlists from the bench — pick the bench role.";
  return null;
}

const normDept = (x: string) => x.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The ATS opening's free-text department matched to a Department: by id, or
 * by name ignoring case and spacing ("  sales   team " = "Sales Team").
 * Null when the text is empty or matches none.
 */
export function matchDepartment(text: string | null | undefined, departments: readonly { id: string; name: string }[]): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const byId = departments.find((d) => d.id === t);
  if (byId) return byId.id;
  const n = normDept(t);
  return departments.find((d) => normDept(d.name) === n)?.id ?? null;
}

/** A requisition's department: the one chosen when it was raised, else the opening's text matched (rows raised before the choice existed). */
export function requisitionDepartment(chosen: string | null | undefined, matched: string | null): string | null {
  return chosen || matched;
}

/**
 * "Waiting for you" in hiring — the one count My Work and the approval centre
 * both show. Each item is counted once, wherever it is decided:
 *  • requisitions to approve or decline, possible conflicts to review and
 *    candidates who need an independent evaluator (management, on the
 *    recruitment approvals page);
 *  • approvals you may decide (on either page; counted once by id);
 *  • interviews you owe a scorecard for, and evaluator assignments you
 *    haven't declared on yet (on My part in hiring).
 */
export interface HiringWaiting {
  requisitions: number;
  approvals: number;
  conflicts: number;
  evaluatorsNeeded: number;
  interviews: number;
  evaluations: number;
  total: number;
}

export function hiringWaiting(p: {
  requisitionIds: readonly string[];
  decidableApprovalIds: readonly string[];
  reviewableConflictIds: readonly string[];
  needEvaluatorCandidateIds: readonly string[];
  owedInterviewIds: readonly string[];
  undeclaredEvaluationIds: readonly string[];
}): HiringWaiting {
  const n = (ids: readonly string[]) => new Set(ids).size;
  const w = {
    requisitions: n(p.requisitionIds),
    approvals: n(p.decidableApprovalIds),
    conflicts: n(p.reviewableConflictIds),
    evaluatorsNeeded: n(p.needEvaluatorCandidateIds),
    interviews: n(p.owedInterviewIds),
    evaluations: n(p.undeclaredEvaluationIds),
  };
  return { ...w, total: w.requisitions + w.approvals + w.conflicts + w.evaluatorsNeeded + w.interviews + w.evaluations };
}

/** "2 approvals, 1 scorecard" — what a hiring count is made of, in plain words. Empty when nothing waits. */
export function hiringWaitingParts(w: HiringWaiting): string[] {
  const part = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : null);
  return [
    part(w.requisitions, "requisition to decide", "requisitions to decide"),
    part(w.approvals, "approval", "approvals"),
    part(w.conflicts, "possible conflict to review", "possible conflicts to review"),
    part(w.evaluatorsNeeded, "candidate needing an evaluator", "candidates needing an evaluator"),
    part(w.interviews, "interview scorecard", "interview scorecards"),
    part(w.evaluations, "evaluation to declare on", "evaluations to declare on"),
  ].filter((x): x is string => !!x);
}
