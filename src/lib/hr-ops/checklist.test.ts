import { describe, expect, it } from "vitest";
import { HR_DEFAULT_CALENDAR as HR, type WorkCalendar } from "./calendar";
import { AUTO_RULES, SEED_TEMPLATES, autoMayComplete, checkItemDefinition, completionStatus, dueAtIn, isoWeekKey, periodOf, shouldGenerate, type AutoFacts } from "./checklist";
import { EOD_DEFAULTS, checkEodSettings, evaluateEod, needsExplanation, summaryWindowOpen, type EodSnapshot } from "./eod";

const ist = (s: string) => new Date(`${s}+05:30`);
const withLeave = (days: string[]): WorkCalendar => ({ ...HR, leaveDays: days });

describe("periods", () => {
  it("ISO weeks, including the year boundary", () => {
    expect(isoWeekKey("2026-12-21")).toBe("2026-W52");
    expect(isoWeekKey("2026-12-27")).toBe("2026-W52"); // Sunday ends the week
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-04")).toBe("2027-W01");
  });
  it("daily, weekly and monthly periods and where they end", () => {
    expect(periodOf("DAILY", "2026-12-21")).toMatchObject({ key: "2026-12-21", endsAt: ist("2026-12-22T00:00:00") });
    expect(periodOf("WEEKLY", "2026-12-24")).toMatchObject({ key: "2026-W52", firstDay: "2026-12-21", lastDay: "2026-12-27", endsAt: ist("2026-12-28T00:00:00") });
    expect(periodOf("MONTHLY", "2027-02-10")).toMatchObject({ key: "2027-02", firstDay: "2027-02-01", lastDay: "2027-02-28" });
  });
});

describe("deadlines on the owner's calendar", () => {
  it("daily: the end of the working day, or the item's own time", () => {
    expect(dueAtIn({ frequency: "DAILY", dueDay: null, dueTime: null }, periodOf("DAILY", "2026-12-21"), HR)).toEqual(ist("2026-12-21T19:00:00"));
    expect(dueAtIn({ frequency: "DAILY", dueDay: null, dueTime: "12:00" }, periodOf("DAILY", "2026-12-21"), HR)).toEqual(ist("2026-12-21T12:00:00"));
  });
  it("weekly without a day: the last working day (Saturday when Sunday is off)", () => {
    expect(dueAtIn({ frequency: "WEEKLY", dueDay: null, dueTime: null }, periodOf("WEEKLY", "2026-12-21"), HR)).toEqual(ist("2026-12-26T19:00:00"));
  });
  it("weekly Monday 10:00; a Monday holiday moves it to Tuesday (nothing earlier in the week)", () => {
    const rule = { frequency: "WEEKLY" as const, dueDay: 1, dueTime: "10:00" };
    expect(dueAtIn(rule, periodOf("WEEKLY", "2026-12-23"), HR)).toEqual(ist("2026-12-21T10:00:00"));
    expect(dueAtIn(rule, periodOf("WEEKLY", "2026-12-23"), { ...HR, holidays: ["2026-12-21"] })).toEqual(ist("2026-12-22T10:00:00"));
  });
  it("monthly by the 5th; a Sunday 5th moves to Saturday the 4th", () => {
    const rule = { frequency: "MONTHLY" as const, dueDay: 5, dueTime: null };
    expect(dueAtIn(rule, periodOf("MONTHLY", "2026-12-01"), HR)).toEqual(ist("2026-12-05T19:00:00"));
    expect(dueAtIn(rule, periodOf("MONTHLY", "2026-07-01"), HR)).toEqual(ist("2026-07-04T19:00:00"));
  });
  it("monthly without a day: the last working day", () => {
    expect(dueAtIn({ frequency: "MONTHLY", dueDay: null, dueTime: null }, periodOf("MONTHLY", "2026-12-10"), HR)).toEqual(ist("2026-12-31T19:00:00"));
  });
  it("nothing is due when the owner has no working day in the period", () => {
    const week = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"];
    expect(dueAtIn({ frequency: "WEEKLY", dueDay: null, dueTime: null }, periodOf("WEEKLY", "2026-12-21"), withLeave(week))).toBeNull();
  });
});

describe("when an item is generated", () => {
  const daily = { frequency: "DAILY" as const, dueDay: null, dueTime: null };
  it("daily items only on working days — not on the weekly off, a holiday or approved leave", () => {
    expect(shouldGenerate(daily, "2026-12-21", HR, ist("2026-12-21T00:05:00"))).not.toBeNull();
    expect(shouldGenerate(daily, "2026-12-27", HR, ist("2026-12-27T00:05:00"))).toBeNull(); // Sunday
    expect(shouldGenerate(daily, "2026-12-21", { ...HR, holidays: ["2026-12-21"] }, ist("2026-12-21T00:05:00"))).toBeNull();
    expect(shouldGenerate(daily, "2026-12-21", withLeave(["2026-12-21"]), ist("2026-12-21T00:05:00"))).toBeNull();
  });
  it("never already late: a period first seen after its deadline is skipped", () => {
    expect(shouldGenerate(daily, "2026-12-21", HR, ist("2026-12-21T19:30:00"))).toBeNull();
  });
  it("weekly items are generated from the start of the week, even on a Sunday-off calendar", () => {
    const g = shouldGenerate({ frequency: "WEEKLY", dueDay: 1, dueTime: "10:00" }, "2026-12-21", HR, ist("2026-12-21T00:05:00"));
    expect(g?.period.key).toBe("2026-W52");
    expect(g?.dueAt).toEqual(ist("2026-12-21T10:00:00"));
  });
});

describe("on time or late", () => {
  it("done after the deadline is late, never on time", () => {
    const due = ist("2026-12-21T19:00:00");
    expect(completionStatus(due, ist("2026-12-21T18:59:00"), false)).toBe("DONE");
    expect(completionStatus(due, ist("2026-12-21T18:59:00"), true)).toBe("AUTO_DONE");
    expect(completionStatus(due, ist("2026-12-21T19:00:01"), true)).toBe("LATE_DONE");
  });
});

describe("auto-complete rules", () => {
  const facts: AutoFacts = { leavePendingBeyondLimit: 0, regularizationsPendingBeyondLimit: 2, eodSubmitted: false, explanationsPending: 1, pendingLimitHours: 24 };
  it("complete only when the data proves it, and say what they saw", () => {
    expect(AUTO_RULES["leave-applications"].check(facts)).toEqual({ done: true, detail: "No leave application waiting more than 24 h" });
    expect(AUTO_RULES["attendance-regularizations"].check(facts)).toEqual({ done: false, detail: "2 attendance corrections waiting more than 24 h" });
    expect(AUTO_RULES["eod-submitted"].check(facts).done).toBe(false);
    expect(AUTO_RULES["delay-explanations"].check(facts).detail).toBe("1 overdue task waiting for an explanation");
  });
  it("a 'nothing waiting' rule is judged only in the last hour before the deadline; only the report rule closes a missed item", () => {
    const due = ist("2026-12-21T19:00:00");
    const leave = AUTO_RULES["leave-applications"];
    const eod = AUTO_RULES["eod-submitted"];
    expect(autoMayComplete(leave, { status: "OPEN", dueAt: due }, ist("2026-12-21T00:05:00"))).toBe(false);
    expect(autoMayComplete(leave, { status: "OPEN", dueAt: due }, ist("2026-12-21T18:00:00"))).toBe(true);
    expect(autoMayComplete(leave, { status: "OPEN", dueAt: due }, ist("2026-12-21T21:00:00"))).toBe(true); // late
    expect(autoMayComplete(eod, { status: "OPEN", dueAt: due }, ist("2026-12-21T12:00:00"))).toBe(true);
    expect(autoMayComplete(leave, { status: "MISSED", dueAt: due }, ist("2026-12-23T12:00:00"))).toBe(false);
    expect(autoMayComplete(eod, { status: "MISSED", dueAt: due }, ist("2026-12-23T12:00:00"))).toBe(true);
  });
});

describe("spec 5.2 seeds", () => {
  const items = SEED_TEMPLATES.flatMap((t) => t.items);
  it("are the spec's lists, each with owner-facing criteria and a verification method", () => {
    const by = (k: string) => SEED_TEMPLATES.find((t) => t.key === k)!;
    expect(by("hr-daily").items).toHaveLength(15);
    expect(by("hr-weekly").items).toHaveLength(13);
    expect(by("hr-monthly").items).toHaveLength(14);
    expect(by("hr-scorecard")).toMatchObject({ active: true });
    expect(by("hr-scorecard").items).toHaveLength(8);
    expect(by("hr-suggested")).toMatchObject({ active: false });
    expect(by("hr-suggested").items).toHaveLength(2);
    for (const i of items) expect(checkItemDefinition({ ...i, autoRuleKey: i.autoRuleKey ?? null, dueDay: i.dueDay ?? null, dueTime: i.dueTime ?? null }), i.key).toBeNull();
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });
  it("the editor refuses an item without a real verification", () => {
    expect(checkItemDefinition({ title: "Check", frequency: "DAILY", completionCriteria: "Something done", verification: "EVIDENCE", autoRuleKey: null, evidenceRule: "NONE", dueDay: null, dueTime: null })).toMatch(/note or a file/);
    expect(checkItemDefinition({ title: "Check", frequency: "DAILY", completionCriteria: "Something done", verification: "AUTO", autoRuleKey: "made-up", evidenceRule: "NONE", dueDay: null, dueTime: null })).toMatch(/data rule/);
  });
});

describe("end-of-day report (spec 7)", () => {
  const run = (now: string, extra: { submitted?: boolean; cal?: WorkCalendar; day?: string } = {}) =>
    evaluateEod({ dayKey: extra.day ?? "2026-12-21", cal: extra.cal ?? HR, now: ist(now), submitted: extra.submitted ?? false, settings: EOD_DEFAULTS }).map((i) => i.ruleKey);
  it("reminder at 18:30, missing at 19:00, the manager told after one working hour (next morning)", () => {
    expect(run("2026-12-21T18:00:00")).toEqual([]);
    expect(run("2026-12-21T18:45:00")).toEqual(["eod-remind"]);
    expect(run("2026-12-21T19:05:00")).toEqual(["eod-missing"]);
    expect(run("2026-12-22T10:59:00")).toEqual(["eod-missing"]);
    expect(run("2026-12-22T11:00:00")).toEqual(["eod-missing", "eod-escalate"]);
  });
  it("nothing once submitted, and nothing due on a weekly off, holiday or leave", () => {
    expect(run("2026-12-21T19:05:00", { submitted: true })).toEqual([]);
    expect(run("2026-12-27T19:05:00", { day: "2026-12-27" })).toEqual([]);
    expect(run("2026-12-21T19:05:00", { cal: { ...HR, holidays: ["2026-12-21"] } })).toEqual([]);
    expect(run("2026-12-21T19:05:00", { cal: withLeave(["2026-12-21"]) })).toEqual([]);
  });
  it("management's summary window and settings checks", () => {
    expect(summaryWindowOpen("2026-12-21", ist("2026-12-21T19:29:00"), EOD_DEFAULTS)).toBe(false);
    expect(summaryWindowOpen("2026-12-21", ist("2026-12-21T19:30:00"), EOD_DEFAULTS)).toBe(true);
    expect(summaryWindowOpen("2026-12-21", ist("2026-12-23T00:00:00"), EOD_DEFAULTS)).toBe(false);
    expect(checkEodSettings({ ...EOD_DEFAULTS, remindAt: "19:30" })).toMatch(/before the deadline/);
    expect(checkEodSettings(EOD_DEFAULTS)).toBeNull();
  });
  it("an explanation is needed for overdue, missed or past-deadline items — not for items still due later", () => {
    const base: EodSnapshot = {
      dayKey: "2026-12-21", generatedAt: "", tasks: { completed: [], dueToday: [], overdue: [], otherOpen: 0 },
      checklist: { done: 3, total: 4, open: ["Close the day"], pastDue: [], missed: [] },
      recruitment: { candidatesAdded: 0, interviewsCompleted: 0, offersReleased: 0 }, employeeIssuesResolved: [], attendanceCorrectionsDecided: 0,
      pendingApprovals: { leave: 0, attendanceCorrections: 0 }, nextDay: { dayKey: null, tasks: [], checklist: [] },
    };
    expect(needsExplanation(base)).toBe(false);
    expect(needsExplanation({ ...base, checklist: { ...base.checklist, pastDue: ["Close the day"] } })).toBe(true);
    expect(needsExplanation({ ...base, checklist: { ...base.checklist, missed: ["Weekly tracker"] } })).toBe(true);
    expect(needsExplanation({ ...base, tasks: { ...base.tasks, overdue: [{ code: "HR-1", title: "x", dueAt: "", reason: null }] } })).toBe(true);
  });
});
