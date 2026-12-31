// HR-ops Phase 3 against a real Postgres, with the clock passed in.
// AC 5 (a recurring checklist generates automatically; running the job twice
// creates no duplicates), AC 6 (an incomplete item stays visible after its
// due date, as MISSED, and closes only as late), the DB's own guards on
// completion times and the locked end-of-day report, auto-completion from
// data, recurring tasks, and the end-of-day reminders and escalation.
// Far-future dates stand for "not yet due" and past dates for "period over",
// because the guards stamp times from the database's real clock.
// *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { installHrOpsGuards } from "./db-guards";
import { autoCompleteChecklists, generateChecklists, generateRecurringTasks, markMissed } from "./server/checklists";
import { evaluateEodAll } from "./server/eod-runner";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const IS_TEST_DB = dbName.endsWith("_test");
const describe = vitestDescribe.skipIf(!IS_TEST_DB);
const U = Date.now();
const T = 60_000;
const ist = (s: string) => new Date(`${s}+05:30`);
const ids = { entity: "", hrUser: "", hrEmp: "", mgrUser: "", md: "", tpl: "", daily: "", weekly: "", monthly: "", auto: "", cat: "" };

const mine = (itemId: string) => prisma.hrChecklistInstance.findMany({ where: { itemId, ownerEmployeeId: ids.hrEmp }, orderBy: { periodKey: "asc" } });

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  const entity = await prisma.legalEntity.create({ data: { name: `Checklist Co ${U}`, shortCode: `C${U}` } });
  ids.entity = entity.id;
  const [hr, mgr, md] = await Promise.all(
    ["hr", "mgr", "md"].map((t) => prisma.user.create({ data: { email: `checklist-${t}-${U}@test.local`, name: `Checklist ${t}`, role: t === "md" ? "ADMIN" : "STAFF" } })),
  );
  Object.assign(ids, { hrUser: hr.id, mgrUser: mgr.id, md: md.id });
  const mgrEmp = await prisma.employee.create({ data: { empCode: `CM-${U}`, firstName: "Meera", lastName: "Manager", legalEntityId: entity.id, userId: mgr.id } });
  const hrEmp = await prisma.employee.create({ data: { empCode: `CH-${U}`, firstName: "Hari", lastName: "HR", legalEntityId: entity.id, userId: hr.id, reportingManagerId: mgrEmp.id } });
  ids.hrEmp = hrEmp.id;
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: hr.id, role: "HR_HEAD", legalEntityId: entity.id }, { userId: md.id, role: "MANAGEMENT", legalEntityId: entity.id }] });
  const calendar = await prisma.hrWorkCalendar.create({ data: { name: `Checklist HR ${U}`, workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] } });
  await prisma.hrWorkCalendarMember.create({ data: { calendarId: calendar.id, employeeId: hrEmp.id } });
  const tpl = await prisma.hrChecklistTemplate.create({ data: { name: `Test checklist ${U}`, ownerRole: "HR_HEAD", legalEntityId: entity.id } });
  ids.tpl = tpl.id;
  const item = (title: string, frequency: "DAILY" | "WEEKLY" | "MONTHLY", extra: object = {}) =>
    prisma.hrChecklistTemplateItem.create({ data: { templateId: tpl.id, title, frequency, completionCriteria: "Done as described", verification: "EVIDENCE", evidenceRule: "NOTE", ...extra } });
  ids.daily = (await item("Review attendance", "DAILY")).id;
  ids.weekly = (await item("Weekly hiring tracker", "WEEKLY", { dueDay: 1, dueTime: "10:00" })).id;
  ids.monthly = (await item("Monthly HR report", "MONTHLY", { dueDay: 5 })).id;
  ids.auto = (await item("Submit the end-of-day report", "DAILY", { verification: "AUTO", autoRuleKey: "eod-submitted", evidenceRule: "NONE", dueTime: "19:00" })).id;
  ids.cat = (await prisma.hrTaskCategory.create({ data: { key: `checklist-${U}`, name: `Checklist ${U}` } })).id;
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.$disconnect();
});

describe("HR-ops checklists and end-of-day report (real DB)", () => {
  it("AC 5: generates the day's, week's and month's items — and a second run creates nothing", async () => {
    const monday = ist("2099-01-05T09:00:00");
    await generateChecklists(monday);
    await generateChecklists(monday); // the job running twice
    await Promise.all([generateChecklists(ist("2099-01-05T09:05:00")), generateChecklists(ist("2099-01-05T09:05:00"))]); // and overlapping
    const [d, w, m] = await Promise.all([mine(ids.daily), mine(ids.weekly), mine(ids.monthly)]);
    expect(d.map((x) => x.periodKey)).toEqual(["2099-01-05"]);
    expect(d[0].dueAt).toEqual(ist("2099-01-05T19:00:00"));
    expect(w.map((x) => [x.periodKey, x.dueAt.toISOString()])).toEqual([["2099-W02", ist("2099-01-05T10:00:00").toISOString()]]);
    expect(m.map((x) => [x.periodKey, x.dueAt.toISOString()])).toEqual([["2099-01", ist("2099-01-05T19:00:00").toISOString()]]);
    expect(d[0]).toMatchObject({ status: "OPEN", legalEntityId: ids.entity, title: "Review attendance", itemVersion: 1 });
  }, T);

  it("AC 5: daily items only on working days (none on the Sunday off)", async () => {
    await generateChecklists(ist("2099-01-04T09:00:00"));
    expect((await mine(ids.daily)).map((x) => x.periodKey)).not.toContain("2099-01-04");
  }, T);

  it("AC 6: an incomplete item stays visible as MISSED after its period, and closes only as late", async () => {
    await generateChecklists(ist("2024-01-08T09:00:00")); // a past Monday, seen before its deadline
    const past = (await mine(ids.daily)).find((x) => x.periodKey === "2024-01-08")!;
    expect(past.status).toBe("OPEN");
    await markMissed(new Date());
    const missed = await prisma.hrChecklistInstance.findUniqueOrThrow({ where: { id: past.id } });
    expect(missed.status).toBe("MISSED");
    // Still in the owner's list (the same filter as getMyChecklist).
    const listed = await prisma.hrChecklistInstance.findMany({ where: { ownerEmployeeId: ids.hrEmp, OR: [{ status: { in: ["OPEN", "MISSED"] } }, { periodEndsAt: { gt: new Date() } }] }, select: { id: true } });
    expect(listed.map((x) => x.id)).toContain(past.id);
    // Even claiming "on time", it closes as late.
    await prisma.hrChecklistInstance.update({ where: { id: past.id }, data: { status: "DONE", completedAt: new Date("2024-01-08T10:00:00Z"), completedById: ids.hrUser, note: "Done late" } });
    const closed = await prisma.hrChecklistInstance.findUniqueOrThrow({ where: { id: past.id } });
    expect(closed.status).toBe("LATE_DONE");
    expect(closed.completedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000); // the DB's clock, not the one sent
    await expect(prisma.hrChecklistInstance.update({ where: { id: past.id }, data: { status: "DONE" } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("the DB guards: no early 'missed', no changed completion time, no deleting, no new deadline", async () => {
    const today = (await mine(ids.daily)).find((x) => x.periodKey === "2099-01-05")!;
    await expect(prisma.hrChecklistInstance.update({ where: { id: today.id }, data: { status: "MISSED" } })).rejects.toThrow(/after its period ends/);
    await expect(prisma.hrChecklistInstance.update({ where: { id: today.id }, data: { dueAt: ist("2099-02-01T19:00:00") } })).rejects.toThrow(/HROPS_GUARD/);
    await prisma.hrChecklistInstance.update({ where: { id: today.id }, data: { status: "DONE", completedAt: new Date(), completedById: ids.hrUser, note: "All present" } });
    expect((await prisma.hrChecklistInstance.findUniqueOrThrow({ where: { id: today.id } })).status).toBe("DONE"); // before its 2099 deadline
    await expect(prisma.hrChecklistInstance.update({ where: { id: today.id }, data: { completedAt: new Date(Date.now() - 86_400_000) } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrChecklistInstance.update({ where: { id: today.id }, data: { note: "rewritten" } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrChecklistInstance.delete({ where: { id: today.id } })).rejects.toThrow(/HROPS_GUARD/);
    // A person can't pass off a completion as automatic.
    const weekly = (await mine(ids.weekly))[0];
    await expect(prisma.hrChecklistInstance.update({ where: { id: weekly.id }, data: { status: "AUTO_DONE", completedAt: new Date(), completedById: ids.hrUser } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("copies the item's rules onto each generated item, so a later template edit can't change it", async () => {
    const inst = (await mine(ids.auto))[0];
    expect(inst).toMatchObject({ verification: "AUTO", autoRuleKey: "eod-submitted", evidenceRule: "NONE", completionCriteria: "Done as described" });
    await prisma.hrChecklistTemplateItem.update({ where: { id: ids.auto }, data: { verification: "EVIDENCE", autoRuleKey: null, version: { increment: 1 } } });
    expect((await prisma.hrChecklistInstance.findUniqueOrThrow({ where: { id: inst.id } })).verification).toBe("AUTO");
    await prisma.hrChecklistTemplateItem.update({ where: { id: ids.auto }, data: { verification: "AUTO", autoRuleKey: "eod-submitted", version: { increment: 1 } } });
    await expect(prisma.hrChecklistInstance.update({ where: { id: inst.id }, data: { verification: "EVIDENCE" } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("auto-completes from the data, marked as automatic", async () => {
    const noon = ist("2099-01-05T12:00:00");
    await autoCompleteChecklists(noon);
    let inst = (await mine(ids.auto)).find((x) => x.periodKey === "2099-01-05")!;
    expect(inst).toMatchObject({ status: "OPEN", autoDetail: "Report not submitted yet" });
    await prisma.hrEodReport.create({ data: { employeeId: ids.hrEmp, legalEntityId: ids.entity, dayKey: "2099-01-05", dueAt: ist("2099-01-05T19:00:00"), generated: {}, submittedById: ids.hrUser } });
    await autoCompleteChecklists(noon);
    inst = await prisma.hrChecklistInstance.findUniqueOrThrow({ where: { id: inst.id } });
    expect(inst).toMatchObject({ status: "AUTO_DONE", completedById: null, autoDetail: "Report submitted", verificationStatus: "AUTO_VERIFIED" });
  }, T);

  it("a missed automatic item closes late once the data proves it (it can't be ticked by hand)", async () => {
    await generateChecklists(ist("2024-01-08T09:00:00"));
    await markMissed(new Date());
    const missed = (await mine(ids.auto)).find((x) => x.periodKey === "2024-01-08")!;
    expect(missed.status).toBe("MISSED");
    await prisma.hrEodReport.create({ data: { employeeId: ids.hrEmp, legalEntityId: ids.entity, dayKey: "2024-01-08", dueAt: ist("2024-01-08T19:00:00"), generated: {}, submittedById: ids.hrUser } });
    // The job looks back 45 days for missed items: run it "as of" shortly after that day.
    await autoCompleteChecklists(ist("2024-01-10T09:00:00"));
    expect(await prisma.hrChecklistInstance.findUniqueOrThrow({ where: { id: missed.id } })).toMatchObject({ status: "LATE_DONE", completedById: null });
  }, T);

  it("a submitted end-of-day report is locked; corrections are appended", async () => {
    const r = await prisma.hrEodReport.create({
      data: { employeeId: ids.hrEmp, legalEntityId: ids.entity, dayKey: "2099-01-06", dueAt: ist("2099-01-06T19:00:00"), generated: { a: 1 }, explanation: "x", submittedById: ids.hrUser, submittedAt: new Date("2000-01-01T00:00:00Z") },
    });
    expect(r.submittedAt.getTime()).toBeGreaterThan(Date.now() - 60_000); // server-stamped
    await expect(prisma.hrEodReport.update({ where: { id: r.id }, data: { explanation: "changed" } })).rejects.toThrow(/locked/);
    await expect(prisma.hrEodReport.delete({ where: { id: r.id } })).rejects.toThrow(/locked/);
    const a = await prisma.hrEodAppendix.create({ data: { reportId: r.id, note: "Correction: one more interview", actorId: ids.hrUser } });
    await expect(prisma.hrEodAppendix.update({ where: { id: a.id }, data: { note: "edited" } })).rejects.toThrow(/append-only/);
  }, T);

  it("recurring tasks: one task per period, however often the job runs", async () => {
    const rec = await prisma.hrTaskRecurrence.create({
      data: { title: "Weekly attendance audit", categoryId: ids.cat, legalEntityId: ids.entity, assigneeEmployeeId: ids.hrEmp, frequency: "WEEKLY", createdById: ids.md },
    });
    const monday = ist("2099-01-05T09:00:00");
    const first = await generateRecurringTasks(monday);
    const second = await generateRecurringTasks(monday);
    const tasks = await prisma.hrTask.findMany({ where: { recurrenceId: rec.id }, include: { recurrenceRun: true } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ assignedById: ids.md, status: "ASSIGNED" });
    expect(tasks[0].recurrenceRun?.periodKey).toBe("2099-W02");
    expect(tasks[0].originalDueAt).toEqual(ist("2099-01-10T19:00:00")); // Saturday: Sunday is off
    expect(first.filter((m) => m.entityId === tasks[0].id)).toHaveLength(1);
    expect(second.filter((m) => m.entityId === tasks[0].id)).toHaveLength(0);
  }, T);

  it("end-of-day report: reminder, missing, then the manager; management's summary", async () => {
    const day = "2099-01-07"; // a Wednesday with no report yet
    const forMe = async (now: Date) => (await evaluateEodAll(now)).filter((m) => m.entityId === `${ids.hrEmp}:${day}` || (m.entityType === "HrEodSummary" && m.userId === ids.md && m.entityId === day));
    expect((await forMe(ist(`${day}T18:00:00`))).map((m) => m.ruleKey)).toEqual([]);
    expect((await forMe(ist(`${day}T18:45:00`))).map((m) => [m.ruleKey, m.userId])).toEqual([["eod-remind", ids.hrUser]]);
    const late = await forMe(ist(`${day}T19:45:00`));
    expect(late.map((m) => [m.ruleKey, m.userId]).sort()).toEqual([["eod-missing", ids.hrUser], ["eod-summary", ids.md]].sort());
    expect(late.find((m) => m.ruleKey === "eod-summary")?.title).toContain("0 of 1 in");
    const nextMorning = await forMe(ist("2099-01-08T11:05:00"));
    expect(nextMorning.find((m) => m.ruleKey === "eod-escalate")).toMatchObject({ userId: ids.mgrUser, isEscalation: true });
    // Nothing once it's in.
    await prisma.hrEodReport.create({ data: { employeeId: ids.hrEmp, legalEntityId: ids.entity, dayKey: day, dueAt: ist(`${day}T19:00:00`), generated: {}, submittedById: ids.hrUser } });
    expect((await forMe(ist("2099-01-08T11:05:00"))).filter((m) => m.entityType === "HrEodDue")).toEqual([]);
  }, T);
});
