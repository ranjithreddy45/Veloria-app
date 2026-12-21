import { describe, expect, it } from "vitest";
import { HR_DEFAULT_CALENDAR } from "./calendar";
import { DEFAULT_RULES } from "./engine";
import { excludedMinutes } from "./scorecard";
import {
  DEFAULT_BAND_POLICIES,
  FOLLOWING_STAGES,
  SPEC_STAGES,
  allowedStatusMove,
  canAutoAdvance,
  canHireFrom,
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
  departmentHeadsFor,
  escalationReached,
  furthestStep,
  hardMatches,
  holdIntervals,
  hrAttributableLateMinutes,
  managementLostSpans,
  inactivityState,
  isAboveBand,
  isConflicted,
  isManagementClock,
  isMeaningful,
  legacyStageFor,
  milestonesFromHistory,
  offerFrameGap,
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
  it("stops counting lateness at a requisition's close or the start of a hold (M7)", () => {
    const r = { shortlistDueAt: ist("2099-01-05T23:59:00"), offerDueAt: null, joinDueAt: null, firstShortlistAt: null, offersAcceptedAt: null, joinedAt: null };
    const later = ist("2099-03-01T12:00:00");
    const closed = deadlineStates({ ...r, closedAt: ist("2099-01-06T23:59:00") }, later)[0];
    expect(closed.lateMinutes).toBe(24 * 60);
    const held = deadlineStates({ ...r, heldAt: ist("2099-01-07T23:59:00") }, later)[0];
    expect(held.lateMinutes).toBe(48 * 60);
    expect(deadlineStates({ ...r, closedAt: ist("2099-01-06T23:59:00") }, ist("2099-01-06T11:59:00"))[0].lateMinutes).toBe(12 * 60); // a close in the future doesn't add time
  });
  it("only stage moves, additions, interviews and offers are meaningful — a note is not", () => {
    for (const k of ["ADDED", "STAGE", "EXIT", "INTERVIEW_HELD", "OFFER"]) expect(isMeaningful(k)).toBe(true);
    // A backward move is still a stage move (L7).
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
  it("a delay that began years ago has every level, without the calendar's range limit (S4)", () => {
    expect(() => escalationReached(DEFAULT_RULES, HR_DEFAULT_CALENDAR, ist("2020-01-01T10:00:00"), ist("2099-03-02T12:00:00"))).not.toThrow();
    expect(escalationReached(DEFAULT_RULES, HR_DEFAULT_CALENDAR, ist("2020-01-01T10:00:00"), ist("2099-03-02T12:00:00"))).toEqual(["MANAGER", "MANAGEMENT", "CEO"]);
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
    expect(clockLostMinutes({ kind: "FEEDBACK", dueAt: ist("2099-01-05T18:00:00"), metAt: ist("2099-01-05T20:30:00") }, new Date())).toBe(150);
    expect(clockLostMinutes({ kind: "FEEDBACK", dueAt: ist("2099-01-05T18:00:00"), metAt: null }, ist("2099-01-05T17:00:00"))).toBe(0);
  });
  it("a clock closed with its requisition stops there; time on hold isn't lost (M7)", () => {
    const due = ist("2099-01-05T18:00:00");
    expect(clockLostMinutes({ kind: "FEEDBACK", dueAt: due, metAt: null, closedAt: ist("2099-01-05T20:00:00") }, ist("2099-02-01T00:00:00"))).toBe(120);
    const holds = [{ from: ist("2099-01-05T19:00:00"), to: ist("2099-01-05T21:00:00") }];
    expect(clockLostMinutes({ kind: "FEEDBACK", dueAt: due, metAt: ist("2099-01-05T22:00:00") }, new Date(), holds)).toBe(120); // 4 h past due, 2 h of it on hold
  });
  it("reads hold intervals from the history, including a hold still running", () => {
    const ev = [
      { kind: "HELD", createdAt: ist("2099-01-02T10:00:00") },
      { kind: "RESUMED", createdAt: ist("2099-01-03T10:00:00") },
      { kind: "STATUS", createdAt: ist("2099-01-04T10:00:00") },
      { kind: "HELD", createdAt: ist("2099-01-05T10:00:00") },
    ];
    expect(holdIntervals(ev, ist("2099-01-05T10:00:00"))).toEqual([
      { from: ist("2099-01-02T10:00:00"), to: ist("2099-01-03T10:00:00") },
      { from: ist("2099-01-05T10:00:00"), to: null },
    ]);
    expect(holdIntervals([], null)).toEqual([]);
  });
  it("takes management's lost time out of HR's lateness, overlapping clocks once", () => {
    const d = { dueAt: ist("2099-01-10T23:59:00"), metAt: ist("2099-01-12T23:59:00") }; // 48 h late
    const clocks = [
      { kind: "INTERVIEW_SLOT" as const, management: true, dueAt: ist("2099-01-06T10:00:00"), metAt: ist("2099-01-07T10:00:00") }, // 24 h lost
      { kind: "FEEDBACK" as const, management: true, dueAt: ist("2099-01-06T22:00:00"), metAt: ist("2099-01-07T16:00:00") }, // overlaps: +6 h
    ];
    const p = { clockStartAt: ist("2099-01-01T00:00:00"), holds: [] };
    expect(hrAttributableLateMinutes(d, clocks, p, new Date())).toBe(48 * 60 - 30 * 60);
    expect(hrAttributableLateMinutes(d, [{ kind: "FEEDBACK", management: true, dueAt: ist("2099-01-01T00:00:00"), metAt: ist("2099-01-20T00:00:00") }], p, new Date())).toBe(0);
    expect(hrAttributableLateMinutes({ dueAt: d.dueAt, metAt: ist("2099-01-10T10:00:00") }, clocks, p, new Date())).toBe(0); // on time
  });
  it("S5: a 48 h requisition-decision delay doesn't excuse HR being a day late", () => {
    // Band A: raised Mon 09:00, decision due Tue 09:00 but made Thu 09:00 (48 h lost); the hiring clock starts at approval.
    const decision = { kind: "REQUISITION_DECISION" as const, management: true, dueAt: ist("2099-01-06T09:00:00"), metAt: ist("2099-01-08T09:00:00") };
    const shortlist = { dueAt: ist("2099-01-15T23:59:00"), metAt: ist("2099-01-16T23:59:00") }; // HR 1 day late
    expect(hrAttributableLateMinutes(shortlist, [decision], { clockStartAt: ist("2099-01-08T09:00:00"), holds: [] }, new Date())).toBe(24 * 60);
  });
  it("counts a clock only after the hiring clock started, without time on hold, and only management's", () => {
    const d = { dueAt: ist("2099-01-15T23:59:00"), metAt: ist("2099-01-16T23:59:00") }; // 24 h late
    const slot = { kind: "INTERVIEW_SLOT" as const, management: true, dueAt: ist("2099-01-07T09:00:00"), metAt: ist("2099-01-08T09:00:00") }; // 24 h
    expect(hrAttributableLateMinutes(d, [slot], { clockStartAt: ist("2099-01-07T21:00:00"), holds: [] }, new Date())).toBe(12 * 60); // only 12 h after the start
    expect(hrAttributableLateMinutes(d, [slot], { clockStartAt: null, holds: [{ from: ist("2099-01-07T09:00:00"), to: ist("2099-01-07T15:00:00") }] }, new Date())).toBe(6 * 60);
    expect(hrAttributableLateMinutes(d, [{ ...slot, management: false }], { clockStartAt: null, holds: [] }, new Date())).toBe(24 * 60);
  });
  it("Phase 5: managementLostSpans takes off exactly what hrAttributableLateMinutes does (D69 fixtures)", () => {
    const late = (d: { dueAt: Date; metAt: Date | null }, now: Date) => Math.max(0, Math.floor(((d.metAt ?? now).getTime() - d.dueAt.getTime()) / 60_000));
    const check = (d: { dueAt: Date; metAt: Date | null }, clocks: Parameters<typeof hrAttributableLateMinutes>[1], p: Parameters<typeof hrAttributableLateMinutes>[2], now: Date) => {
      const spans = managementLostSpans(clocks, p, now).map((s) => ({ start: s.from, end: s.to }));
      const end = d.metAt ?? now;
      const l = late(d, now);
      expect(l - Math.min(l, excludedMinutes(spans, end))).toBe(hrAttributableLateMinutes(d, clocks, p, now));
    };
    const now = ist("2099-02-01T00:00:00");
    const d = { dueAt: ist("2099-01-10T23:59:00"), metAt: ist("2099-01-12T23:59:00") };
    const overlapping = [
      { kind: "INTERVIEW_SLOT" as const, management: true, dueAt: ist("2099-01-06T10:00:00"), metAt: ist("2099-01-07T10:00:00") },
      { kind: "FEEDBACK" as const, management: true, dueAt: ist("2099-01-06T22:00:00"), metAt: ist("2099-01-07T16:00:00") },
    ];
    check(d, overlapping, { clockStartAt: ist("2099-01-01T00:00:00"), holds: [] }, now);
    check(d, [{ kind: "FEEDBACK", management: true, dueAt: ist("2099-01-01T00:00:00"), metAt: ist("2099-01-20T00:00:00") }], { clockStartAt: ist("2099-01-01T00:00:00"), holds: [] }, now);
    check({ dueAt: d.dueAt, metAt: ist("2099-01-10T10:00:00") }, overlapping, { clockStartAt: null, holds: [] }, now);
    const decision = { kind: "REQUISITION_DECISION" as const, management: true, dueAt: ist("2099-01-06T09:00:00"), metAt: ist("2099-01-08T09:00:00") };
    check({ dueAt: ist("2099-01-15T23:59:00"), metAt: ist("2099-01-16T23:59:00") }, [decision], { clockStartAt: ist("2099-01-08T09:00:00"), holds: [] }, now);
    const slot = { kind: "INTERVIEW_SLOT" as const, management: true, dueAt: ist("2099-01-07T09:00:00"), metAt: ist("2099-01-08T09:00:00") };
    const d2 = { dueAt: ist("2099-01-15T23:59:00"), metAt: ist("2099-01-16T23:59:00") };
    check(d2, [slot], { clockStartAt: ist("2099-01-07T21:00:00"), holds: [] }, now);
    check(d2, [slot], { clockStartAt: null, holds: [{ from: ist("2099-01-07T09:00:00"), to: ist("2099-01-07T15:00:00") }] }, now);
    check(d2, [{ ...slot, management: false }], { clockStartAt: null, holds: [] }, now);
    // Still running (no metAt): both measure to "now"; an open hold, a closed clock.
    check({ dueAt: ist("2099-01-20T23:59:00"), metAt: null }, [{ ...slot, metAt: null, closedAt: ist("2099-01-25T00:00:00") }], { clockStartAt: null, holds: [{ from: ist("2099-01-24T00:00:00"), to: null }] }, now);
    // The hold splits one clock into two spans, each naming the same clock.
    const split = managementLostSpans([slot], { clockStartAt: null, holds: [{ from: ist("2099-01-07T12:00:00"), to: ist("2099-01-07T15:00:00") }] }, now);
    expect(split.map((s) => s.clock)).toEqual([slot, slot]);
    expect(managementLostSpans([decision], { clockStartAt: null, holds: [] }, now)).toEqual([]);
  });
  it("M6: a clock is management time only when its owner is management and not the requisition's owner", () => {
    const mgmt = new Set(["md", "dh"]);
    expect(isManagementClock({ ownerUserId: null }, { managementUserIds: mgmt, requisitionOwnerId: "hr" })).toBe(true);
    expect(isManagementClock({ ownerUserId: "dh" }, { managementUserIds: mgmt, requisitionOwnerId: "hr" })).toBe(true);
    expect(isManagementClock({ ownerUserId: "hr" }, { managementUserIds: mgmt, requisitionOwnerId: "hr" })).toBe(false); // HR owes it
    expect(isManagementClock({ ownerUserId: "recruiter2" }, { managementUserIds: mgmt, requisitionOwnerId: "hr" })).toBe(false);
    expect(isManagementClock({ ownerUserId: "dh" }, { managementUserIds: mgmt, requisitionOwnerId: "dh" })).toBe(false);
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

describe("requisition status moves (L6, D72)", () => {
  it("allows the lifecycle and refuses jumps back", () => {
    expect(allowedStatusMove("RAISED", "APPROVED")).toBe(true);
    expect(allowedStatusMove("RAISED", "SOURCING")).toBe(false);
    expect(allowedStatusMove("SOURCING", "RAISED")).toBe(false);
    expect(allowedStatusMove("SOURCING", "APPROVED")).toBe(false);
    expect(allowedStatusMove("APPROVED", "SOURCING")).toBe(true);
    expect(allowedStatusMove("PUBLISHED", "ON_HOLD")).toBe(true);
    expect(allowedStatusMove("ON_HOLD", "PUBLISHED")).toBe(true);
    expect(allowedStatusMove("ON_HOLD", "RAISED")).toBe(false);
    expect(allowedStatusMove("SOURCING", "FILLED")).toBe(true);
    expect(allowedStatusMove("FILLED", "SOURCING")).toBe(false);
    expect(allowedStatusMove("CANCELLED", "APPROVED")).toBe(false);
  });
});

describe("department heads by department (M2, D71)", () => {
  const g = (userId: string, departmentId: string | null, legalEntityId: string | null = null, role: "DEPARTMENT_HEAD" | "CEO" = "DEPARTMENT_HEAD") => ({ userId, role, legalEntityId, departmentId, location: null });
  const grants = [g("salesHead", "dep-sales"), g("kitchenHead", "dep-kitchen", "co1"), g("everywhere", null), g("otherCo", "dep-kitchen", "co2"), g("md", null, null, "CEO")];
  it("picks only heads of the position's department in that company", () => {
    expect(departmentHeadsFor(grants, "co1", "dep-kitchen").map((h) => h.userId)).toEqual(["kitchenHead"]);
    expect(departmentHeadsFor(grants, "co1", "dep-sales").map((h) => h.userId)).toEqual(["salesHead"]);
  });
  it("a head with no department heads nothing; an unknown department has no head", () => {
    expect(departmentHeadsFor(grants, "co1", "dep-hr")).toEqual([]);
    expect(departmentHeadsFor(grants, "co1", null)).toEqual([]);
  });
});

describe("offers and hiring sit in a running process (S1, S2)", () => {
  const ok = { hasOpening: true, stage: "SHORTLISTED" as const, requisitionStatus: "SOURCING", evaluatorGap: null };
  it("accepts a shortlisted candidate on a running requisition", () => {
    expect(offerFrameGap(ok)).toBeNull();
    expect(offerFrameGap({ ...ok, stage: "SALARY_NEGOTIATION" })).toBeNull();
  });
  it("refuses no opening, no application, no or stopped requisition, early stage, exit, missing evaluator", () => {
    expect(offerFrameGap({ ...ok, hasOpening: false })).toMatch(/position/);
    expect(offerFrameGap({ ...ok, stage: null })).toMatch(/applied/);
    expect(offerFrameGap({ ...ok, requisitionStatus: null })).toMatch(/no requisition/);
    expect(offerFrameGap({ ...ok, requisitionStatus: "RAISED" })).toMatch(/approved/);
    expect(offerFrameGap({ ...ok, requisitionStatus: "ON_HOLD" })).toMatch(/on hold/);
    expect(offerFrameGap({ ...ok, requisitionStatus: "CANCELLED" })).toMatch(/cancelled/);
    expect(offerFrameGap({ ...ok, stage: "INTERVIEW_COMPLETED" })).toMatch(/shortlisted/);
    expect(offerFrameGap({ ...ok, stage: "REJECTED" })).toMatch(/left/);
    expect(offerFrameGap({ ...ok, evaluatorGap: "Assign an independent evaluator." })).toBe("Assign an independent evaluator.");
  });
  it("hires only from Offer accepted or Joining confirmed, and those stages aren't picked by hand", () => {
    expect(canHireFrom("OFFER_ACCEPTED")).toBe(true);
    expect(canHireFrom("JOINING_CONFIRMED")).toBe(true);
    expect(canHireFrom("SHORTLISTED")).toBe(false);
    expect(canHireFrom(null)).toBe(false);
    expect(FOLLOWING_STAGES).toEqual(["OFFER_RELEASED", "OFFER_ACCEPTED", "JOINING_CONFIRMED", "JOINED"]);
  });
});
