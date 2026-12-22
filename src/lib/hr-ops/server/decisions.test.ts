import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/hr-ops/access";

// ------------------------------------------------------------
// Every source is mocked: these tests check how the inbox puts them together
// (one count = the list's length, order, switches, the session guard), not the
// sources' own access rules, which have their own tests.
// ------------------------------------------------------------
const h = vi.hoisted(() => ({
  sessionUserId: "u-me" as string | null,
  flags: { scorecard: true } as Record<string, boolean>,
  centre: { success: true, data: { items: [] as unknown[], elsewhere: { leaveApprovals: 0 } } } as unknown,
  checklist: { success: true, data: { toVerify: [] as unknown[] } } as unknown,
  queue: { success: false, error: "off" } as unknown,
  myPart: { success: false, error: "off" } as unknown,
  integrity: { success: true, data: [] as unknown[] } as unknown,
  disputes: [] as unknown[],
}));

vi.mock("@/../auth", () => ({ auth: async () => (h.sessionUserId ? { user: { id: h.sessionUserId } } : null) }));
vi.mock("@/lib/hr-ops/server/flags", () => ({ isHrOpsFlagOn: async (k: string) => h.flags[k] === true }));
vi.mock("@/actions/hr-ops-followup.actions", () => ({ getApprovalCentre: async () => h.centre }));
vi.mock("@/actions/hr-ops-checklist.actions", () => ({ getMyChecklist: async () => h.checklist }));
vi.mock("@/actions/hr-ops-integrity.actions", () => ({ listIntegrityFlags: async () => h.integrity }));
vi.mock("@/actions/hr-ops-recruitment.actions", () => ({ getRecruitmentQueue: async () => h.queue, getMyRecruitmentPart: async () => h.myPart }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    hrTask: { findMany: async () => [{ id: "t1", assignee: { firstName: "Asha", lastName: "K" } }, { id: "t2", assignee: { firstName: "Ravi", lastName: null } }] },
    hrScoreDispute: { findMany: async () => h.disputes },
    employee: { findMany: async () => [{ id: "e-sub", firstName: "Meena", lastName: "R" }] },
    recConflict: { findMany: async () => [] },
    recEvaluatorAssignment: { findMany: async () => [] },
    leaveRequest: { count: async () => 2 },
  },
}));

import { countMyDecisions, getMyDecisions, hiringRows, listMyDecisions } from "./decisions";
import { countByGroup, sortDecisions, waitedFor } from "@/lib/hr-ops/decisions-sort";

const viewer = (over: Partial<Viewer> = {}): Viewer => ({
  userId: "u-me", employeeId: "e-me", grants: [{ role: "MANAGEMENT", legalEntityId: null, departmentId: null, location: null }],
  isSuperAdmin: false, bootstrapOpen: false, managedEmployeeIds: new Set(), ...over,
});

const iso = (d: string) => new Date(d).toISOString();
const future = new Date(Date.now() + 86_400_000).toISOString();

function seed() {
  h.sessionUserId = "u-me";
  h.flags = { scorecard: true };
  h.centre = {
    success: true,
    data: {
      items: [
        { kind: "Deadline request", id: "x1", taskId: "t1", code: "HR-1", title: "PF return", waitingSince: iso("2026-12-20T10:00:00Z"), dueAt: future, detail: `New deadline asked: ${future}`, overdue: false },
        { kind: "Verification", id: "t2", taskId: "t2", code: "HR-2", title: "Offer letters", waitingSince: iso("2026-12-21T10:00:00Z"), dueAt: iso("2026-12-21T12:00:00Z"), detail: "Submitted for verification", overdue: true },
      ],
      elsewhere: { leaveApprovals: 2 },
    },
  };
  h.checklist = { success: true, data: { toVerify: [{ id: "c1", title: "Attendance uploaded", ownerName: "Ravi", completedAt: iso("2026-12-19T09:00:00Z"), dueAt: iso("2026-12-19T12:00:00Z"), frequency: "DAILY" }] } };
  h.integrity = {
    success: true,
    data: [
      { id: "f1", title: "Many changes in one hour", kindLabel: "Bulk changes", subjectName: "Asha K", subjectNote: null, raisedAt: iso("2026-12-18T09:00:00Z"), status: "OPEN", access: { canView: true, isSubject: false, canReview: true } },
      { id: "f2", title: "About me", kindLabel: "Bulk changes", subjectName: "Me", subjectNote: null, raisedAt: iso("2026-12-18T09:00:00Z"), status: "OPEN", access: { canView: true, isSubject: true, canReview: false } },
    ],
  };
  h.queue = { success: false, error: "Recruitment accountability is switched off." };
  h.myPart = { success: false, error: "Recruitment accountability is switched off." };
  h.disputes = [
    { id: "d1", reason: "Counted twice", raisedAt: new Date("2026-12-17T09:00:00Z"), raisedById: "u-sub", snapshot: { subjectEmployeeId: "e-sub", subjectUserId: "u-sub", legalEntityId: "le1", periodKey: "2026-11", inputs: { companies: ["le1"] } } },
  ];
}

describe("To decide: one list, one count", () => {
  beforeEach(seed);

  it("count equals the list's length, whatever the sources hold", async () => {
    const v = viewer();
    const list = await listMyDecisions(v);
    expect(list.length).toBe(5); // time request, task check, daily check, double-check, dispute (not the flag about me)
    expect(await countMyDecisions(v)).toBe(list.length);

    h.integrity = { success: false, error: "Integrity checks are switched off." };
    h.flags.scorecard = false;
    expect(await countMyDecisions(v)).toBe((await listMyDecisions(v)).length);
    expect(await countMyDecisions(v)).toBe(3);
  });

  it("a limit shortens the list but never the count", async () => {
    const v = viewer();
    expect(await listMyDecisions(v, { limit: 2 })).toHaveLength(2);
    expect(await countMyDecisions(v)).toBe(5);
  });

  it("puts overdue first, then oldest first", async () => {
    const list = await listMyDecisions(viewer());
    expect(list[0]).toMatchObject({ kind: "task_check", overdue: true, who: "Ravi" });
    expect(list.slice(1).map((i) => i.kind)).toEqual(["score_dispute", "double_check", "daily_check", "time_request"]);
  });

  it("returns exactly the contract's fields", async () => {
    const [first] = await listMyDecisions(viewer());
    expect(Object.keys(first).sort()).toEqual(["dueAt", "href", "id", "kind", "overdue", "title", "waitingSince", "who"]);
  });

  it("time requests are decided in place; checks open the record", async () => {
    const { rows } = await getMyDecisions(viewer());
    expect(rows.find((r) => r.kind === "time_request")).toMatchObject({ inPlace: { type: "time_request", extensionId: "x1" }, href: "/hr-ops/tasks/t1", who: "Asha K" });
    expect(rows.find((r) => r.kind === "task_check")).toMatchObject({ inPlace: null, button: "Check it" });
    expect(rows.find((r) => r.kind === "double_check")?.href).toBe("/hr-ops/integrity?flag=f1");
  });

  it("leave requests are a separate line, not in the count", async () => {
    const v = viewer();
    const d = await getMyDecisions(v);
    expect(d.elsewhere.leaveApprovals).toBe(2);
    expect(d.rows.length).toBe(await countMyDecisions(v));
  });

  it("score disputes: never to the person who raised it, nor to someone without management for the company", async () => {
    expect((await listMyDecisions(viewer({ userId: "u-sub", employeeId: "e-sub" }))).some((i) => i.kind === "score_dispute")).toBe(false);
    const scoped = viewer({ grants: [{ role: "MANAGEMENT", legalEntityId: "le-other", departmentId: null, location: null }] });
    expect((await listMyDecisions(scoped)).some((i) => i.kind === "score_dispute")).toBe(false);
  });

  it("never lists the session's items for a different viewer", async () => {
    h.sessionUserId = "u-someone-else";
    const list = await listMyDecisions(viewer());
    expect(list.map((i) => i.kind)).toEqual(["score_dispute"]);
    expect(await countMyDecisions(viewer())).toBe(1);
  });

  it("a source that throws adds nothing and breaks nothing", async () => {
    h.checklist = Promise.reject(new Error("db down"));
    (h.checklist as Promise<unknown>).catch(() => {});
    const v = viewer();
    expect(await countMyDecisions(v)).toBe((await listMyDecisions(v)).length);
  });

  it("someone with nothing to decide gets an empty list", async () => {
    h.centre = { success: false, error: "HR tasks are switched off." };
    h.checklist = { success: false, error: "HR checklists are switched off." };
    h.integrity = { success: true, data: [] };
    h.disputes = [];
    expect(await listMyDecisions(viewer({ grants: [] }))).toEqual([]);
    expect(await countMyDecisions(viewer({ grants: [] }))).toBe(0);
  });
});

describe("hiring rows match the shared hiring count", () => {
  const now = new Date("2026-12-22T10:00:00Z");
  const q = {
    requisitions: [{ id: "r1", title: "Recruiter", company: "Acme", band: "B", raisedBy: "Asha", raisedAt: iso("2026-12-20T09:00:00Z"), dueAt: iso("2026-12-21T09:00:00Z"), reason: "Backfill" }],
    approvals: [
      { id: "a1", kind: "OFFER_BUDGET", label: "Salary and budget approval", candidateId: "k1", candidate: "Kiran", requestedBy: "Asha", requestedAt: iso("2026-12-19T09:00:00Z"), dueAt: iso("2026-12-23T09:00:00Z"), reason: "Strong fit", detail: null, canDecide: true, blocked: null, approverNames: [] },
      { id: "a2", kind: "OFFER_LETTER", label: "Offer-letter approval", candidateId: "k2", candidate: "Lata", requestedBy: "Asha", requestedAt: iso("2026-12-19T09:00:00Z"), dueAt: iso("2026-12-23T09:00:00Z"), reason: "x", detail: null, canDecide: false, blocked: null, approverNames: [] },
    ],
    conflicts: [
      { id: "cf1", candidateId: "k2", candidate: "Lata", person: "Ravi", detail: "Cousin", createdAt: iso("2026-12-18T09:00:00Z"), canReview: true },
      { id: "cf2", candidateId: "k2", candidate: "Lata", person: "Me", detail: "Me", createdAt: iso("2026-12-18T09:00:00Z"), canReview: false },
    ],
    needEvaluator: [{ candidateId: "k2", candidate: "Lata", people: ["Ravi"] }],
    evaluatorOptions: [],
    waiting: { requisitions: 1, approvals: 1, conflicts: 1, evaluatorsNeeded: 1, interviews: 1, evaluations: 1, total: 6 },
  };
  const m = {
    candidates: [
      { id: "k1", name: "Kiran", declaredEvaluation: true, declaredOffer: true, conflicted: false },
      { id: "k3", name: "Om", declaredEvaluation: false, declaredOffer: false, conflicted: false },
    ],
    approvals: [{ id: "a1", kind: "OFFER_BUDGET", label: "Salary and budget approval", candidateId: "k1", needs: "OFFER" as const, reason: "Strong fit", detail: null, requestedBy: "Asha", dueAt: iso("2026-12-23T09:00:00Z") }],
    interviews: [{ id: "i1", candidateId: "k3", round: "Round 1", scheduledAt: iso("2026-12-20T09:00:00Z"), feedbackDueAt: iso("2026-12-21T09:00:00Z") }],
    evaluations: [{ id: "ev1", candidateId: "k3", reason: "Independent" }, { id: "ev2", candidateId: "k1", reason: "Declared already" }],
    criteria: [],
  };

  it("one row per counted item, each once", () => {
    const rows = hiringRows(q as never, m as never, now, { evaluator: new Map(), assignment: new Map() });
    expect(rows).toHaveLength(q.waiting.total);
    expect(rows.map((r) => r.kind).sort()).toEqual(["hiring_approval", "hiring_conflict", "hiring_declaration", "hiring_evaluator", "hiring_interview", "hiring_request"]);
  });

  it("an approval is decided in place only once I've declared for it", () => {
    const rows = hiringRows(q as never, m as never, now, { evaluator: new Map(), assignment: new Map() });
    expect(rows.find((r) => r.id === "a1")).toMatchObject({ inPlace: { type: "hiring_approval", approvalId: "a1" }, button: "Decide" });
    const undeclared = { ...m, candidates: m.candidates.map((c) => (c.id === "k1" ? { ...c, declaredOffer: false } : c)) };
    expect(hiringRows(q as never, undeclared as never, now, { evaluator: new Map(), assignment: new Map() }).find((r) => r.id === "a1")).toMatchObject({ inPlace: null, button: "Declare and decide", href: "/hr-ops/recruitment/my-part" });
  });

  it("marks past-due hiring items overdue", () => {
    const rows = hiringRows(q as never, m as never, now, { evaluator: new Map(), assignment: new Map() });
    expect(rows.find((r) => r.kind === "hiring_request")?.overdue).toBe(true);
    expect(rows.find((r) => r.kind === "hiring_interview")?.overdue).toBe(true);
    expect(rows.find((r) => r.kind === "hiring_approval")?.overdue).toBe(false);
  });
});

describe("decisions-sort (pure)", () => {
  it("drops repeats of the same kind and id, keeps the same id under different kinds", () => {
    const a = { id: "1", kind: "task_check", waitingSince: "2026-12-01", overdue: false };
    expect(sortDecisions([a, { ...a }, { ...a, kind: "time_request" }])).toHaveLength(2);
  });
  it("counts per chip, and every item lands in exactly one chip", () => {
    const c = countByGroup([{ kind: "task_check" }, { kind: "daily_check" }, { kind: "hiring_interview" }, { kind: "score_dispute" }, { kind: "unknown" }]);
    expect(c).toEqual({ all: 5, tasks: 3, time: 0, hiring: 1, double: 0, disputes: 1 });
    expect(c.tasks + c.time + c.hiring + c.double + c.disputes).toBe(c.all);
  });
  it("says how long in plain words", () => {
    const now = Date.parse("2026-12-22T10:00:00Z");
    expect(waitedFor("2026-12-22T09:59:30Z", now)).toBe("just now");
    expect(waitedFor("2026-12-22T09:30:00Z", now)).toBe("30 minutes");
    expect(waitedFor("2026-12-22T09:00:00Z", now)).toBe("1 hour");
    expect(waitedFor("2026-12-21T10:00:00Z", now)).toBe("1 day");
    expect(waitedFor("2026-12-20T09:00:00Z", now)).toBe("2 days");
  });
});
