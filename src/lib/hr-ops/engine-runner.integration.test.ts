// The HR-ops follow-up engine against a real Postgres, with the clock passed
// in (never waited for). AC 2 (unacknowledged → reminder), AC 3 (overdue →
// explanation required), AC 4 (escalation; one person holding two levels gets
// one message), AC 15 (completed → nothing more), AC 16 (failures retried,
// then flagged), and "a job that runs twice cannot send twice".
// *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { addWorkingDays, addWorkingMinutes, type WorkCalendar } from "./calendar";
import { installHrOpsGuards } from "./db-guards";
import { drainDeliveries, evaluateAll } from "./server/engine-runner";
import { loadEmployeeCalendars } from "./server/calendars";
import { isExplanationPending } from "./server/explanations";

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
const ids = { entity: "", hrUser: "", hrEmp: "", mgrUser: "", md: "", cat: "", unack: "", late: "", late2: "" };
let cal: WorkCalendar;
let lateDue: Date;

const rowsFor = (entityId: string, extra: object = {}) => prisma.hrOpsDelivery.findMany({ where: { entityType: "HrTask", entityId, ...extra } });

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  const entity = await prisma.legalEntity.create({ data: { name: `Engine Co ${U}`, shortCode: `E${U}` } });
  ids.entity = entity.id;
  const [hr, mgr, md] = await Promise.all(
    ["hr", "mgr", "md"].map((t) => prisma.user.create({ data: { email: `engine-${t}-${U}@test.local`, name: `Engine ${t}`, role: t === "md" ? "ADMIN" : "STAFF" } })),
  );
  Object.assign(ids, { hrUser: hr.id, mgrUser: mgr.id, md: md.id });
  const mgrEmp = await prisma.employee.create({ data: { empCode: `EM-${U}`, firstName: "Mo", lastName: "Manager", legalEntityId: entity.id, userId: mgr.id } });
  const hrEmp = await prisma.employee.create({ data: { empCode: `EH-${U}`, firstName: "Hana", lastName: "HR", legalEntityId: entity.id, userId: hr.id, reportingManagerId: mgrEmp.id } });
  ids.hrEmp = hrEmp.id;
  // The spec's own case (1.3): the HR person's reporting manager is also the CEO.
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "MANAGEMENT", legalEntityId: entity.id }, { userId: mgr.id, role: "CEO", legalEntityId: entity.id }] });
  const calendar = await prisma.hrWorkCalendar.create({ data: { name: `Engine HR ${U}`, workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] } });
  await prisma.hrWorkCalendarMember.create({ data: { calendarId: calendar.id, employeeId: hrEmp.id } });
  ids.cat = (await prisma.hrTaskCategory.create({ data: { key: `engine-${U}`, name: `Engine ${U}` } })).id;

  const base = { categoryId: ids.cat, legalEntityId: entity.id, assignedById: md.id, assigneeEmployeeId: hrEmp.id };
  const unack = await prisma.hrTask.create({ data: { ...base, code: `HR-EU${U}`, title: "Unacknowledged", originalDueAt: new Date(Date.now() + 30 * 86_400_000), currentDueAt: new Date() } });
  ids.unack = unack.id;
  lateDue = new Date(Date.now() - 60_000);
  const late = await prisma.hrTask.create({ data: { ...base, code: `HR-EL${U}`, title: "Late", priority: "HIGH", originalDueAt: lateDue, currentDueAt: lateDue, status: "IN_PROGRESS" } });
  ids.late = late.id;
  cal = (await loadEmployeeCalendars([hrEmp.id], new Date(Date.now() - 86_400_000), new Date(Date.now() + 40 * 86_400_000))).get(hrEmp.id)!;
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.$disconnect();
});

describe("HR-ops follow-up engine (real DB)", () => {
  it("AC 2: an unacknowledged task triggers a reminder — once, however often the job runs", async () => {
    const task = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.unack } });
    const now = addWorkingMinutes(cal, task.assignedAt, 121);
    await evaluateAll(now);
    await evaluateAll(now); // the job running twice
    const rows = (await rowsFor(ids.unack)).filter((r) => r.dedupeKey.includes("|unacknowledged|"));
    expect(rows.map((r) => r.channel).sort()).toEqual(["EMAIL", "IN_APP"]);
    expect(rows.every((r) => r.userId === ids.hrUser)).toBe(true);
    await drainDeliveries(now, { onlyKeys: rows.map((r) => r.dedupeKey) });
    const after = await prisma.hrOpsDelivery.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
    expect(after.find((r) => r.channel === "IN_APP")?.status).toBe("SENT");
    // Outside production, email logs instead of sending.
    expect(after.find((r) => r.channel === "EMAIL")?.status).toBe("SANDBOXED");
    const n = await prisma.notification.findFirst({ where: { userId: ids.hrUser, actionUrl: `/hr-ops/tasks/${ids.unack}` } });
    expect(n?.message).toBe("Open it to see the details.");
  }, T);

  it("AC 3: an overdue task requires an explanation", async () => {
    const now = addWorkingMinutes(cal, lateDue, 121);
    await evaluateAll(now);
    const rows = (await rowsFor(ids.late)).filter((r) => r.dedupeKey.includes("|explain|"));
    expect(rows.length).toBeGreaterThan(0);
    expect(await isExplanationPending(ids.late, now)).toBe(true);
    await prisma.hrDelayExplanation.create({
      data: { taskId: ids.late, dueAtExplained: lateDue, whyNotCompleted: "Waiting on bank", completedSoFar: "Forms ready", whatIsPreventing: "Bank", actionsTaken: "Called bank", submittedById: ids.hrUser },
    });
    expect(await isExplanationPending(ids.late, now)).toBe(false);
  }, T);

  it("AC 4: escalates manager → management → CEO; the manager who is also the CEO never gets two messages at once", async () => {
    const esc = async (taskId: string) => {
      const rows = await rowsFor(taskId, { kind: "ESCALATION", channel: "IN_APP" });
      const by = new Map<string, string[]>();
      for (const r of rows) by.set(r.userId, [...(by.get(r.userId) ?? []), r.dedupeKey.split("|")[2]]);
      return by;
    };
    const day = (n: number) => addWorkingMinutes(cal, addWorkingDays(cal, lateDue, n), 5);
    // Day 1: the reporting manager.
    await evaluateAll(day(1));
    await evaluateAll(day(1));
    let by = await esc(ids.late);
    expect(by.get(ids.mgrUser)).toEqual(["escalation-manager"]);
    expect(by.has(ids.md)).toBe(false);
    // Day 2: management; the manager hears nothing new.
    await evaluateAll(day(2));
    by = await esc(ids.late);
    expect(by.get(ids.md)).toEqual(["escalation-management"]);
    expect(by.get(ids.mgrUser)).toEqual(["escalation-manager"]);
    // A second late task that the engine sees for the first time at day 3.
    const t0 = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.late }, select: { categoryId: true, legalEntityId: true, assignedById: true, assigneeEmployeeId: true } });
    ids.late2 = (await prisma.hrTask.create({ data: { ...t0, code: `HR-EM${U}`, title: "Late, first seen at day 3", originalDueAt: lateDue, currentDueAt: lateDue, status: "IN_PROGRESS" } })).id;
    // Day 3: the CEO — the same person as the manager — gets the critical message, once.
    await evaluateAll(day(3));
    await evaluateAll(day(3));
    by = await esc(ids.late);
    expect(by.get(ids.mgrUser)?.sort()).toEqual(["escalation-ceo", "escalation-manager"]);
    expect(by.get(ids.md)).toEqual(["escalation-management"]);
    expect(by.has(ids.hrUser)).toBe(false);
    // A task first seen at day 3: the manager-who-is-CEO gets ONE message, at the highest level.
    const fresh = await esc(ids.late2);
    expect(fresh.get(ids.mgrUser)).toEqual(["escalation-ceo"]);
    expect(fresh.get(ids.md)).toEqual(["escalation-management"]);
    const ceoRow = (await rowsFor(ids.late2, { kind: "ESCALATION", channel: "IN_APP", userId: ids.mgrUser }))[0];
    expect(ceoRow.priority).toBe("CRITICAL");
  }, T);

  it("AC 15: a completed task generates no more reminders — and a held one is dropped", async () => {
    // A reminder held overnight for this task…
    const heldKey = `HrTask|${ids.late}|held-test|${U}|${ids.hrUser}|EMAIL`;
    const later = addWorkingDays(cal, lateDue, 5);
    await prisma.hrOpsDelivery.create({ data: { dedupeKey: heldKey, userId: ids.hrUser, channel: "EMAIL", priority: "HIGH", kind: "OVERDUE", entityType: "HrTask", entityId: ids.late, title: "held", link: "/x", status: "HELD", nextAttemptAt: new Date(later.getTime() - 60_000) } });
    await prisma.hrTask.update({ where: { id: ids.late }, data: { status: "SUBMITTED", submittedAt: new Date() } });
    await prisma.hrTask.update({ where: { id: ids.late }, data: { status: "COMPLETED", completedAt: new Date(), verifiedAt: new Date(), verificationStatus: "VERIFIED" } });
    const before = (await rowsFor(ids.late)).length;
    await evaluateAll(addWorkingDays(cal, lateDue, 6));
    expect((await rowsFor(ids.late)).length).toBe(before);
    // …is not sent once the task is done.
    await drainDeliveries(later, { onlyKeys: [heldKey] });
    expect((await prisma.hrOpsDelivery.findUniqueOrThrow({ where: { dedupeKey: heldKey } })).status).toBe("SKIPPED");
  }, T);

  it("AC 16: a failed message is retried with back-off, then flagged to admins", async () => {
    await prisma.hrOpsSetting.upsert({ where: { key: "delivery.maxAttempts" }, create: { key: "delivery.maxAttempts", value: 2 }, update: { value: 2 } });
    await prisma.hrOpsFlag.upsert({ where: { key: "outbound" }, create: { key: "outbound", enabled: true }, update: { enabled: true } });
    const env = process.env as Record<string, string | undefined>;
    const prevEnv = env.NODE_ENV;
    const prevLive = env.HR_OPS_OUTBOUND_LIVE;
    env.NODE_ENV = "production";
    env.HR_OPS_OUTBOUND_LIVE = "1";
    try {
      const key = `test|fail|${U}`;
      await prisma.hrOpsDelivery.create({ data: { dedupeKey: key, userId: ids.hrUser, channel: "EMAIL", priority: "CRITICAL", kind: "REMINDER", entityType: "HrTask", entityId: ids.unack, title: "Test", link: "/hr-ops/tasks", nextAttemptAt: new Date(Date.now() - 1000) } });
      const failing = async () => ({ success: false as const, error: "SMTP down" });
      const t0 = new Date();
      const r1 = await drainDeliveries(t0, { onlyKeys: [key], sendEmailFn: failing });
      expect(r1.retried).toBe(1);
      let row = await prisma.hrOpsDelivery.findUniqueOrThrow({ where: { dedupeKey: key } });
      expect(row).toMatchObject({ status: "QUEUED", attempts: 1, lastError: "SMTP down" });
      expect(row.nextAttemptAt.getTime()).toBeGreaterThan(t0.getTime());
      // Not due yet: nothing happens.
      expect((await drainDeliveries(t0, { onlyKeys: [key], sendEmailFn: failing })).retried).toBe(0);
      const r2 = await drainDeliveries(new Date(row.nextAttemptAt.getTime() + 1000), { onlyKeys: [key], sendEmailFn: failing });
      expect(r2.failed).toBe(1);
      row = await prisma.hrOpsDelivery.findUniqueOrThrow({ where: { dedupeKey: key } });
      expect(row.status).toBe("FAILED");
      expect(row.adminFlaggedAt).not.toBeNull();
    } finally {
      env.NODE_ENV = prevEnv;
      env.HR_OPS_OUTBOUND_LIVE = prevLive;
      await prisma.hrOpsFlag.update({ where: { key: "outbound" }, data: { enabled: false } });
      await prisma.hrOpsSetting.update({ where: { key: "delivery.maxAttempts" }, data: { value: 5 } });
    }
  }, T);
});
