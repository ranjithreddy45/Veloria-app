// D189: who verifies a submitted task — the Verifier, else management, never the assignee.
import { describe, expect, it } from "vitest";
import { taskAccess, type Viewer } from "./access";
import { checkTransition } from "./task-machine";
import { mayVerifyTask, taskVerifiers, type HolderGrant } from "./task-verifier";

const g = (userId: string, role: HolderGrant["role"], legalEntityId: string | null = null, departmentId: string | null = null): HolderGrant => ({ userId, role, legalEntityId, departmentId, location: null });
const task = { legalEntityId: "coA", departmentId: null, location: null, assigneeEmployeeId: "emp-hr", assignedById: "u-mgmt", assigneeUserId: "u-hr" };
const viewer = (userId: string, grants: HolderGrant[], employeeId: string | null = null): Viewer => ({
  userId, employeeId, grants: grants.filter((x) => x.userId === userId), isSuperAdmin: false, bootstrapOpen: false, managedEmployeeIds: new Set(),
});

/** What the action does: taskAccess, then mayVerifyTask for actor.isVerifier, then the transition rules. */
function canComplete(userId: string, grants: HolderGrant[], employeeId: string | null = null, t = task) {
  const v = viewer(userId, grants, employeeId);
  const base = taskAccess(v, t);
  const isVerifier = mayVerifyTask(v, t, taskVerifiers(grants, t));
  const actor = { ...base.actor, isVerifier };
  return {
    complete: checkTransition({ from: "SUBMITTED", to: "COMPLETED", actor, evidenceRequired: false, evidenceCount: 0 }).ok,
    sendBack: checkTransition({ from: "SUBMITTED", to: "REOPENED", actor, note: "Proof is for the wrong month", evidenceRequired: false, evidenceCount: 0 }).ok,
  };
}

describe("taskVerifiers (D189)", () => {
  it("no Verifier: management covering the task verifies, and is who gets told", () => {
    const grants = [g("u-mgmt", "MANAGEMENT", "coA"), g("u-ceo", "CEO"), g("u-other", "MANAGEMENT", "coB"), g("u-head", "HR_HEAD", "coA")];
    expect(taskVerifiers(grants, task)).toEqual({ by: "MANAGEMENT", userIds: ["u-mgmt", "u-ceo"] });
    expect(canComplete("u-mgmt", grants)).toEqual({ complete: true, sendBack: true });
    expect(canComplete("u-ceo", grants)).toEqual({ complete: true, sendBack: true });
    // Management of another company, and the HR Head, may not.
    expect(canComplete("u-other", grants)).toEqual({ complete: false, sendBack: false });
    expect(canComplete("u-head", grants)).toEqual({ complete: false, sendBack: false });
  });

  it("the assignee never verifies, even when they hold Management", () => {
    const grants = [g("u-hr", "MANAGEMENT", "coA"), g("u-mgmt", "MANAGEMENT", "coA")];
    expect(taskVerifiers(grants, task).userIds).toEqual(["u-mgmt"]);
    expect(canComplete("u-hr", grants, "emp-hr")).toEqual({ complete: false, sendBack: false });
    // Matched by employee record too, if the login link differs.
    expect(mayVerifyTask(viewer("u-x", [g("u-x", "MANAGEMENT")], "emp-hr"), task, { by: "MANAGEMENT", userIds: ["u-x"] })).toBe(false);
  });

  it("an assignee who is the only Verifier doesn't count: management verifies", () => {
    const grants = [g("u-hr", "VERIFIER", "coA"), g("u-mgmt", "MANAGEMENT", "coA")];
    expect(taskVerifiers(grants, task)).toEqual({ by: "MANAGEMENT", userIds: ["u-mgmt"] });
    expect(canComplete("u-hr", grants, "emp-hr").complete).toBe(false);
    expect(canComplete("u-mgmt", grants).complete).toBe(true);
  });

  it("a company-scoped Verifier covers only its own company", () => {
    const grants = [g("u-ver", "VERIFIER", "coB"), g("u-mgmt", "MANAGEMENT", "coA")];
    expect(taskVerifiers(grants, task)).toEqual({ by: "MANAGEMENT", userIds: ["u-mgmt"] });
    expect(canComplete("u-ver", grants).complete).toBe(false);
    const inB = { ...task, legalEntityId: "coB" };
    expect(taskVerifiers(grants, inB)).toEqual({ by: "VERIFIER", userIds: ["u-ver"] });
    expect(canComplete("u-ver", grants, null, inB).complete).toBe(true);
  });

  it("a named Verifier takes over: management no longer verifies, unless they are the Verifier too", () => {
    const grants = [g("u-ver", "VERIFIER", "coA"), g("u-mgmt", "MANAGEMENT", "coA"), g("u-md", "MANAGEMENT"), g("u-md", "VERIFIER")];
    expect(taskVerifiers(grants, task)).toEqual({ by: "VERIFIER", userIds: ["u-ver", "u-md"] });
    expect(canComplete("u-ver", grants)).toEqual({ complete: true, sendBack: true });
    expect(canComplete("u-mgmt", grants)).toEqual({ complete: false, sendBack: false });
    expect(canComplete("u-md", grants)).toEqual({ complete: true, sendBack: true });
  });

  it("an unscoped Verifier covers every company", () => {
    const grants = [g("u-ver", "VERIFIER"), g("u-mgmt", "MANAGEMENT", "coA")];
    expect(taskVerifiers(grants, task).by).toBe("VERIFIER");
    expect(canComplete("u-mgmt", grants).complete).toBe(false);
  });

  it("nobody covering the task: nobody can verify", () => {
    const grants = [g("u-other", "MANAGEMENT", "coB"), g("u-aud", "AUDITOR", "coA")];
    expect(taskVerifiers(grants, task)).toEqual({ by: "NOBODY", userIds: [] });
    expect(canComplete("u-aud", grants).complete).toBe(false);
  });

  it("a department-scoped Verifier of another department doesn't cover the task (same coverage as every grant)", () => {
    const grants = [g("u-ver", "VERIFIER", "coA", "dept-sales"), g("u-mgmt", "MANAGEMENT", "coA")];
    expect(taskVerifiers(grants, { ...task, departmentId: "dept-hr" }).by).toBe("MANAGEMENT");
    expect(taskVerifiers(grants, { ...task, departmentId: "dept-sales" })).toEqual({ by: "VERIFIER", userIds: ["u-ver"] });
  });

  it("the assigner who is management may verify while no Verifier is named (spec 3.2 bars only the assignee)", () => {
    const grants = [g("u-mgmt", "MANAGEMENT", "coA")];
    expect(canComplete("u-mgmt", grants).complete).toBe(true);
  });
});
