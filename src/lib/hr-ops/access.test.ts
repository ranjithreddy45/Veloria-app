import { describe, expect, it } from "vitest";
import { canAdministerHrOps, canAssignTasks, canReadCandidates, canSeeOfferPay, ownedAccess, readableCompanies, reportsOf, taskAccess, type Grant, type Viewer } from "./access";
import { likelyDuplicates, titleSimilarity } from "./duplicates";

const VG = "entity-veloria";
const NESTIVE = "entity-nestive";
const g = (role: Grant["role"], legalEntityId: string | null = null): Grant => ({ role, legalEntityId, departmentId: null, location: null });
const viewer = (over: Partial<Viewer>): Viewer => ({ userId: "u-x", employeeId: null, grants: [], isSuperAdmin: false, bootstrapOpen: false, managedEmployeeIds: new Set(), ...over });
const task = { legalEntityId: VG, assigneeEmployeeId: "e-hr", assignedById: "u-md" };

describe("task access", () => {
  it("the assignee sees and works their own task, but is never its verifier", () => {
    const hr = viewer({ userId: "u-hr", employeeId: "e-hr", grants: [g("VERIFIER")] });
    const a = taskAccess(hr, task);
    expect(a.canView).toBe(true);
    expect(a.actor).toMatchObject({ isAssignee: true, isVerifier: false });
  });
  it("an unrelated employee cannot see the task (AC 14)", () => {
    expect(taskAccess(viewer({ userId: "u-other", employeeId: "e-other" }), task).canView).toBe(false);
  });
  it("the assignee's manager (direct or indirect) can see it", () => {
    expect(taskAccess(viewer({ managedEmployeeIds: new Set(["e-hr"]) }), task).canView).toBe(true);
  });
  it("grants are scoped by company", () => {
    expect(taskAccess(viewer({ grants: [g("MANAGEMENT", NESTIVE)] }), task).canView).toBe(false);
    expect(taskAccess(viewer({ grants: [g("MANAGEMENT", VG)] }), task).actor.isManagement).toBe(true);
    expect(taskAccess(viewer({ grants: [g("MANAGEMENT")] }), task).actor.isManagement).toBe(true);
  });
  it("one person can hold several roles", () => {
    const md = viewer({ userId: "u-md", grants: [g("CEO"), g("VERIFIER")] });
    expect(taskAccess(md, task).actor).toMatchObject({ isAssigner: true, isManagement: true, isVerifier: true });
  });
  it("an auditor reads but cannot act", () => {
    const a = taskAccess(viewer({ grants: [g("AUDITOR")] }), task);
    expect(a).toMatchObject({ canView: true, isAuditorOnly: true, canWork: false });
    expect(a.actor).toMatchObject({ isAssignee: false, isAssigner: false, isManagement: false, isVerifier: false });
  });
  it("assigning needs CEO, Management or HR Head in scope", () => {
    expect(canAssignTasks(viewer({ grants: [g("HR_HEAD", VG)] }), { legalEntityId: VG })).toBe(true);
    expect(canAssignTasks(viewer({ grants: [g("HR_EXECUTIVE")] }), { legalEntityId: VG })).toBe(false);
  });
  it("administration: an unscoped CEO/Management grant; a Super Admin only before the first such grant", () => {
    expect(canAdministerHrOps(viewer({ isSuperAdmin: true, bootstrapOpen: true }))).toBe(true);
    expect(canAdministerHrOps(viewer({ isSuperAdmin: true, bootstrapOpen: false }))).toBe(false);
    expect(canAdministerHrOps(viewer({ grants: [g("MANAGEMENT", VG)] }))).toBe(false);
    expect(canAdministerHrOps(viewer({ grants: [g("CEO")] }))).toBe(true);
  });
});

describe("reportsOf", () => {
  it("walks the chain and survives a cycle", () => {
    const emps = [
      { id: "a", reportingManagerId: null },
      { id: "b", reportingManagerId: "a" },
      { id: "c", reportingManagerId: "b" },
      { id: "x", reportingManagerId: "y" },
      { id: "y", reportingManagerId: "x" },
    ];
    expect([...reportsOf(emps, "a")].sort()).toEqual(["b", "c"]);
    expect([...reportsOf(emps, "x")]).toEqual(["y"]);
  });
});

describe("duplicate warning", () => {
  const existing = [
    { id: "1", code: "HR-000001", title: "Collect Diwali bonus sheet", assigneeEmployeeId: "e-hr", assignedAt: new Date("2026-12-01"), currentDueAt: new Date("2026-12-20") },
  ];
  it("same assignee + similar title + overlapping dates", () => {
    expect(titleSimilarity("Collect the Diwali bonus sheet", "Collect Diwali bonus sheet")).toBe(1);
    expect(likelyDuplicates({ assigneeEmployeeId: "e-hr", title: "Collect Diwali bonus sheet!", startAt: new Date("2026-12-10"), dueAt: new Date("2026-12-15") }, existing)).toHaveLength(1);
  });
  it("different assignee, different title, or no overlap → no warning", () => {
    expect(likelyDuplicates({ assigneeEmployeeId: "e-x", title: "Collect Diwali bonus sheet", startAt: new Date("2026-12-10"), dueAt: new Date("2026-12-15") }, existing)).toHaveLength(0);
    expect(likelyDuplicates({ assigneeEmployeeId: "e-hr", title: "Book interview room", startAt: new Date("2026-12-10"), dueAt: new Date("2026-12-15") }, existing)).toHaveLength(0);
    expect(likelyDuplicates({ assigneeEmployeeId: "e-hr", title: "Collect Diwali bonus sheet", startAt: new Date("2026-12-21"), dueAt: new Date("2026-12-22") }, existing)).toHaveLength(0);
  });
});

describe("checklist items and end-of-day reports (AC 14)", () => {
  const item = { ownerEmployeeId: "e-hr", legalEntityId: VG };
  it("the owner sees their own but never verifies it", () => {
    expect(ownedAccess(viewer({ employeeId: "e-hr", grants: [g("VERIFIER")] }), item)).toMatchObject({ canView: true, isOwner: true, canVerify: false });
  });
  it("an unrelated employee, or a role for another company, sees nothing", () => {
    expect(ownedAccess(viewer({ employeeId: "e-other" }), item).canView).toBe(false);
    expect(ownedAccess(viewer({ grants: [g("HR_HEAD", NESTIVE)] }), item).canView).toBe(false);
    expect(ownedAccess(viewer({ grants: [g("RECRUITER")] }), item).canView).toBe(false);
  });
  it("the owner's manager and the company's read roles see it; verifiers and management can verify", () => {
    expect(ownedAccess(viewer({ managedEmployeeIds: new Set(["e-hr"]) }), item)).toMatchObject({ canView: true, canVerify: false });
    expect(ownedAccess(viewer({ grants: [g("AUDITOR", VG)] }), item)).toMatchObject({ canView: true, canVerify: false });
    expect(ownedAccess(viewer({ grants: [g("VERIFIER", VG)] }), item)).toMatchObject({ canView: true, canVerify: true });
    expect(ownedAccess(viewer({ grants: [g("MANAGEMENT")] }), item)).toMatchObject({ canView: true, canVerify: true, isManagement: true });
  });
  it("readable companies", () => {
    expect(readableCompanies(viewer({ grants: [g("HR_HEAD", VG), g("AUDITOR", NESTIVE)] }))).toEqual([VG, NESTIVE]);
    expect(readableCompanies(viewer({ grants: [g("CEO")] }))).toBe("all");
    expect(readableCompanies(viewer({ grants: [g("RECRUITER")] }))).toEqual([]);
  });
});

describe("recruitment reads and pay (M5, D75)", () => {
  const dept = (role: Grant["role"], legalEntityId: string | null): Grant => ({ role, legalEntityId, departmentId: "dep-kitchen", location: null });
  it("reads a company's candidates only with a company-wide grant there", () => {
    expect(canReadCandidates(viewer({ grants: [g("RECRUITER", VG)] }), VG)).toBe(true);
    expect(canReadCandidates(viewer({ grants: [g("RECRUITER", NESTIVE)] }), VG)).toBe(false);
    expect(canReadCandidates(viewer({ grants: [g("AUDITOR")] }), VG)).toBe(true);
    expect(canReadCandidates(viewer({ grants: [dept("DEPARTMENT_HEAD", VG)] }), VG)).toBe(false);
  });
  it("shows offer pay to management/HR head for the company, payroll, or someone taking part", () => {
    const none = { crmPayroll: false, involved: false };
    expect(canSeeOfferPay(viewer({ grants: [g("RECRUITER", VG)] }), VG, none)).toBe(false);
    expect(canSeeOfferPay(viewer({ grants: [g("HR_HEAD", VG)] }), VG, none)).toBe(true);
    expect(canSeeOfferPay(viewer({ grants: [g("MANAGEMENT", NESTIVE)] }), VG, none)).toBe(false);
    expect(canSeeOfferPay(viewer({ grants: [g("RECRUITER", VG)] }), VG, { crmPayroll: true, involved: false })).toBe(true);
    expect(canSeeOfferPay(viewer({ grants: [] }), VG, { crmPayroll: false, involved: true })).toBe(true);
    expect(canSeeOfferPay(viewer({ grants: [g("CEO")] }), null, none)).toBe(true);
  });
});
