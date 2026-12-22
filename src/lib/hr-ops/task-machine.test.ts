import { describe, expect, it } from "vitest";
import { allowedNextStatuses, checkTransition, isOverdue, type Actor, type HrTaskStatus } from "./task-machine";

const assignee: Actor = { isAssignee: true, isAssigner: false, isManagement: false, isVerifier: false };
const verifier: Actor = { isAssignee: false, isAssigner: false, isManagement: false, isVerifier: true };
const mgmt: Actor = { isAssignee: false, isAssigner: true, isManagement: true, isVerifier: false };
const stranger: Actor = { isAssignee: false, isAssigner: false, isManagement: false, isVerifier: false };
const base = { evidenceRequired: false, evidenceCount: 0 };
const go = (from: HrTaskStatus, to: HrTaskStatus, actor: Actor, note?: string, extra: Partial<typeof base> & { explanationPending?: boolean } = {}) =>
  checkTransition({ from, to, actor, note, ...base, ...extra });

describe("spec 3.2 transitions", () => {
  it("assignee walks the happy path", () => {
    expect(go("ASSIGNED", "ACKNOWLEDGED", assignee)).toMatchObject({ ok: true, effect: { stamp: ["acknowledgedAt"] } });
    expect(go("ACKNOWLEDGED", "IN_PROGRESS", assignee).ok).toBe(true);
    expect(go("IN_PROGRESS", "SUBMITTED", assignee)).toMatchObject({ ok: true, effect: { verificationStatus: "PENDING" } });
    expect(go("SUBMITTED", "COMPLETED", verifier)).toMatchObject({ ok: true, effect: { status: "COMPLETED", verificationStatus: "VERIFIED" } });
  });

  it("waiting and blocked need the name of who or what is awaited", () => {
    expect(go("IN_PROGRESS", "BLOCKED", assignee)).toMatchObject({ ok: false });
    expect(go("IN_PROGRESS", "AWAITING_INFO", assignee, "Finance — salary sheet").ok).toBe(true);
    expect(go("BLOCKED", "IN_PROGRESS", assignee).ok).toBe(true);
  });

  it("evidence is required before submitting when the task says so", () => {
    expect(go("IN_PROGRESS", "SUBMITTED", assignee, undefined, { evidenceRequired: true, evidenceCount: 0 })).toMatchObject({ ok: false });
    expect(go("IN_PROGRESS", "SUBMITTED", assignee, undefined, { evidenceRequired: true, evidenceCount: 1 }).ok).toBe(true);
  });

  it("the verifier can never be the assignee (AC 8)", () => {
    expect(go("SUBMITTED", "COMPLETED", { ...verifier, isAssignee: true })).toMatchObject({ ok: false, error: "You can't verify your own task." });
    expect(go("SUBMITTED", "COMPLETED", stranger)).toMatchObject({ ok: false });
  });

  it("management verifies only when the verifier rule says so (D189: no Verifier named), never as the assignee", () => {
    expect(go("SUBMITTED", "COMPLETED", mgmt)).toMatchObject({ ok: false });
    expect(go("SUBMITTED", "REOPENED", mgmt, "Wrong month")).toMatchObject({ ok: false });
    const fallback: Actor = { ...mgmt, isVerifier: true };
    expect(go("SUBMITTED", "COMPLETED", fallback)).toMatchObject({ ok: true, effect: { verificationStatus: "VERIFIED" } });
    expect(go("SUBMITTED", "REOPENED", fallback, "Wrong month")).toMatchObject({ ok: true, effect: { verificationStatus: "REJECTED" } });
    expect(go("SUBMITTED", "COMPLETED", { ...fallback, isAssignee: true })).toMatchObject({ ok: false, error: "You can't verify your own task." });
  });

  it("verifier rejects with a reason; the submission is cleared and history keeps it", () => {
    expect(go("SUBMITTED", "REOPENED", verifier)).toMatchObject({ ok: false });
    expect(go("SUBMITTED", "REOPENED", verifier, "Proof is for the wrong month")).toMatchObject({
      ok: true,
      effect: { status: "REOPENED", verificationStatus: "REJECTED", clear: ["submittedAt"] },
    });
    expect(go("REOPENED", "IN_PROGRESS", assignee).ok).toBe(true);
  });

  it("only management reopens a completed task, with a reason (AC 8)", () => {
    expect(go("COMPLETED", "REOPENED", verifier, "wrong")).toMatchObject({ ok: false });
    expect(go("COMPLETED", "REOPENED", mgmt)).toMatchObject({ ok: false });
    expect(go("COMPLETED", "REOPENED", mgmt, "Completed incorrectly — joining letter missing")).toMatchObject({
      ok: true,
      effect: { clear: ["submittedAt", "completedAt", "verifiedAt"] },
    });
  });

  it("cancel: assigner or management, any open status, reason mandatory", () => {
    expect(go("IN_PROGRESS", "CANCELLED", assignee, "no longer needed")).toMatchObject({ ok: false });
    expect(go("SUBMITTED", "CANCELLED", mgmt, "Duplicate of HR-000012").ok).toBe(true);
    expect(go("COMPLETED", "CANCELLED", mgmt, "x x x")).toMatchObject({ ok: false });
    expect(go("ASSIGNED", "CANCELLED", mgmt)).toMatchObject({ ok: false });
  });

  it("anything not in the table is refused", () => {
    expect(go("ASSIGNED", "COMPLETED", mgmt).ok).toBe(false);
    expect(go("ASSIGNED", "IN_PROGRESS", assignee).ok).toBe(false);
    expect(go("IN_PROGRESS", "COMPLETED", assignee).ok).toBe(false);
  });

  it("auto-verify completes a submission as the system, recorded as such", () => {
    expect(go("SUBMITTED", "COMPLETED", { ...stranger, isSystem: true })).toMatchObject({ ok: true, effect: { verificationStatus: "AUTO_VERIFIED" } });
  });

  it("a pending delay explanation blocks the assignee's status changes (spec 4.2)", () => {
    expect(go("IN_PROGRESS", "SUBMITTED", assignee, undefined, { explanationPending: true })).toMatchObject({ ok: false });
    // Not even by cancelling a task they assigned themselves...
    expect(go("IN_PROGRESS", "CANCELLED", { ...assignee, isAssigner: true }, "never mind", { explanationPending: true })).toMatchObject({ ok: false });
    // ...but management still can.
    expect(go("IN_PROGRESS", "CANCELLED", { ...assignee, isAssigner: true, isManagement: true }, "duplicate task", { explanationPending: true }).ok).toBe(true);
  });

  it("lists only the buttons that will work", () => {
    expect(allowedNextStatuses("IN_PROGRESS", assignee, base)).toEqual(["AWAITING_INFO", "BLOCKED", "SUBMITTED"]);
    expect(allowedNextStatuses("SUBMITTED", verifier, base)).toEqual(["COMPLETED", "REOPENED"]);
  });
});

describe("overdue is computed (spec 3.2)", () => {
  const due = new Date("2026-12-21T13:30:00.000Z");
  const after = new Date("2026-12-21T13:31:00.000Z");
  it("open and past due", () => expect(isOverdue({ status: "IN_PROGRESS", currentDueAt: due }, after)).toBe(true));
  it("submitting stops the assignee's clock", () => expect(isOverdue({ status: "SUBMITTED", currentDueAt: due }, after)).toBe(false));
  it("finished tasks are never overdue", () => {
    expect(isOverdue({ status: "COMPLETED", currentDueAt: due }, after)).toBe(false);
    expect(isOverdue({ status: "CANCELLED", currentDueAt: due }, after)).toBe(false);
  });
  it("not before the due time", () => expect(isOverdue({ status: "ASSIGNED", currentDueAt: due }, due)).toBe(false));
});
