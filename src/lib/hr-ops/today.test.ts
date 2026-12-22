import { describe, expect, it } from "vitest";
import {
  bandForDue,
  canTickInPlace,
  checkRows,
  countNeedsYou,
  decisionRow,
  doneLines,
  dueLabel,
  eodRow,
  firstNameOf,
  greetingFor,
  headline,
  hiringRows,
  istClock,
  lateLabel,
  nextTaskAction,
  sortRows,
  taskRow,
  waitingLabel,
  waitingRow,
  type TodayCheckInput,
  type TodayRow,
  type TodayTaskInput,
} from "./today";

// IST wall-clock → instant. 22 Dec 2026 is a Tuesday.
const ist = (s: string) => new Date(`${s}+05:30`);
const NOW = ist("2026-12-22T11:00:00");

const task = (p: Partial<TodayTaskInput> = {}): TodayTaskInput => ({
  id: "t1", title: "File PF return for November", status: "IN_PROGRESS", priority: "MEDIUM", currentDueAt: ist("2026-12-22T17:00:00").toISOString(),
  overdue: false, explanationDue: false, evidenceMissing: false, autoVerify: false, ...p,
});

const check = (p: Partial<TodayCheckInput> = {}): TodayCheckInput => ({
  id: "c1", title: "Update attendance register", frequency: "DAILY", periodKey: "2026-12-22", dueAt: ist("2026-12-22T18:00:00").toISOString(),
  status: "OPEN", verification: "EVIDENCE", evidenceRule: "NONE", completedAt: null, ...p,
});

describe("time words (IST)", () => {
  it("formats the clock in India time, 12-hour", () => {
    expect(istClock(ist("2026-12-22T17:00:00"))).toBe("5:00 pm");
    expect(istClock(ist("2026-12-22T09:05:00"))).toBe("9:05 am");
    expect(istClock(ist("2026-12-22T12:30:00"))).toBe("12:30 pm");
    expect(istClock(ist("2026-12-22T00:15:00"))).toBe("12:15 am");
  });

  it("greets by the time of day in India, not the server's zone", () => {
    expect(greetingFor(ist("2026-12-22T08:00:00"))).toBe("Good morning");
    expect(greetingFor(ist("2026-12-22T11:59:00"))).toBe("Good morning");
    expect(greetingFor(ist("2026-12-22T12:00:00"))).toBe("Good afternoon");
    expect(greetingFor(ist("2026-12-22T16:59:00"))).toBe("Good afternoon");
    expect(greetingFor(ist("2026-12-22T17:00:00"))).toBe("Good evening");
    expect(greetingFor(ist("2026-12-22T02:00:00"))).toBe("Good evening");
    // 03:00 UTC is 08:30 IST: still morning in India.
    expect(greetingFor(new Date("2026-12-22T03:00:00Z"))).toBe("Good morning");
  });

  it("uses the first name, with a fallback", () => {
    expect(firstNameOf("Meghana  Rao")).toBe("Meghana");
    expect(firstNameOf("  ")).toBe("there");
    expect(firstNameOf(null)).toBe("there");
  });

  it("says how late, by India calendar days", () => {
    expect(lateLabel(ist("2026-12-19T17:00:00"), NOW)).toBe("3 days late");
    expect(lateLabel(ist("2026-12-21T23:30:00"), NOW)).toBe("1 day late");
    expect(lateLabel(ist("2026-12-22T10:00:00"), NOW)).toBe("Late since 10:00 am");
  });

  it("says when something is due", () => {
    expect(dueLabel(ist("2026-12-22T17:00:00"), NOW)).toBe("Due 5:00 pm");
    expect(dueLabel(ist("2026-12-23T10:00:00"), NOW)).toBe("Due tomorrow 10:00 am");
    expect(dueLabel(ist("2026-12-25T18:00:00"), NOW)).toBe("Due Fri 6:00 pm");
    expect(dueLabel(ist("2027-01-05T18:00:00"), NOW)).toBe("Due 5 Jan");
  });

  it("says how long something has waited", () => {
    expect(waitingLabel(ist("2026-12-22T09:10:00"), NOW)).toBe("Since 9:10 am");
    expect(waitingLabel(ist("2026-12-21T16:00:00"), NOW)).toBe("Since yesterday");
    expect(waitingLabel(ist("2026-12-19T16:00:00"), NOW)).toBe("Waiting 3 days");
  });

  it("puts a deadline in a band", () => {
    expect(bandForDue(ist("2026-12-22T10:00:00"), NOW)).toBe("overdue");
    expect(bandForDue(ist("2026-12-22T23:59:00"), NOW)).toBe("today");
    expect(bandForDue(ist("2026-12-28T10:00:00"), NOW)).toBe("later");
    expect(bandForDue(ist("2026-12-29T10:00:00"), NOW)).toBeNull();
  });

  it("writes the header count, with a friendly zero", () => {
    expect(headline(0)).toBe("All clear for today.");
    expect(headline(1)).toBe("1 thing needs you today.");
    expect(headline(4)).toBe("4 things need you today.");
  });
});

describe("my tasks", () => {
  it("offers the one next step for each status", () => {
    expect(nextTaskAction(task({ status: "ASSIGNED" }))).toMatchObject({ kind: "task", to: "ACKNOWLEDGED", expectedStatus: "ASSIGNED", label: "Got it" });
    expect(nextTaskAction(task({ status: "ACKNOWLEDGED" }))).toMatchObject({ kind: "task", to: "IN_PROGRESS", label: "Start" });
    expect(nextTaskAction(task({ status: "BLOCKED" }))).toMatchObject({ to: "IN_PROGRESS", label: "Resume" });
    expect(nextTaskAction(task({ status: "AWAITING_INFO" }))).toMatchObject({ to: "IN_PROGRESS", label: "Resume" });
    expect(nextTaskAction(task({ status: "REOPENED" }))).toMatchObject({ to: "IN_PROGRESS", label: "Start again" });
    expect(nextTaskAction(task({ status: "IN_PROGRESS" }))).toMatchObject({ to: "SUBMITTED", label: "Send for checking" });
    expect(nextTaskAction(task({ status: "IN_PROGRESS", autoVerify: true }))).toMatchObject({ to: "SUBMITTED", label: "Mark done" });
  });

  it("sends a form step to its page: reason for delay first, proof before sending", () => {
    expect(nextTaskAction(task({ status: "ASSIGNED", overdue: true, explanationDue: true }))).toEqual({ kind: "link", href: "/hr-ops/tasks/t1", label: "Reason for delay" });
    expect(nextTaskAction(task({ evidenceMissing: true }))).toEqual({ kind: "link", href: "/hr-ops/tasks/t1", label: "Add proof" });
  });

  it("leaves out tasks waiting on someone else", () => {
    expect(nextTaskAction(task({ status: "SUBMITTED" }))).toBeNull();
    expect(taskRow(task({ status: "SUBMITTED" }), NOW)).toBeNull();
    expect(taskRow(task({ status: "COMPLETED" }), NOW)).toBeNull();
  });

  it("builds the row: late wording, band, at most two tags", () => {
    const late = taskRow(task({ overdue: true, currentDueAt: ist("2026-12-19T17:00:00").toISOString(), status: "REOPENED", priority: "CRITICAL", evidenceMissing: true }), NOW)!;
    expect(late).toMatchObject({ band: "overdue", when: "3 days late", urgent: true, sentence: "File PF return for November" });
    expect(late.tags).toHaveLength(2);
    expect(late.tags.map((t) => t.label)).toEqual(["Sent back", "Critical"]);
    const today = taskRow(task(), NOW)!;
    expect(today).toMatchObject({ band: "today", when: "Due 5:00 pm", urgent: true, tags: [] });
    expect(taskRow(task({ currentDueAt: ist("2026-12-26T12:00:00").toISOString() }), NOW)).toMatchObject({ band: "later", urgent: false });
    expect(taskRow(task({ currentDueAt: ist("2027-01-15T12:00:00").toISOString() }), NOW)).toBeNull();
  });
});

describe("sorting", () => {
  const row = (id: string, band: TodayRow["band"], sortAt: number): TodayRow => ({ id, band, sortAt, when: "", urgent: false, sentence: id, tags: [], action: null });
  it("orders overdue → due today → routines → hiring → later, then by time", () => {
    const sorted = sortRows([row("later", "later", 1), row("hiring", "hiring", 1), row("today-late", "today", 9), row("routine", "routine", 0), row("today-early", "today", 2), row("overdue", "overdue", 5)]);
    expect(sorted.map((r) => r.id)).toEqual(["overdue", "today-early", "today-late", "routine", "hiring", "later"]);
  });
  it("counts everything but later this week", () => {
    expect(countNeedsYou([row("a", "overdue", 0), row("b", "routine", 0), row("c", "later", 0)])).toBe(2);
  });
});

describe("daily checks", () => {
  it("ticks in place only when no note or file is needed and the CRM doesn't tick it", () => {
    expect(canTickInPlace(check())).toBe(true);
    expect(canTickInPlace(check({ status: "MISSED" }))).toBe(true);
    expect(canTickInPlace(check({ evidenceRule: "NOTE" }))).toBe(false);
    expect(canTickInPlace(check({ evidenceRule: "FILE" }))).toBe(false);
    expect(canTickInPlace(check({ verification: "AUTO" }))).toBe(false);
    expect(canTickInPlace(check({ status: "DONE" }))).toBe(false);
  });

  it("folds today's daily checks into one row with the ones left underneath", () => {
    const items = [
      check({ id: "a", status: "DONE", completedAt: ist("2026-12-22T10:00:00").toISOString() }),
      check({ id: "b", title: "Note joiners", evidenceRule: "NOTE" }),
      check({ id: "c", title: "Early one", dueAt: ist("2026-12-22T10:30:00").toISOString() }),
    ];
    const r = checkRows(items, [], NOW);
    expect(r.rows).toHaveLength(1);
    const daily = r.rows[0];
    expect(daily).toMatchObject({ band: "routine", when: "Daily checks", sentence: "1 of 3 ticked", urgent: true, action: { kind: "link", label: "Open checks" } });
    expect(daily.tags).toEqual([{ label: "1 late", hue: "red" }]);
    expect(daily.children!.map((c) => [c.sentence, c.action])).toEqual([
      ["Early one", { kind: "check", itemId: "c", label: "Tick" }],
      ["Note joiners", { kind: "link", href: "/hr-ops/checklists", label: "Add a note" }],
    ]);
    expect(r.doneToday).toBe(1);
    expect(r.dailyAllDone).toBeNull();
  });

  it("reports all daily checks ticked as done, not as a row", () => {
    const r = checkRows([check({ status: "DONE", completedAt: NOW.toISOString() }), check({ id: "b", status: "AUTO_DONE", completedAt: NOW.toISOString() })], [], NOW);
    expect(r.rows).toEqual([]);
    expect(r.dailyAllDone).toEqual({ total: 2 });
    expect(doneLines({ tasks: [], checksTicked: r.doneToday, dailyAllDone: r.dailyAllDone, eod: null })).toEqual(["All 2 daily checks ticked"]);
  });

  it("lists weekly and monthly checks by deadline, missed checks and days needing a reason", () => {
    const items = [
      check({ id: "w", frequency: "WEEKLY", periodKey: "2026-W52", title: "PF register", dueAt: ist("2026-12-21T18:00:00").toISOString() }),
      check({ id: "m", frequency: "MONTHLY", periodKey: "2026-12", title: "Payroll inputs", dueAt: ist("2026-12-24T18:00:00").toISOString() }),
      check({ id: "x1", status: "MISSED", periodKey: "2026-12-18", dueAt: ist("2026-12-18T18:00:00").toISOString() }),
      check({ id: "x2", status: "MISSED", periodKey: "2026-12-19", dueAt: ist("2026-12-19T18:00:00").toISOString() }),
    ];
    const rows = sortRows(checkRows(items, [{ dayKey: "2026-12-19" }, { dayKey: "2026-12-18" }], NOW).rows);
    expect(rows.map((r) => [r.band, r.when, r.sentence])).toEqual([
      ["overdue", "4 days late", "Reason for 2 missed days of daily checks"],
      ["overdue", "4 days late", "2 missed checks still to close"],
      ["overdue", "1 day late", "Weekly check: PF register"],
      ["later", "Due Thu 6:00 pm", "Monthly check: Payroll inputs"],
    ]);
    expect(rows.find((r) => r.id === "check:w")!.action).toEqual({ kind: "check", itemId: "w", label: "Tick" });
  });

  it("offers to tick a single missed check in place", () => {
    const r = checkRows([check({ id: "x", status: "MISSED", periodKey: "2026-12-20", dueAt: ist("2026-12-20T18:00:00").toISOString() })], [], NOW);
    expect(r.rows[0]).toMatchObject({ band: "overdue", sentence: "Daily check: Update attendance register (missed, still to close)", action: { kind: "check", itemId: "x" } });
  });
});

describe("daily report", () => {
  it("is a routine row until its time, then late", () => {
    const due = ist("2026-12-22T19:00:00").toISOString();
    expect(eodRow({ due: true, submitted: false, dueAt: due }, NOW).row).toMatchObject({ band: "routine", when: "7:00 pm", sentence: "Daily report", action: { kind: "link", href: "/hr-ops/eod", label: "Write report" } });
    expect(eodRow({ due: true, submitted: false, dueAt: due }, ist("2026-12-22T19:30:00")).row).toMatchObject({ band: "overdue", when: "Late since 7:00 pm", urgent: true });
  });
  it("goes to Done once sent, and is absent when not due", () => {
    expect(eodRow({ due: true, submitted: true, dueAt: NOW.toISOString() }, NOW)).toEqual({ row: null, done: "Daily report sent" });
    expect(eodRow({ due: false, submitted: false, dueAt: NOW.toISOString() }, NOW)).toEqual({ row: null, done: null });
    expect(eodRow(null, NOW)).toEqual({ row: null, done: null });
  });
});

describe("hiring steps", () => {
  const part = {
    candidates: [{ id: "k1", name: "Asha Kumar", declaredEvaluation: false }, { id: "k2", name: "Ravi S", declaredEvaluation: true }],
    interviews: [
      { id: "i1", candidateId: "k1", round: "Round 1", scheduledAt: ist("2026-12-21T15:00:00").toISOString(), feedbackDueAt: ist("2026-12-22T15:00:00").toISOString() },
      { id: "i2", candidateId: "k2", round: "Final", scheduledAt: ist("2026-12-19T15:00:00").toISOString(), feedbackDueAt: ist("2026-12-20T15:00:00").toISOString() },
    ],
    evaluations: [{ id: "e1", candidateId: "k1" }, { id: "e2", candidateId: "k2" }],
  };
  it("lists feedback owed and undeclared evaluations; late feedback moves up", () => {
    const rows = sortRows(hiringRows(part, NOW));
    expect(rows.map((r) => [r.band, r.when, r.sentence, r.action && r.action.kind === "link" ? r.action.label : null])).toEqual([
      ["overdue", "2 days late", "Interview feedback for Ravi S (Final)", "Give feedback"],
      ["hiring", "Hiring", "Interview feedback for Asha Kumar (Round 1)", "Give feedback"],
      ["hiring", "Hiring", "Evaluate Asha Kumar: first say whether you know them", "Declare"],
    ]);
    expect(rows[1].tags).toEqual([{ label: "Due 3:00 pm", hue: "amber" }]);
  });
});

describe("waiting on others, done, decisions", () => {
  it("says who has it and since when", () => {
    const base = { id: "t9", title: "Collect joining documents", currentDueAt: ist("2026-12-23T18:00:00").toISOString(), submittedAt: null, overdue: false, assigneeFirstName: "Priya" };
    expect(waitingRow({ ...base, status: "IN_PROGRESS", gaveIt: true }, NOW)).toMatchObject({ sentence: "Collect joining documents: with Priya", when: "Due tomorrow 6:00 pm", action: { kind: "link", href: "/hr-ops/tasks/t9", label: "Open" } });
    expect(waitingRow({ ...base, status: "BLOCKED", gaveIt: true, overdue: true, currentDueAt: ist("2026-12-21T18:00:00").toISOString() }, NOW)).toMatchObject({
      sentence: "Collect joining documents: with Priya, stuck waiting on someone", when: "1 day late", tags: [{ label: "Late", hue: "red" }],
    });
    expect(waitingRow({ ...base, status: "SUBMITTED", gaveIt: false, submittedAt: ist("2026-12-21T16:10:00").toISOString() }, NOW)).toMatchObject({ sentence: "Collect joining documents: you sent it for checking", when: "Since yesterday" });
  });

  it("writes the done lines in a fixed order", () => {
    expect(doneLines({ tasks: [{ title: "PF return", status: "COMPLETED" }, { title: "Offer letter", status: "SUBMITTED" }], checksTicked: 1, dailyAllDone: null, eod: "Daily report sent" })).toEqual([
      "PF return: done", "Offer letter: sent for checking", "1 check ticked", "Daily report sent",
    ]);
  });

  it("maps a decision with its waiting time", () => {
    expect(decisionRow({ id: "d1", kind: "VERIFY_TASK", title: "Check: PF return", who: "Priya", waitingSince: ist("2026-12-19T10:00:00").toISOString(), dueAt: null, href: "/hr-ops/tasks/x", overdue: true }, NOW)).toEqual({
      id: "d1", kind: "VERIFY_TASK", title: "Check: PF return", who: "Priya", when: "Waiting 3 days", overdue: true, href: "/hr-ops/tasks/x",
    });
  });
});
