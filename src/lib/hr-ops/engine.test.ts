import { describe, expect, it } from "vitest";
import { HR_DEFAULT_CALENDAR as HR, type WorkCalendar } from "./calendar";
import {
  DEFAULT_RULES,
  escalationRecipients,
  evaluateApproval,
  evaluateTask,
  explanationPending,
  overdueWorkingMinutes,
  ruleMinutes,
  type EngineTask,
  type Intent,
} from "./engine";
import { backoffMinutes, decideDelivery, deliveryKey } from "./outbox";

// IST wall clock → instant. 21 Dec 2026 is a Monday; HR works 10–19, Sunday off.
const ist = (s: string) => new Date(`${s}+05:30`);
const rules = DEFAULT_RULES;
const task = (over: Partial<EngineTask> = {}): EngineTask => ({
  code: "HR-000001", status: "IN_PROGRESS", priority: "MEDIUM",
  assignedAt: ist("2026-12-21T10:00:00"), currentDueAt: ist("2026-12-22T18:00:00"), ...over,
});
const run = (t: EngineTask, now: string, extra: { calendar?: WorkCalendar; explanationGiven?: boolean; exclusions?: { startedAt: Date; endedAt: Date | null }[] } = {}) =>
  evaluateTask(t, rules, { now: ist(now), calendar: extra.calendar ?? HR, explanationGiven: extra.explanationGiven ?? false, exclusions: extra.exclusions });
const kinds = (xs: Intent[]) => xs.map((x) => (x.kind === "ESCALATION" ? `ESCALATION:${x.levels.join("+")}` : `${x.kind}:${x.ruleKey}`));

describe("AC 2: an unacknowledged task triggers a reminder", () => {
  it("after 2 working hours, not before", () => {
    const t = task({ status: "ASSIGNED" });
    expect(kinds(run(t, "2026-12-21T11:59:00"))).not.toContain("REMINDER:unacknowledged");
    expect(kinds(run(t, "2026-12-21T12:00:00"))).toContain("REMINDER:unacknowledged");
  });
  it("counts working time only (assigned Saturday 18:00 → due Monday 11:00)", () => {
    const t = task({ status: "ASSIGNED", assignedAt: ist("2026-12-19T18:00:00"), currentDueAt: ist("2026-12-24T18:00:00") });
    expect(kinds(run(t, "2026-12-20T15:00:00"))).not.toContain("REMINDER:unacknowledged");
    expect(kinds(run(t, "2026-12-21T11:00:00"))).toContain("REMINDER:unacknowledged");
  });
  it("stops once acknowledged", () => {
    expect(kinds(run(task({ status: "ACKNOWLEDGED" }), "2026-12-21T15:00:00"))).not.toContain("REMINDER:unacknowledged");
  });
});

describe("pre-deadline reminders (spec 4.1)", () => {
  it("24 h and 2 h before the deadline", () => {
    const t = task(); // due Tue 18:00
    expect(kinds(run(t, "2026-12-21T18:00:00"))).toContain("REMINDER:due-24h");
    expect(kinds(run(t, "2026-12-22T16:00:00"))).toContain("REMINDER:due-2h");
  });
  it("a reminder falling outside working hours goes out in the last working window before it", () => {
    // Due Tuesday 10:30 → 24 h before is Monday 10:30 (in hours) → sent then.
    const t1 = task({ assignedAt: ist("2026-12-18T10:00:00"), currentDueAt: ist("2026-12-22T10:30:00") });
    expect(kinds(run(t1, "2026-12-21T10:30:00"))).toContain("REMINDER:due-24h");
    // Due Wednesday 15:00 after a Tuesday holiday → 24 h before falls on the holiday → sent Monday before 19:00.
    const t2 = task({ assignedAt: ist("2026-12-18T10:00:00"), currentDueAt: ist("2026-12-23T15:00:00") });
    const cal = { ...HR, holidays: ["2026-12-22"] };
    expect(kinds(run(t2, "2026-12-21T18:59:00", { calendar: cal }))).toContain("REMINDER:due-24h");
    expect(kinds(run(t2, "2026-12-21T18:00:00", { calendar: cal }))).not.toContain("REMINDER:due-24h");
  });
  it("two reminders landing in the same window become one (the nearer)", () => {
    // Due Monday 10:00: 24 h before → Sunday → Saturday 18:59; 2 h before → Monday 08:00 → Saturday 18:59 too.
    const t = task({ assignedAt: ist("2026-12-18T10:00:00"), currentDueAt: ist("2026-12-21T10:00:00") });
    const reminders = run(t, "2026-12-19T18:59:00").filter((x) => x.kind === "REMINDER");
    expect(reminders.map((x) => x.ruleKey)).toEqual(["due-2h"]);
  });
  it("is skipped when the task was created after the reminder point", () => {
    const t = task({ assignedAt: ist("2026-12-22T09:00:00"), currentDueAt: ist("2026-12-22T18:00:00") });
    expect(kinds(run(t, "2026-12-22T12:00:00"))).not.toContain("REMINDER:due-24h");
  });
});

describe("AC 3: an overdue task requires an explanation", () => {
  const t = task({ currentDueAt: ist("2026-12-21T12:00:00") });
  it("overdue notice at the deadline; explanation demanded after 2 working hours overdue", () => {
    expect(kinds(run(t, "2026-12-21T12:01:00"))).toContain("OVERDUE:due");
    expect(kinds(run(t, "2026-12-21T13:59:00"))).not.toContain("EXPLANATION:explain");
    expect(kinds(run(t, "2026-12-21T14:00:00"))).toContain("EXPLANATION:explain");
    expect(explanationPending(t, rules, { now: ist("2026-12-21T14:00:00"), calendar: HR, explanationGiven: false })).toBe(true);
  });
  it("once explained (for this deadline) it is no longer demanded", () => {
    expect(kinds(run(t, "2026-12-21T15:00:00", { explanationGiven: true }))).not.toContain("EXPLANATION:explain");
    expect(explanationPending(t, rules, { now: ist("2026-12-21T15:00:00"), calendar: HR, explanationGiven: true })).toBe(false);
  });
  it("confirmed external-dependency time does not count", () => {
    const ex = [{ startedAt: ist("2026-12-21T12:00:00"), endedAt: ist("2026-12-21T13:30:00") }];
    expect(overdueWorkingMinutes(t, { now: ist("2026-12-21T14:00:00"), calendar: HR, explanationGiven: false, exclusions: ex })).toBe(30);
    expect(kinds(run(t, "2026-12-21T14:00:00", { exclusions: ex }))).not.toContain("EXPLANATION:explain");
  });
});

describe("escalation (spec 4.1, AC 4)", () => {
  const t = task({ currentDueAt: ist("2026-12-21T19:00:00") }); // due at Monday's close
  it("1, 2 and 3 working days overdue reach manager, management, CEO", () => {
    expect(kinds(run(t, "2026-12-22T18:59:00"))).not.toContain("ESCALATION:MANAGER");
    expect(kinds(run(t, "2026-12-22T19:00:00"))).toContain("ESCALATION:MANAGER");
    expect(kinds(run(t, "2026-12-23T19:00:00"))).toContain("ESCALATION:MANAGER+MANAGEMENT");
    const ceo = run(t, "2026-12-24T19:00:00").find((x) => x.kind === "ESCALATION");
    expect(ceo).toMatchObject({ levels: ["MANAGER", "MANAGEMENT", "CEO"], priority: "CRITICAL" });
  });
  it("rule thresholds carry their unit; a working day is the person's working day", () => {
    expect(ruleMinutes({ amount: 1, unit: "WORKING_DAYS" }, HR)).toBe(540);
    expect(ruleMinutes({ amount: 1, unit: "WORKING_DAYS" }, { workStart: "10:30", workEnd: "19:30", weeklyOffs: [2] })).toBe(540);
    expect(ruleMinutes({ amount: 2, unit: "HOURS" }, HR)).toBe(120);
    expect(ruleMinutes({ amount: 90, unit: "MINUTES" }, HR)).toBe(90);
  });
  it("one person holding several levels gets one message, at the highest level", () => {
    const people = { MANAGER: ["u-md"], MANAGEMENT: ["u-md", "u-coo"], CEO: ["u-md"] };
    expect(escalationRecipients(["MANAGER", "MANAGEMENT", "CEO"], people)).toEqual([
      { userId: "u-md", level: "CEO" },
      { userId: "u-coo", level: "MANAGEMENT" },
    ]);
  });
  it("is messaged again only when their highest level goes up — never twice for the same level", () => {
    const people = { MANAGER: ["u-md"], MANAGEMENT: ["u-coo"], CEO: ["u-md"] };
    expect(escalationRecipients(["MANAGER", "MANAGEMENT"], people, { alreadyAt: new Map([["u-md", "MANAGER"]]) })).toEqual([{ userId: "u-coo", level: "MANAGEMENT" }]);
    expect(escalationRecipients(["MANAGER", "MANAGEMENT", "CEO"], people, { alreadyAt: new Map([["u-md", "MANAGER"], ["u-coo", "MANAGEMENT"]]) })).toEqual([{ userId: "u-md", level: "CEO" }]);
  });
  it("never escalates to the assignee themselves", () => {
    expect(escalationRecipients(["MANAGER"], { MANAGER: ["u-hr"] }, { exclude: ["u-hr"] })).toEqual([]);
  });
});

describe("AC 15: completed, cancelled and submitted tasks send nothing to the assignee", () => {
  for (const status of ["COMPLETED", "CANCELLED", "SUBMITTED"] as const) {
    it(status, () => expect(run(task({ status, currentDueAt: ist("2026-12-21T12:00:00") }), "2026-12-24T18:00:00")).toEqual([]));
  }
});

describe("approved leave", () => {
  const cal = { ...HR, leaveDays: ["2026-12-22", "2026-12-23"] };
  it("pauses reminders to the assignee", () => {
    expect(run(task({ priority: "MEDIUM" }), "2026-12-22T16:00:00", { calendar: cal })).toEqual([]);
  });
  it("sends open High/Critical work to the manager for reassignment, once per leave stretch", () => {
    const a = run(task({ priority: "HIGH" }), "2026-12-22T11:00:00", { calendar: cal });
    const b = run(task({ priority: "HIGH" }), "2026-12-23T11:00:00", { calendar: cal });
    expect(a).toEqual([expect.objectContaining({ kind: "LEAVE_REASSIGN", occurrence: "2026-12-22" })]);
    expect(b[0].occurrence).toBe("2026-12-22");
  });
});

describe("daily follow-up", () => {
  it("one per working day while overdue", () => {
    const t = task({ currentDueAt: ist("2026-12-21T12:00:00") });
    const d1 = run(t, "2026-12-22T11:00:00").find((x) => x.kind === "DAILY");
    const d2 = run(t, "2026-12-23T11:00:00").find((x) => x.kind === "DAILY");
    expect(d1?.occurrence).not.toBe(d2?.occurrence);
    expect(run(t, "2026-12-27T11:00:00").find((x) => x.kind === "DAILY")).toBeUndefined(); // Sunday
  });
});

describe("approvals have their own clock", () => {
  it("remind at the due time; escalate after 1 working day", () => {
    const item = { dueAt: ist("2026-12-21T12:00:00") };
    expect(evaluateApproval(item, rules, { now: ist("2026-12-21T11:00:00"), calendar: HR })).toEqual({ remind: false, escalate: false });
    expect(evaluateApproval(item, rules, { now: ist("2026-12-21T12:00:00"), calendar: HR })).toEqual({ remind: true, escalate: false });
    expect(evaluateApproval(item, rules, { now: ist("2026-12-22T12:00:00"), calendar: HR })).toEqual({ remind: true, escalate: true });
  });
});

describe("delivery policy (spec 2.4)", () => {
  const base = { channel: "EMAIL" as const, priority: "NORMAL" as const, calendar: HR, sentToday: 0, dailyCap: 20, live: true, channelDisabled: false, isEscalation: false };
  it("holds non-urgent messages outside working hours; critical goes now", () => {
    expect(decideDelivery({ ...base, now: ist("2026-12-21T22:00:00") })).toMatchObject({ action: "HOLD", until: ist("2026-12-22T10:00:00") });
    expect(decideDelivery({ ...base, now: ist("2026-12-21T22:00:00"), priority: "CRITICAL" })).toEqual({ action: "SEND" });
  });
  it("caps messages per person per day, critical exempt", () => {
    expect(decideDelivery({ ...base, now: ist("2026-12-21T15:00:00"), sentToday: 20 }).action).toBe("HOLD");
    expect(decideDelivery({ ...base, now: ist("2026-12-21T15:00:00"), sentToday: 20, priority: "CRITICAL" }).action).toBe("SEND");
  });
  it("the in-app entry is always delivered at once — it is the record, and makes no noise", () => {
    expect(decideDelivery({ ...base, channel: "IN_APP", now: ist("2026-12-21T22:00:00"), sentToday: 99, live: false }).action).toBe("SEND");
  });
  it("email and WhatsApp log instead of sending outside production", () => {
    expect(decideDelivery({ ...base, channel: "EMAIL", live: false, now: ist("2026-12-21T15:00:00") }).action).toBe("SANDBOX");
    expect(decideDelivery({ ...base, channel: "EMAIL", live: true, now: ist("2026-12-21T15:00:00") }).action).toBe("SEND");
  });
  it("a switched-off channel is skipped, except for escalations", () => {
    expect(decideDelivery({ ...base, now: ist("2026-12-21T15:00:00"), channelDisabled: true }).action).toBe("SKIP");
    expect(decideDelivery({ ...base, now: ist("2026-12-21T15:00:00"), channelDisabled: true, isEscalation: true }).action).toBe("SEND");
  });
  it("backs off and keys every message uniquely", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffMinutes)).toEqual([1, 5, 15, 60, 240, 240]);
    expect(deliveryKey({ entityType: "HrTask", entityId: "t1", ruleKey: "due", occurrence: "2026", userId: "u1", channel: "IN_APP" })).toBe("HrTask|t1|due|2026|u1|IN_APP");
  });
});
