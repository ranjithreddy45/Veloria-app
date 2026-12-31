import { describe, expect, it } from "vitest";
import { dueWords, isDueToday, isLate, lateBy, taskNextStep, type NextStepInput } from "./task-next-step";
import { allowedNextStatuses, type Actor, type HrTaskStatus } from "./task-machine";

// 22 Dec 2026, 12:00 IST.
const NOW = new Date("2026-12-22T06:30:00Z");
// 23 Dec, 5:00 pm IST.
const DUE = new Date("2026-12-23T11:30:00Z");

const assignee: Actor = { isAssignee: true, isAssigner: false, isManagement: false, isVerifier: false };
const checker: Actor = { isAssignee: false, isAssigner: false, isManagement: false, isVerifier: true };
const mgmt: Actor = { isAssignee: false, isAssigner: true, isManagement: true, isVerifier: false };

/** The input the server builds, with `next` from the real state machine. */
function input(status: HrTaskStatus, actor: Actor, extra: Partial<NextStepInput> & { explanationPending?: boolean } = {}): NextStepInput {
  const { explanationPending, ...rest } = extra;
  const evidenceRequired = rest.evidenceRequired ?? false;
  const evidenceCount = rest.evidenceCount ?? 0;
  return {
    status,
    currentDueAt: DUE,
    now: NOW,
    next: allowedNextStatuses(status, actor, { evidenceRequired, evidenceCount, explanationPending }),
    isAssignee: actor.isAssignee,
    assigneeName: "Asha Rao",
    checkedBy: "VERIFIER",
    explanationDue: explanationPending,
    ...rest,
  };
}

describe("lateBy / isLate / dueWords", () => {
  it("says how late in hours, then days", () => {
    expect(lateBy(NOW, new Date(NOW.getTime() + 20 * 60_000))).toBe("less than an hour late");
    expect(lateBy(NOW, new Date(NOW.getTime() + 60 * 60_000))).toBe("1 hour late");
    expect(lateBy(NOW, new Date(NOW.getTime() + 5 * 3_600_000))).toBe("5 hours late");
    expect(lateBy(NOW, new Date(NOW.getTime() + 25 * 3_600_000))).toBe("1 day late");
    expect(lateBy(NOW, new Date(NOW.getTime() + 3 * 86_400_000 + 1000))).toBe("3 days late");
  });

  it("is late only while the task is with the assignee", () => {
    const after = new Date(DUE.getTime() + 1000);
    expect(isLate("IN_PROGRESS", DUE, after)).toBe(true);
    expect(isLate("SUBMITTED", DUE, after)).toBe(false);
    expect(isLate("COMPLETED", DUE, after)).toBe(false);
    expect(isLate("IN_PROGRESS", DUE, NOW)).toBe(false);
  });

  it("due today means today in India, still open and not late", () => {
    expect(isDueToday("IN_PROGRESS", new Date("2026-12-22T12:30:00Z"), NOW)).toBe(true);
    expect(isDueToday("IN_PROGRESS", new Date("2026-12-22T05:30:00Z"), NOW)).toBe(false); // 11:00 IST, already late
    expect(isDueToday("SUBMITTED", new Date("2026-12-22T12:30:00Z"), NOW)).toBe(false);
    expect(isDueToday("IN_PROGRESS", new Date("2026-12-22T19:00:00Z"), NOW)).toBe(false); // 23 Dec IST
  });

  it("reads like a sentence part for each state, on India dates", () => {
    expect(dueWords("IN_PROGRESS", DUE, NOW)).toBe("due tomorrow, 5:00 pm");
    expect(dueWords("IN_PROGRESS", new Date("2026-12-22T12:30:00Z"), NOW)).toBe("due today, 6:00 pm");
    // 23 Dec 00:30 IST is "tomorrow" in India although it is still 22 Dec in UTC.
    expect(dueWords("ASSIGNED", new Date("2026-12-22T19:00:00Z"), NOW)).toBe("due tomorrow, 12:30 am");
    expect(dueWords("ASSIGNED", new Date("2026-12-26T11:30:00Z"), NOW)).toMatch(/^due 26 Dec, 5:00 pm$/i);
    expect(dueWords("IN_PROGRESS", new Date(NOW.getTime() - 3 * 86_400_000), NOW)).toBe("3 days late");
    expect(dueWords("SUBMITTED", new Date(NOW.getTime() - 3 * 86_400_000), NOW)).toBe("waiting to be checked");
    expect(dueWords("COMPLETED", DUE, NOW, "2026-12-21T10:40:00Z")).toMatch(/^done 21 Dec, 4:10 pm$/i);
    expect(dueWords("CANCELLED", DUE, NOW)).toBe("cancelled");
  });
});

describe("taskNextStep — the assignee", () => {
  it("new task: Got it", () => {
    const s = taskNextStep(input("ASSIGNED", assignee));
    expect(s).toMatchObject({ action: "acknowledge", label: "Got it", to: "ACKNOWLEDGED", tone: "turn" });
    expect(s.text).toMatch(/^Your turn: say Got it, then start it by 23 Dec, 5:00 pm\.$/i);
  });

  it("seen: Start", () => {
    expect(taskNextStep(input("ACKNOWLEDGED", assignee))).toMatchObject({ action: "start", label: "Start", to: "IN_PROGRESS" });
  });

  it("in progress: send it for checking by the deadline", () => {
    const s = taskNextStep(input("IN_PROGRESS", assignee));
    expect(s).toMatchObject({ action: "submit", label: "Send for checking", to: "SUBMITTED", tone: "turn" });
    expect(s.text).toMatch(/^Your turn: send it for checking by 23 Dec, 5:00 pm\.$/i);
  });

  it("in progress, self-checking category: Mark done", () => {
    expect(taskNextStep(input("IN_PROGRESS", assignee, { autoVerify: true }))).toMatchObject({ action: "submit", label: "Mark done" });
  });

  it("proof needed and missing: Add proof, never a send button the server would refuse", () => {
    const s = taskNextStep(input("IN_PROGRESS", assignee, { evidenceRequired: true, evidenceCount: 0 }));
    expect(s).toMatchObject({ action: "addEvidence", label: "Add proof", to: null });
    expect(taskNextStep(input("IN_PROGRESS", assignee, { evidenceRequired: true, evidenceCount: 1 })).action).toBe("submit");
  });

  it("waiting for information or stuck: Carry on", () => {
    const w = taskNextStep(input("AWAITING_INFO", assignee, { dependsOnText: "Payroll team" }));
    expect(w).toMatchObject({ action: "start", label: "Carry on", tone: "waiting" });
    expect(w.text).toContain("from Payroll team");
    const b = taskNextStep(input("BLOCKED", assignee, { dependsOnText: "the bank" }));
    expect(b).toMatchObject({ label: "Carry on", tone: "stuck" });
    expect(b.text).toMatch(/^Stuck: waiting on the bank\./);
  });

  it("sent back: Start again", () => {
    const s = taskNextStep(input("REOPENED", assignee));
    expect(s).toMatchObject({ action: "start", label: "Start again" });
    expect(s.text).toMatch(/^Sent back with a note\./);
  });

  it("late with the reason owed: Reason for delay comes first, nothing else", () => {
    const now = new Date(DUE.getTime() + 3 * 86_400_000 + 60_000);
    const s = taskNextStep(input("IN_PROGRESS", assignee, { now, explanationPending: true }));
    expect(s).toEqual({ text: "3 days late. Give the reason for delay to continue.", tone: "late", action: "explain", label: "Reason for delay", to: null });
  });

  it("late, reason not owed yet: still the next step, worded as late", () => {
    const now = new Date(DUE.getTime() + 2 * 3_600_000);
    const s = taskNextStep(input("IN_PROGRESS", assignee, { now }));
    expect(s).toMatchObject({ tone: "late", action: "submit" });
    expect(s.text).toBe("2 hours late. Your turn: send it for checking as soon as you can.");
  });

  it("their own ask for more time is mentioned", () => {
    const s = taskNextStep(input("IN_PROGRESS", assignee, { pendingExtension: { requestedDueAt: "2026-12-26T11:30:00Z", requestedBy: "Asha Rao", byViewer: true } }));
    expect(s.text).toMatch(/You asked for more time, to 26 Dec, 5:00 pm; waiting for Management\.$/i);
  });

  it("submitted: waits on whoever checks it (D189)", () => {
    const at = "2026-12-21T10:40:00Z";
    expect(taskNextStep(input("SUBMITTED", assignee, { submittedAt: at })).text).toMatch(/^Waiting for the verifier\. Sent for checking 21 Dec, 4:10 pm\.$/i);
    expect(taskNextStep(input("SUBMITTED", assignee, { submittedAt: at, checkedBy: "MANAGEMENT" })).text).toMatch(/^Waiting for Management to check it since 21 Dec, 4:10 pm\.$/i);
    const nobody = taskNextStep(input("SUBMITTED", assignee, { checkedBy: "NOBODY" }));
    expect(nobody).toMatchObject({ tone: "stuck", action: null });
    expect(taskNextStep(input("SUBMITTED", assignee)).action).toBeNull();
  });

  it("closed", () => {
    const done = taskNextStep(input("COMPLETED", assignee, { completedAt: "2026-12-21T10:40:00Z", verifiedBy: "Meera K", verificationStatus: "VERIFIED" }));
    expect(done.text).toMatch(/^This task is closed\. Checked by Meera K on 21 Dec, 4:10 pm\.$/i);
    expect(done.action).toBeNull();
    expect(taskNextStep(input("COMPLETED", assignee, { verificationStatus: "AUTO_VERIFIED" })).text).toBe("This task is closed. Marked done.");
    expect(taskNextStep(input("CANCELLED", assignee, { cancelledReason: "Duplicate" })).text).toBe("This task was cancelled. Reason: Duplicate");
  });
});

describe("taskNextStep — other people", () => {
  it("the checker gets Check it on a submitted task", () => {
    expect(taskNextStep(input("SUBMITTED", checker))).toMatchObject({ action: "check", label: "Check it", to: "COMPLETED", tone: "turn" });
  });

  it("management while no checker is named gets Check it too", () => {
    const actor = { ...mgmt, isVerifier: true };
    expect(taskNextStep(input("SUBMITTED", actor, { checkedBy: "MANAGEMENT" })).action).toBe("check");
  });

  it("an auditor never gets an action", () => {
    const s = taskNextStep({ ...input("SUBMITTED", checker), next: [], readOnly: true });
    expect(s.action).toBeNull();
    expect(taskNextStep({ ...input("IN_PROGRESS", mgmt), readOnly: true, canDecideExtension: true, pendingExtension: { requestedDueAt: DUE, requestedBy: "Asha Rao", byViewer: false } }).action).toBeNull();
  });

  it("someone watching sees who it waits on", () => {
    const s = taskNextStep(input("IN_PROGRESS", mgmt));
    expect(s).toMatchObject({ tone: "waiting", action: null });
    expect(s.text).toMatch(/^Waiting for Asha Rao to send it for checking by 23 Dec, 5:00 pm\.$/i);
    const late = taskNextStep(input("IN_PROGRESS", mgmt, { now: new Date(DUE.getTime() + 2 * 86_400_000), explanationDue: true }));
    expect(late).toMatchObject({ tone: "late", text: "2 days late. Waiting for Asha Rao to give the reason for delay." });
  });

  it("management decides a pending ask for more time", () => {
    const s = taskNextStep(input("IN_PROGRESS", mgmt, { canDecideExtension: true, pendingExtension: { requestedDueAt: "2026-12-26T11:30:00Z", requestedBy: "Asha Rao", byViewer: false } }));
    expect(s).toMatchObject({ action: "decideExtension", label: "Decide on more time", tone: "turn" });
    expect(s.text).toMatch(/^Asha Rao asked for more time, to 26 Dec, 5:00 pm\. Your turn: decide\.$/i);
  });
});
