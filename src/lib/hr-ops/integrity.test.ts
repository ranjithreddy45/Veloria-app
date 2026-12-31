import { describe, expect, it } from "vitest";
import { HR_DEFAULT_CALENDAR as HR } from "./calendar";
import {
  INTEGRITY_DEFAULTS,
  checkIntegritySettings,
  checkReview,
  detectBulkUpdates,
  detectClosedRecordEditAttempts,
  detectDuplicateTasks,
  detectEodMismatches,
  detectRepeatedExtensions,
  detectRepeatedReopens,
  detectStalledRecruitment,
  detectUndeclaredLinks,
  isNeutral,
  newFlags,
  runIntegrityScan,
  toScorecardIntegrity,
  type ChangeEvent,
  type IntegrityFlag,
  type TaskRow,
} from "./integrity";
import { DEFAULT_SCORECARD, scoreScorecard, type Ref } from "./scorecard";

const ist = (s: string) => new Date(`${s}+05:30`);
const ref = (type: string, id: string): Ref => ({ type, id, label: id });
const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const T0 = ist("2026-12-21T11:00:00");

const task = (id: string, title: string, p: Partial<TaskRow> = {}): TaskRow => ({
  ref: ref("HrTask", id),
  title,
  companyId: "co",
  assigneeEmployeeId: "emp-hr",
  assignedById: "u-md",
  assignedAt: ist("2026-12-21T10:00:00"),
  currentDueAt: ist("2026-12-24T19:00:00"),
  cancelled: false,
  ...p,
});

const change = (i: number, actor: string | null, recordId: string, at: Date, source: ChangeEvent["source"] = "UI"): ChangeEvent => ({ ref: ref("HrTaskEvent", `ev${i}`), actorId: actor, record: ref("HrTask", recordId), at, source });

/** Every flag in these tests must read neutrally and carry evidence. */
const wellFormed = (flags: IntegrityFlag[]) => {
  for (const f of flags) {
    expect(f.title.startsWith("Needs review")).toBe(true);
    expect(isNeutral(f.title) && isNeutral(f.detail)).toBe(true);
    expect(f.evidence.length).toBeGreaterThan(0);
  }
  return flags;
};

describe("settings and wording", () => {
  it("spec 9 defaults", () => {
    expect(INTEGRITY_DEFAULTS).toMatchObject({ bulkRecords: 10, bulkMinutes: 5, extensions: 2, reopenedMoreThan: 1, inactivityWorkingDays: 3 });
    expect(checkIntegritySettings(INTEGRITY_DEFAULTS)).toBeNull();
    expect(checkIntegritySettings({ ...INTEGRITY_DEFAULTS, bulkRecords: 1 })).toMatch(/Bulk/);
    expect(checkIntegritySettings({ ...INTEGRITY_DEFAULTS, duplicateSimilarity: 0 })).toMatch(/similarity/);
  });
  it("judgement words are caught", () => {
    expect(isNeutral("Needs review: 12 records changed")).toBe(true);
    for (const w of ["possible fraud", "misconduct", "cheating", "tampered with", "suspicious activity", "faked"]) expect(isNeutral(w)).toBe(false);
  });
});

describe("1. duplicate task entries", () => {
  it("same assignee, similar title, overlapping dates → one flag on the later task's creator", () => {
    const flags = wellFormed(detectDuplicateTasks([task("t1", "Collect PF documents for new joiners"), task("t2", "Collect PF documents for new joiners", { assignedById: "u-hrhead", assignedAt: ist("2026-12-21T12:00:00") })]));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ kind: "DUPLICATE_TASK", severity: "LOW", subjectUserId: "u-hrhead", dedupeKey: "DUPLICATE_TASK:t1:t2", recordIds: ["t2"] });
    expect(flags[0].evidence.map((e) => e.id)).toEqual(["t1", "t2"]);
  });
  it("not for a different assignee, a different title, separate dates or a cancelled task", () => {
    expect(detectDuplicateTasks([task("t1", "Collect PF documents"), task("t2", "Collect PF documents", { assigneeEmployeeId: "other" })])).toEqual([]);
    expect(detectDuplicateTasks([task("t1", "Collect PF documents"), task("t2", "Schedule interviews for stewards")])).toEqual([]);
    expect(detectDuplicateTasks([task("t1", "Collect PF documents"), task("t2", "Collect PF documents", { assignedAt: ist("2027-01-05T10:00:00"), currentDueAt: ist("2027-01-07T19:00:00") })])).toEqual([]);
    expect(detectDuplicateTasks([task("t1", "Collect PF documents"), task("t2", "Collect PF documents", { cancelled: true })])).toEqual([]);
  });
});

describe("2. unusual bulk updates (10 records by one person in 5 minutes)", () => {
  const burst = (n: number, actor = "u-hr", start = T0, spacingSec = 20) => Array.from({ length: n }, (_, i) => change(i, actor, `r${i}`, new Date(start.getTime() + i * spacingSec * 1000)));
  it("10 different records in ~3 minutes → one flag, with every event and record", () => {
    const ev = burst(10);
    const flags = wellFormed(detectBulkUpdates(ev, plus(T0, 30)));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ kind: "BULK_UPDATE", severity: "MEDIUM", subjectUserId: "u-hr", dedupeKey: "BULK_UPDATE:u-hr:ev0" });
    expect(flags[0].recordIds).toEqual(ev.map((e) => e.record.id));
    expect(flags[0].evidence.filter((e) => e.type === "HrTaskEvent")).toHaveLength(10);
  });
  it("9 records, 10 changes to one record, a system job, or spread over 10 minutes → nothing", () => {
    expect(detectBulkUpdates(burst(9), plus(T0, 30))).toEqual([]);
    expect(detectBulkUpdates(Array.from({ length: 12 }, (_, i) => change(i, "u-hr", "same", plus(T0, i / 4))), plus(T0, 30))).toEqual([]);
    expect(detectBulkUpdates(burst(12).map((e) => ({ ...e, actorId: null })), plus(T0, 30))).toEqual([]);
    expect(detectBulkUpdates(burst(12).map((e) => ({ ...e, source: "SYSTEM" as const })), plus(T0, 30))).toEqual([]);
    expect(detectBulkUpdates(burst(10, "u-hr", T0, 60), plus(T0, 60))).toEqual([]); // 10 in 9 minutes: never 10 in 5
  });
  it("a burst still going is not reported yet; once it ends the key is the same", () => {
    const ev = burst(10);
    expect(detectBulkUpdates(ev, plus(T0, 4))).toEqual([]);
    const more = [...ev, change(10, "u-hr", "r10", plus(T0, 6))];
    expect(detectBulkUpdates(more, plus(T0, 8))).toEqual([]); // a change 2 minutes ago could still grow it
    const done = detectBulkUpdates(more, plus(T0, 20));
    // The 11th change sits in no 10-in-5 window, so it is not part of the burst.
    expect(done.map((f) => [f.dedupeKey, f.recordIds.length])).toEqual([["BULK_UPDATE:u-hr:ev0", 10]]);
  });
  it("20+ records is HIGH; two separate bursts are two flags; two people are judged apart", () => {
    expect(detectBulkUpdates(burst(20, "u-hr", T0, 10), plus(T0, 30))[0].severity).toBe("HIGH");
    const two = [...burst(10), ...burst(10, "u-hr", plus(T0, 60)).map((e, i) => ({ ...e, ref: ref("HrTaskEvent", `late${i}`) }))];
    expect(detectBulkUpdates(two, plus(T0, 120))).toHaveLength(2);
    const mixed = [...burst(5, "a"), ...burst(5, "b")];
    expect(detectBulkUpdates(mixed, plus(T0, 30))).toEqual([]);
  });
});

describe("3. repeated deadline extensions (2 or more)", () => {
  const t = (statuses: ("APPROVED" | "REJECTED" | "PENDING")[]) => ({ task: ref("HrTask", "t1"), companyId: "co", assigneeEmployeeId: "emp-hr", assigneeUserId: "u-hr", extensions: statuses.map((s, i) => ({ ref: ref("HrTaskExtension", `x${i}`), status: s })) });
  it("two approved → MEDIUM, three → HIGH and a new key", () => {
    const two = wellFormed(detectRepeatedExtensions([t(["APPROVED", "APPROVED"])]));
    expect(two[0]).toMatchObject({ severity: "MEDIUM", subjectEmployeeId: "emp-hr", dedupeKey: "REPEATED_EXTENSIONS:t1:2", recordIds: ["t1"] });
    expect(two[0].evidence.map((e) => e.id)).toEqual(["t1", "x0", "x1"]);
    expect(detectRepeatedExtensions([t(["APPROVED", "APPROVED", "APPROVED"])])[0]).toMatchObject({ severity: "HIGH", dedupeKey: "REPEATED_EXTENSIONS:t1:3" });
  });
  it("one approved plus rejected or pending requests → nothing", () => {
    expect(detectRepeatedExtensions([t(["APPROVED", "REJECTED", "PENDING"])])).toEqual([]);
  });
});

describe("4. tasks rejected or reopened more than once", () => {
  const h = (n: number) => ({ task: ref("HrTask", "t1"), companyId: "co", assigneeEmployeeId: "emp-hr", assigneeUserId: "u-hr", events: [{ ref: ref("HrTaskEvent", "s"), toStatus: "SUBMITTED", at: T0 }, ...Array.from({ length: n }, (_, i) => ({ ref: ref("HrTaskEvent", `ro${i}`), toStatus: "REOPENED", at: plus(T0, i + 1) }))] });
  it("twice → flag; once → nothing", () => {
    expect(detectRepeatedReopens([h(1)])).toEqual([]);
    const f = wellFormed(detectRepeatedReopens([h(2)]));
    expect(f[0]).toMatchObject({ kind: "REPEATED_REOPEN", severity: "MEDIUM", dedupeKey: "REPEATED_REOPEN:t1:2" });
    expect(f[0].evidence.map((e) => e.id)).toEqual(["t1", "ro0", "ro1"]);
    expect(detectRepeatedReopens([h(3)])[0].severity).toBe("HIGH");
  });
});

describe("5. recruitment with no meaningful progress (3 working days)", () => {
  const req = (lastActivityAt: Date, running = true) => ({ ref: ref("RecRequisition", "rq1"), companyId: "co", ownerUserId: "u-rec", running, lastActivityAt, lastActivity: ref("RecStageEvent", "se9"), cal: HR, openDelayFlags: [ref("RecDelayFlag", "df1")] });
  const mon = ist("2026-12-14T10:00:00");
  it("three working days quiet → flag keyed on the last activity", () => {
    const f = wellFormed(detectStalledRecruitment([req(mon)], ist("2026-12-17T10:00:00")));
    expect(f[0]).toMatchObject({ severity: "MEDIUM", subjectUserId: "u-rec", dedupeKey: `RECRUITMENT_NO_PROGRESS:rq1:${mon.toISOString()}` });
    expect(f[0].evidence.map((e) => e.id)).toEqual(["rq1", "se9", "df1"]);
  });
  it("two working days, a Sunday in between, or not running → nothing; six → HIGH", () => {
    expect(detectStalledRecruitment([req(mon)], ist("2026-12-16T10:00:00"))).toEqual([]);
    // Sat 10:00 → Tue 10:00 is Sat + Mon = 2 working days (Sunday off).
    expect(detectStalledRecruitment([req(ist("2026-12-19T10:00:00"))], ist("2026-12-22T10:00:00"))).toEqual([]);
    expect(detectStalledRecruitment([req(mon, false)], ist("2026-12-24T10:00:00"))).toEqual([]);
    expect(detectStalledRecruitment([req(mon)], ist("2026-12-21T10:00:00"))[0].severity).toBe("HIGH");
  });
});

describe("6. end-of-day claims that do not match CRM records", () => {
  const report = (claims: Parameters<typeof detectEodMismatches>[0][0]["claims"]) => ({ report: ref("HrEodReport", "eod1"), companyId: "co", employeeId: "emp-hr", userId: "u-hr", dayKey: "2026-12-21", claims });
  it("a listed completion no longer in the records, or a count higher than the records → one flag with all differences", () => {
    const f = wellFormed(
      detectEodMismatches([
        report([
          { key: "tasksCompleted", label: "Tasks completed", claimed: [ref("HrTask", "t1"), ref("HrTask", "t2")], actual: [ref("HrTask", "t1")] },
          { key: "interviews", label: "Interviews completed", claimedCount: 3, actualCount: 1, actualRefs: [ref("RecStageEvent", "iv1")] },
        ]),
      ]),
    );
    expect(f[0]).toMatchObject({ kind: "EOD_MISMATCH", severity: "MEDIUM", dedupeKey: "EOD_MISMATCH:eod1", recordIds: ["eod1"] });
    expect(f[0].evidence.map((e) => e.id)).toEqual(["eod1", "t2", "iv1"]);
    expect(f[0].detail).toMatch(/report says 3, CRM records show 1/);
  });
  it("matching claims, or fewer claimed than recorded → nothing", () => {
    expect(detectEodMismatches([report([{ key: "t", label: "Tasks", claimed: [ref("HrTask", "t1")], actual: [ref("HrTask", "t1"), ref("HrTask", "t9")] }, { key: "o", label: "Offers", claimedCount: 1, actualCount: 2 }])])).toEqual([]);
  });
});

describe("7. attempts to backdate or alter closed records", () => {
  const attempt = (i: number, actor: string | null, msg: string, at = plus(T0, i)) => ({ ref: ref("HrOpsAuditEvent", `a${i}`), actorId: actor, record: ref("HrTask", `t${i % 2}`), at, message: msg });
  it("a refused change to a stamped time is HIGH, with the audit rows and the records", () => {
    const f = wellFormed(detectClosedRecordEditAttempts([attempt(0, "u-hr", "completedAt cannot be changed once set")]));
    expect(f[0]).toMatchObject({ kind: "CLOSED_RECORD_EDIT_ATTEMPT", severity: "HIGH", subjectUserId: "u-hr", dedupeKey: "CLOSED_RECORD_EDIT_ATTEMPT:u-hr:2026-12-21", recordIds: ["t0"] });
    expect(f[0].evidence.map((e) => e.id)).toEqual(["a0", "t0"]);
  });
  it("one ordinary refusal is LOW, two are MEDIUM, grouped per person per IST day", () => {
    const msg = "a completed task can only be reopened";
    expect(detectClosedRecordEditAttempts([attempt(0, "u-hr", msg)])[0].severity).toBe("LOW");
    const two = detectClosedRecordEditAttempts([attempt(0, "u-hr", msg), attempt(1, "u-hr", msg), attempt(2, "u-x", msg), attempt(3, "u-hr", msg, ist("2026-12-22T10:00:00"))]);
    expect(two.map((f) => [f.dedupeKey, f.severity])).toEqual([
      ["CLOSED_RECORD_EDIT_ATTEMPT:u-hr:2026-12-21", "MEDIUM"],
      ["CLOSED_RECORD_EDIT_ATTEMPT:u-hr:2026-12-22", "LOW"],
      ["CLOSED_RECORD_EDIT_ATTEMPT:u-x:2026-12-21", "LOW"],
    ]);
  });
  it("no attempts, or attempts with no known person → nothing", () => {
    expect(detectClosedRecordEditAttempts([])).toEqual([]);
    expect(detectClosedRecordEditAttempts([attempt(0, null, "completedAt cannot be changed")])).toEqual([]);
  });
});

describe("8. possible links not declared", () => {
  const match = (status: "OPEN" | "CONFIRMED" | "DISMISSED" = "OPEN") => ({ ref: ref("RecConflict", "c1"), candidateId: "cand", userId: "u-int", employeeId: "emp-int", status, detail: "Candidate's phone matches an employee's emergency contact" });
  const none = { ref: ref("RecDeclaration", "d1"), candidateId: "cand", declarerUserId: "u-int", relationship: "NONE" as const, at: T0 };
  const acted = { ref: ref("RecScorecard", "sc1"), candidateId: "cand", actorUserId: "u-int", at: plus(T0, 60) };
  it("declared 'no relationship' and acted → HIGH, with the match, the declaration and the action", () => {
    const f = wellFormed(detectUndeclaredLinks({ matches: [match()], declarations: [none], actions: [acted] }));
    expect(f[0]).toMatchObject({ kind: "UNDECLARED_LINK", severity: "HIGH", subjectUserId: "u-int", dedupeKey: "UNDECLARED_LINK:c1:u-int", recordIds: ["sc1"] });
    expect(f[0].evidence.map((e) => e.id)).toEqual(["c1", "d1", "sc1"]);
  });
  it("declared 'no relationship' without acting → MEDIUM; acted without any declaration → HIGH", () => {
    expect(detectUndeclaredLinks({ matches: [match()], declarations: [none], actions: [] })[0].severity).toBe("MEDIUM");
    expect(detectUndeclaredLinks({ matches: [match("CONFIRMED")], declarations: [], actions: [acted] })[0].severity).toBe("HIGH");
  });
  it("a declared relationship, a dismissed match, or no declaration and no action → nothing", () => {
    expect(detectUndeclaredLinks({ matches: [match()], declarations: [{ ...none, relationship: "FAMILY" }], actions: [acted] })).toEqual([]);
    expect(detectUndeclaredLinks({ matches: [match("DISMISSED")], declarations: [none], actions: [acted] })).toEqual([]);
    expect(detectUndeclaredLinks({ matches: [match()], declarations: [], actions: [] })).toEqual([]);
    expect(detectUndeclaredLinks({ matches: [match()], declarations: [{ ...none, declarerUserId: "someone-else" }], actions: [{ ...acted, actorUserId: "someone-else" }] })).toEqual([]);
  });
});

describe("review: flags decide nothing; only confirmed ones reach a score", () => {
  it("the person concerned can't review their own flag; a note is required; reviewed once", () => {
    const flag = { status: "OPEN" as const, subjectUserId: "u-hr" };
    expect(checkReview(flag, { reviewerUserId: "u-hr", outcome: "EXPLAINED", note: "It was a bulk import" })).toMatch(/own flag/);
    expect(checkReview(flag, { reviewerUserId: "u-md", outcome: "EXPLAINED", note: "ok" })).toMatch(/at least/);
    expect(checkReview(flag, { reviewerUserId: "u-md", outcome: "DISMISSED", note: "Checked the records" })).toMatch(/explained, corrected or confirmed/);
    expect(checkReview(flag, { reviewerUserId: "u-md", outcome: "CONFIRMED", note: "Checked the records" })).toBeNull();
    expect(checkReview({ ...flag, status: "CONFIRMED" }, { reviewerUserId: "u-md", outcome: "EXPLAINED", note: "Checked the records" })).toMatch(/already/);
  });
  it("an open or explained flag leaves the score alone; a confirmed one changes that record only", () => {
    const facts = { reportSubmissions: [{ ref: ref("HrChecklistInstance", "w1"), companyId: "co", dueAt: ist("2026-12-07T10:00:00"), doneAt: ist("2026-12-07T09:00:00") }] };
    const run = (status: "OPEN" | "EXPLAINED" | "CONFIRMED") => scoreScorecard(facts, "2026-12", DEFAULT_SCORECARD, { asOf: ist("2027-01-01T06:00:00"), integrityFlags: toScorecardIntegrity([{ id: "fl1", status, recordIds: ["w1"] }]) });
    expect(run("OPEN").kpis[12].earned).toBe(10);
    expect(run("EXPLAINED").kpis[12].earned).toBe(10);
    expect(run("CONFIRMED").kpis[12].earned).toBe(0);
  });
});

describe("a scan", () => {
  it("runs every detector; a second scan inserts nothing new", () => {
    const flags = runIntegrityScan(
      {
        tasks: [task("t1", "Collect PF documents"), task("t2", "Collect PF documents")],
        extensions: [{ task: ref("HrTask", "t1"), companyId: "co", assigneeEmployeeId: "emp-hr", assigneeUserId: "u-hr", extensions: [{ ref: ref("HrTaskExtension", "x1"), status: "APPROVED" }, { ref: ref("HrTaskExtension", "x2"), status: "APPROVED" }] }],
        refusedAttempts: [{ ref: ref("HrOpsAuditEvent", "a1"), actorId: "u-hr", record: ref("HrTask", "t1"), at: T0, message: "dueAt moves only with an approved extension" }],
      },
      ist("2026-12-22T01:00:00"),
    );
    expect(flags.map((f) => f.kind).sort()).toEqual(["CLOSED_RECORD_EDIT_ATTEMPT", "DUPLICATE_TASK", "REPEATED_EXTENSIONS"]);
    wellFormed(flags);
    const first = newFlags(flags, new Set());
    expect(first).toHaveLength(3);
    expect(newFlags(flags, new Set(first.map((f) => f.dedupeKey)))).toEqual([]);
    expect(newFlags([...flags, ...flags], new Set())).toHaveLength(3);
  });
});
