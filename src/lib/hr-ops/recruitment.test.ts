import { describe, expect, it } from "vitest";
import { HR_DEFAULT_CALENDAR } from "./calendar";
import { DEFAULT_RULES } from "./engine";
import {
  DEFAULT_BAND_POLICIES,
  SPEC_STAGES,
  canAutoAdvance,
  candidateDeclarationGaps,
  checkMove,
  checkPolicy,
  clockDueAt,
  clockLostMinutes,
  clockStart,
  currentStage,
  dayDeadline,
  deadlineStates,
  deadlinesFrom,
  escalationReached,
  furthestStep,
  hardMatches,
  hrAttributableLateMinutes,
  inactivityState,
  isAboveBand,
  isConflicted,
  isMeaningful,
  legacyStageFor,
  milestonesFromHistory,
  offerPrerequisites,
  pickPolicy,
  resolveApprovers,
  scorecardVisibility,
  targetForLegacyPick,
  type BandPolicy,
} from "./recruitment";

const ist = (s: string) => new Date(`${s}+05:30`);
const A = DEFAULT_BAND_POLICIES.find((p) => p.band === "A")!;
const D = DEFAULT_BAND_POLICIES.find((p) => p.band === "D")!;

describe("stages and the ATS mapping", () => {
  it("has the spec's 16 candidate stages in order", () => {
    expect(SPEC_STAGES).toHaveLength(16);
    expect(SPEC_STAGES[0]).toBe("SOURCED");
    expect(SPEC_STAGES[7]).toBe("SHORTLISTED");
    expect(SPEC_STAGES[15]).toBe("CONFIRMATION");
  });
  it("maps every spec stage onto the ATS's own stages", () => {
    expect(legacyStageFor("RESUME_SCREENING")).toBe("SCREENING");
    expect(legacyStageFor("HR_SCREENING")).toBe("SUBMISSIONS");
    expect(legacyStageFor("SHORTLISTED")).toBe("INTERVIEW");
    expect(legacyStageFor("OFFER_ACCEPTED")).toBe("OFFERED");
    expect(legacyStageFor("PROBATION_REVIEW")).toBe("HIRED");
    expect(legacyStageFor("NO_SHOW")).toBe("REJECTED");
    expect(legacyStageFor("FAILED_TO_JOIN")).toBe("ARCHIVED");
  });
  it("reads an application made before the switch from its ATS stage", () => {
    expect(currentStage(null, "SCREENING")).toBe("SOURCED");
    expect(currentStage(null, "INTERVIEW")).toBe("INTERVIEW_SCHEDULED");
    expect(currentStage("SHORTLISTED", "INTERVIEW")).toBe("SHORTLISTED");
  });
  it("turns a pick in the ATS menu into a spec move, or none when it already shows there", () => {
    expect(targetForLegacyPick("SHORTLISTED", "INTERVIEW")).toBeNull();
    expect(targetForLegacyPick("SOURCED", "SCREENING")).toBeNull();
    expect(targetForLegacyPick("SOURCED", "SUBMISSIONS")).toBe("HR_SCREENING");
    expect(targetForLegacyPick("SHORTLISTED", "OFFERED")).toBe("OFFER_RELEASED");
    expect(targetForLegacyPick("SOURCED", "ARCHIVED")).toBe("WITHDRAWN");
  });
});

describe("stage moves (spec 6.1)", () => {
  const none: string[] = [];
  it("moves one step forward, meaningfully", () => {
    expect(checkMove({ from: "SOURCED", to: "RESUME_SCREENING", optionalStages: none })).toMatchObject({ ok: true, meaningful: true, skipped: [] });
  });
  it("needs approval to skip a mandatory stage, and allows it with one", () => {
    const r = checkMove({ from: "SOURCED", to: "INTERVIEW_SCHEDULED", optionalStages: none });
    expect(r).toMatchObject({ ok: false, needsApproval: true, skipped: ["RESUME_SCREENING", "HR_SCREENING"] });
    expect(checkMove({ from: "SOURCED", to: "INTERVIEW_SCHEDULED", optionalStages: none, approvedSkip: true }).ok).toBe(true);
  });
  it("lets a band skip its optional stages without approval", () => {
    expect(checkMove({ from: "INTERVIEW_COMPLETED", to: "SHORTLISTED", optionalStages: A.optionalStages }).ok).toBe(true);
    expect(checkMove({ from: "INTERVIEW_COMPLETED", to: "SHORTLISTED", optionalStages: D.optionalStages }).needsApproval).toBe(true);
  });
  it("requires a reason for every exit, and only from stages where it applies", () => {
    expect(checkMove({ from: "HR_SCREENING", to: "REJECTED", optionalStages: none }).error).toMatch(/mandatory/);
    expect(checkMove({ from: "HR_SCREENING", to: "REJECTED", optionalStages: none, reason: "Not enough experience" })).toMatchObject({ ok: true, meaningful: true });
    expect(checkMove({ from: "SOURCED", to: "NO_SHOW", optionalStages: none, reason: "Did not come" }).ok).toBe(false);
    expect(checkMove({ from: "INTERVIEW_SCHEDULED", to: "NO_SHOW", optionalStages: none, reason: "Did not come" }).ok).toBe(true);
    expect(checkMove({ from: "OFFER_RELEASED", to: "OFFER_DECLINED", optionalStages: none, reason: "Took another offer" }).ok).toBe(true);
    expect(checkMove({ from: "SHORTLISTED", to: "FAILED_TO_JOIN", optionalStages: none, reason: "Never came" }).ok).toBe(false);
    expect(checkMove({ from: "JOINED", to: "WITHDRAWN", optionalStages: none, reason: "Left" }).ok).toBe(false);
  });
  it("never moves a candidate who has left", () => {
    expect(checkMove({ from: "REJECTED", to: "SOURCED", optionalStages: none, reason: "Second look" }).ok).toBe(false);
  });
  it("moves back only with a reason, and that is not meaningful activity", () => {
    expect(checkMove({ from: "SHORTLISTED", to: "INTERVIEW_SCHEDULED", optionalStages: none }).ok).toBe(false);
    expect(checkMove({ from: "SHORTLISTED", to: "INTERVIEW_SCHEDULED", optionalStages: none, reason: "Panel asked for a second round" })).toMatchObject({ ok: true, backward: true, meaningful: false });
    expect(checkMove({ from: "JOINED", to: "OFFER_ACCEPTED", optionalStages: none, reason: "Mistake in the record" }).ok).toBe(false);
  });
  it("advances by itself only when nothing mandatory lies between", () => {
    expect(canAutoAdvance("HR_SCREENING", "INTERVIEW_SCHEDULED", none)).toBe(true);
    expect(canAutoAdvance("SOURCED", "INTERVIEW_SCHEDULED", none)).toBe(false);
    expect(canAutoAdvance("SHORTLISTED", "OFFER_RELEASED", A.optionalStages)).toBe(true); // salary negotiation optional for A
    expect(canAutoAdvance("SHORTLISTED", "OFFER_RELEASED", D.optionalStages)).toBe(false);
    expect(canAutoAdvance("REJECTED", "JOINED", none)).toBe(false);
  });
});

describe("band deadlines (spec 6.2) — calendar days", () => {
  it("seeds the charter's table", () => {
    expect(DEFAULT_BAND_POLICIES.map((p) => [p.band, p.shortlistDays, p.offerDays, p.joinDays, p.countFrom])).toEqual([
      ["A", 2, 5, 7, "APPROVAL"],
      ["B", 4, 12, 21, "APPROVAL"],
      ["C", 7, 25, 45, "APPROVAL"],
      ["D", 10, 40, 75, "APPROVAL"],
      ["LAUNCH", 0, 3, 7, "SIGNING"],
    ]);
    for (const p of DEFAULT_BAND_POLICIES) expect(checkPolicy(p)).toBeNull();
  });
  it("counts calendar days — Sundays and holidays included — to the end of the IST day", () => {
    // Approved Saturday 2099-01-03 15:00 IST; band A: shortlist Monday 5th, offer Thursday 8th, join Saturday 10th, each 23:59 IST.
    const d = deadlinesFrom(ist("2099-01-03T15:00:00"), A);
    expect(d.shortlistDueAt).toEqual(ist("2099-01-05T23:59:00"));
    expect(d.offerDueAt).toEqual(ist("2099-01-08T23:59:00"));
    expect(d.joinDueAt).toEqual(ist("2099-01-10T23:59:00"));
    // Late evening IST is already the next day in UTC — the IST date counts.
    expect(dayDeadline(ist("2099-01-03T23:30:00"), 0)).toEqual(ist("2099-01-03T23:59:00"));
  });
  it("starts a new venue launch from its signing date, everything else from approval", () => {
    const approvedAt = ist("2099-01-10T12:00:00");
    const signing = ist("2099-01-08T00:00:00");
    expect(clockStart({ countFrom: "SIGNING", approvedAt, signingDate: signing })).toEqual(signing);
    expect(clockStart({ countFrom: "APPROVAL", approvedAt, signingDate: signing })).toEqual(approvedAt);
  });
  it("picks the most specific policy for band, urgency and complexity", () => {
    const rows: BandPolicy[] = [
      ...DEFAULT_BAND_POLICIES,
      { ...A, key: "A|URGENT|*", urgency: "URGENT", shortlistDays: 1 },
      { ...A, key: "A|URGENT|COMPLEX", urgency: "URGENT", complexity: "COMPLEX", shortlistDays: 2, offerDays: 6 },
      { ...A, key: "A|*|COMPLEX", complexity: "COMPLEX", active: false, shortlistDays: 3 },
    ];
    expect(pickPolicy(rows, "A", "NORMAL", "STANDARD")?.key).toBe("A|*|*");
    expect(pickPolicy(rows, "A", "URGENT", "STANDARD")?.key).toBe("A|URGENT|*");
    expect(pickPolicy(rows, "A", "URGENT", "COMPLEX")?.key).toBe("A|URGENT|COMPLEX");
    expect(pickPolicy(rows, "A", "NORMAL", "COMPLEX")?.key).toBe("A|*|*"); // inactive row ignored
  });
  it("refuses a policy out of order or one that makes the spine optional", () => {
    expect(checkPolicy({ shortlistDays: 5, offerDays: 3, joinDays: 7, optionalStages: [] })).toMatch(/order/);
    expect(checkPolicy({ shortlistDays: 1, offerDays: 3, joinDays: 7, optionalStages: ["JOINED"] })).toMatch(/never be optional/);
  });
});

describe("milestones, delays and inactivity (AC 9)", () => {
  const ev = (applicationId: string, toStage: string, at: string) => ({ applicationId, toStage, createdAt: ist(at) });
  it("finds the first shortlist and the Nth acceptance and joining from the history", () => {
    const events = [
      ev("a1", "SHORTLISTED", "2099-01-04T10:00:00"),
      ev("a2", "SHORTLISTED", "2099-01-03T10:00:00"),
      ev("a1", "OFFER_ACCEPTED", "2099-01-06T10:00:00"),
      ev("a1", "FAILED_TO_JOIN", "2099-01-09T10:00:00"),
      ev("a2", "OFFER_ACCEPTED", "2099-01-07T10:00:00"),
      ev("a2", "JOINED", "2099-01-10T10:00:00"),
    ];
    expect(milestonesFromHistory(events, 1)).toEqual({ firstShortlistAt: ist("2099-01-03T10:00:00"), offersAcceptedAt: ist("2099-01-06T10:00:00"), joinedAt: ist("2099-01-10T10:00:00") });
    // Two positions: the second acceptance counts (a1's acceptance still counts though they failed to join); only one joined.
    expect(milestonesFromHistory(events, 2)).toEqual({ firstShortlistAt: ist("2099-01-03T10:00:00"), offersAcceptedAt: ist("2099-01-07T10:00:00"), joinedAt: null });
  });
  it("flags a missed deadline and counts days left or over", () => {
    const now = ist("2099-01-07T12:00:00");
    const s = deadlineStates({ shortlistDueAt: ist("2099-01-05T23:59:00"), offerDueAt: ist("2099-01-08T23:59:00"), joinDueAt: ist("2099-01-10T23:59:00"), firstShortlistAt: null, offersAcceptedAt: null, joinedAt: null }, now);
    expect(s.map((x) => [x.kind, x.breached, x.daysLeft])).toEqual([
      ["SHORTLIST_DUE", true, -2],
      ["OFFER_DUE", false, 1],
      ["JOIN_DUE", false, 3],
    ]);
    const met = deadlineStates({ shortlistDueAt: ist("2099-01-05T23:59:00"), offerDueAt: null, joinDueAt: null, firstShortlistAt: ist("2099-01-06T09:59:00"), offersAcceptedAt: null, joinedAt: null }, now)[0];
    expect(met).toMatchObject({ breached: true, lateMinutes: 600 }); // met late stays late
  });
  it("only stage moves, additions, interviews and offers are meaningful — a note is not", () => {
    for (const k of ["ADDED", "STAGE", "EXIT", "INTERVIEW_HELD", "OFFER"]) expect(isMeaningful(k)).toBe(true);
    expect(isMeaningful("STAGE", true)).toBe(false);
    for (const k of ["NOTE", "POOL_STAGE", "DECLARATION"]) expect(isMeaningful(k)).toBe(false);
  });
  it("counts inactivity in working days of the owner's calendar (Sunday off)", () => {
    // Last activity Friday 2099-01-02 12:00 IST; 3 working days = Sat, Mon, Tue → inactive from Tuesday 12:00 (Sunday skipped).
    const s = inactivityState({ lastActivityAt: ist("2099-01-02T12:00:00"), cal: HR_DEFAULT_CALENDAR, now: ist("2099-01-06T11:59:00"), days: 3 });
    expect(s).toEqual({ inactive: false, since: ist("2099-01-06T12:00:00") });
    expect(inactivityState({ lastActivityAt: ist("2099-01-02T12:00:00"), cal: HR_DEFAULT_CALENDAR, now: ist("2099-01-06T12:00:00"), days: 3 }).inactive).toBe(true);
  });
  it("escalates a delay like an overdue task: manager, management, CEO at 1/2/3 working days", () => {
    const since = ist("2099-01-05T10:00:00"); // Monday 10:00
    expect(escalationReached(DEFAULT_RULES, HR_DEFAULT_CALENDAR, since, ist("2099-01-05T18:00:00"))).toEqual([]);
    expect(escalationReached(DEFAULT_RULES, HR_DEFAULT_CALENDAR, since, ist("2099-01-06T10:00:00"))).toEqual(["MANAGER"]);
    expect(escalationReached(DEFAULT_RULES, HR_DEFAULT_CALENDAR, since, ist("2099-01-08T10:00:00"))).toEqual(["MANAGER", "MANAGEMENT", "CEO"]);
  });
  it("knows the step a requisition is at after a hold", () => {
    expect(furthestStep({ jdFinalisedAt: null, publishedAt: null, hasCandidates: false })).toBe("APPROVED");
    expect(furthestStep({ jdFinalisedAt: new Date(), publishedAt: new Date(), hasCandidates: false })).toBe("PUBLISHED");
    expect(furthestStep({ jdFinalisedAt: null, publishedAt: null, hasCandidates: true })).toBe("SOURCING");
  });
});

describe("management clocks — calendar hours, excluded from HR", () => {
  it("dues in calendar hours and counts the time lost", () => {
    const start = ist("2099-01-03T18:00:00"); // Saturday evening
    expect(clockDueAt(start, 48)).toEqual(ist("2099-01-05T18:00:00")); // through Sunday: calendar, not working, hours
    expect(clockLostMinutes({ dueAt: ist("2099-01-05T18:00:00"), metAt: ist("2099-01-05T20:30:00") }, new Date())).toBe(150);
    expect(clockLostMinutes({ dueAt: ist("2099-01-05T18:00:00"), metAt: null }, ist("2099-01-05T17:00:00"))).toBe(0);
  });
  it("takes management's lost time out of HR's lateness, overlapping clocks once", () => {
    const d = { dueAt: ist("2099-01-10T23:59:00"), metAt: ist("2099-01-12T23:59:00") }; // 48 h late
    const clocks = [
      { dueAt: ist("2099-01-06T10:00:00"), metAt: ist("2099-01-07T10:00:00") }, // 24 h lost
      { dueAt: ist("2099-01-06T22:00:00"), metAt: ist("2099-01-07T16:00:00") }, // overlaps: +6 h
    ];
    expect(hrAttributableLateMinutes(d, clocks, new Date())).toBe(48 * 60 - 30 * 60);
    expect(hrAttributableLateMinutes(d, [{ dueAt: ist("2099-01-01T00:00:00"), metAt: ist("2099-01-20T00:00:00") }], new Date())).toBe(0);
    expect(hrAttributableLateMinutes({ dueAt: d.dueAt, metAt: ist("2099-01-10T10:00:00") }, clocks, new Date())).toBe(0); // on time
  });
});

describe("fair hiring (spec 6.3, AC 10)", () => {
  const holders = [
    { userId: "md", role: "CEO" as const },
    { userId: "mgmt2", role: "MANAGEMENT" as const },
    { userId: "dh", role: "DEPARTMENT_HEAD" as const },
    { userId: "hrhead", role: "HR_HEAD" as const },
  ];
  it("a declared or referral conflict blocks; a dismissed hard match does not", () => {
    const rows = [
      { userId: "hr", status: "CONFIRMED" as const },
      { userId: "x", status: "OPEN" as const },
      { userId: "y", status: "DISMISSED" as const },
    ];
    expect(isConflicted(rows, "hr")).toBe(true);
    expect(isConflicted(rows, "x")).toBe(true);
    expect(isConflicted(rows, "y")).toBe(false);
    expect(isConflicted(rows, "md")).toBe(false);
  });
  it("open item 1: when the MD is conflicted another Management holder approves", () => {
    const r = resolveApprovers("OFFER_BUDGET", { holders, conflicted: new Set(["md"]), requesterId: "hr" });
    expect(r).toMatchObject({ approvers: ["mgmt2"], blocked: false });
  });
  it("open item 1: with nobody unconflicted in Management, the approval stays blocked", () => {
    const r = resolveApprovers("OFFER_ABOVE_BAND", { holders, conflicted: new Set(["md", "mgmt2"]), requesterId: "hr" });
    expect(r.blocked).toBe(true);
    expect(r.why).toMatch(/conflicted/);
    expect(resolveApprovers("SKIP_STAGE", { holders: [{ userId: "hr", role: "MANAGEMENT" }], conflicted: new Set(), requesterId: "hr" }).blocked).toBe(true);
  });
  it("never lets the requester approve their own request, founders included", () => {
    expect(resolveApprovers("REQUISITION", { holders, conflicted: new Set(), requesterId: "md" }).approvers).toEqual(["mgmt2"]);
  });
  it("department-head approval falls back to management when the head is conflicted", () => {
    const r = resolveApprovers("OFFER_DEPT_HEAD", { holders, conflicted: new Set(["dh"]), requesterId: "hr" });
    expect(r).toMatchObject({ approvers: ["md", "mgmt2"], fellBack: true, blocked: false });
    expect(resolveApprovers("OFFER_LETTER", { holders, conflicted: new Set(), requesterId: "hrhead" }).approvers).toEqual(["md", "mgmt2"]);
  });
  it("blind scorecards: an interviewer sees others' scores only after submitting their own", () => {
    const interviews = [
      { id: "i1", interviewerId: "u1", status: "COMPLETED" },
      { id: "i2", interviewerId: "u2", status: "COMPLETED" },
      { id: "i3", interviewerId: "u1", status: "CANCELLED" },
    ];
    const cards = [{ interviewId: "i2", interviewerUserId: "u2" }];
    expect(scorecardVisibility({ viewerUserId: "u1", interviews, scorecards: cards })).toEqual({ seeOthers: false, owes: ["i1"] });
    expect(scorecardVisibility({ viewerUserId: "u2", interviews, scorecards: cards }).seeOthers).toBe(true);
    expect(scorecardVisibility({ viewerUserId: "u1", interviews, scorecards: [...cards, { interviewId: "i1", interviewerUserId: "u1" }] }).seeOthers).toBe(true);
    expect(scorecardVisibility({ viewerUserId: "hr", interviews, scorecards: cards }).seeOthers).toBe(true); // not an interviewer
  });
  it("offer prerequisites: all four, plus management above the band (or with no band set)", () => {
    expect(isAboveBand(900_000, 800_000)).toBe(true);
    expect(isAboveBand(700_000, 800_000)).toBe(false);
    expect(isAboveBand(700_000, null)).toBe(true);
    const base = { selectionReason: "Best assessment score and venue experience", approvals: { OFFER_DEPT_HEAD: "APPROVED", OFFER_BUDGET: "APPROVED", OFFER_LETTER: "APPROVED" } };
    expect(offerPrerequisites({ ...base, aboveBand: false })).toMatchObject({ ready: true, missing: [] });
    expect(offerPrerequisites({ ...base, aboveBand: true }).missing).toEqual(["Above-band offer (management)"]);
    const r = offerPrerequisites({ selectionReason: "ok", approvals: { OFFER_BUDGET: "PENDING" }, aboveBand: false });
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual(["Documented selection reason", "Department-head approval", "Salary and budget approval", "Offer-letter approval"]);
  });
  it("hard matches on phone or email only — never on a surname", () => {
    const employees = [
      { employeeId: "e1", userId: "u1", phones: ["+91 98450 12345"], emails: ["meera@corp.test"] },
      { employeeId: "e2", userId: null, phones: [null, "080-2222 3333"], emails: [] },
      { employeeId: "e3", userId: "u3", phones: ["9000000000"], emails: ["sharma@corp.test"] },
    ];
    expect(hardMatches({ phone: "9845012345", email: "Meera@Corp.test" }, employees)).toEqual([
      { employeeId: "e1", userId: "u1", field: "phone" },
      { employeeId: "e1", userId: "u1", field: "email" },
    ]);
    expect(hardMatches({ phone: "08022223333", email: null }, employees)).toEqual([{ employeeId: "e2", userId: null, field: "phone" }]);
    expect(hardMatches({ phone: "12", email: "nope" }, employees)).toEqual([]);
  });
  it("the candidate's record needs a source, a referral name if referred, and a declaration", () => {
    expect(candidateDeclarationGaps({ source: "Referral", referralName: null, hasDeclaration: false })).toEqual(["Referral name", "Relationship declaration"]);
    expect(candidateDeclarationGaps({ source: "", referralName: null, hasDeclaration: true })).toEqual(["Source"]);
    expect(candidateDeclarationGaps({ source: "LinkedIn", referralName: null, hasDeclaration: true })).toEqual([]);
  });
});
