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
const ids = { entity: "", hrUser: "", hrEmp: "", mgrUser: "", md: "", cat: "", unack: "", late: "" };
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
  // The MD holds two escalation levels — Management and CEO — and must get one message.
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "MANAGEMENT", legalEntityId: entity.id }, { userId: md.id, role: "CEO", legalEntityId: entity.id }] });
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
    await drainDeliveries(now);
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

  it("AC 4: escalates through the hierarchy; the person holding two levels gets one message", async () => {
    const now = addWorkingMinutes(cal, addWorkingDays(cal, lateDue, 3), 5);
    await evaluateAll(now);
    await evaluateAll(now);
    const esc = (await rowsFor(ids.late, { kind: "ESCALATION", channel: "IN_APP" }));
    const byUser = new Map<string, string[]>();
    for (const r of esc) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r.dedupeKey]);
    expect(byUser.get(ids.mgrUser)?.length).toBe(1);
    expect(byUser.get(ids.mgrUser)?.[0]).toContain("|escalation-manager|");
    expect(byUser.get(ids.md)?.length).toBe(1);
    expect(byUser.get(ids.md)?.[0]).toContain("|escalation-ceo|");
    expect(byUser.has(ids.hrUser)).toBe(false);
    expect(esc.find((r) => r.userId === ids.md)?.priority).toBe("CRITICAL");
  }, T);

  it("AC 15: a completed task generates no more reminders", async () => {
    await prisma.hrTask.update({ where: { id: ids.late }, data: { status: "SUBMITTED", submittedAt: new Date() } });
    await prisma.hrTask.update({ where: { id: ids.late }, data: { status: "COMPLETED", completedAt: new Date(), verifiedAt: new Date(), verificationStatus: "VERIFIED" } });
    const before = (await rowsFor(ids.late)).length;
    await evaluateAll(addWorkingDays(cal, lateDue, 6));
    expect((await rowsFor(ids.late)).length).toBe(before);
  }, T);

  it("AC 16: a failed message is retried with back-off, then flagged to admins", async () => {
    await prisma.hrOpsSetting.upsert({ where: { key: "delivery.maxAttempts" }, create: { key: "delivery.maxAttempts", value: 2 }, update: { value: 2 } });
    await prisma.hrOpsFlag.upsert({ where: { key: "outbound" }, create: { key: "outbound", enabled: true }, update: { enabled: true } });
    const env = process.env as Record<string, string | undefined>;
    const prevEnv = env.NODE_ENV;
    env.NODE_ENV = "production";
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
      await prisma.hrOpsFlag.update({ where: { key: "outbound" }, data: { enabled: false } });
      await prisma.hrOpsSetting.update({ where: { key: "delivery.maxAttempts" }, data: { value: 5 } });
    }
  }, T);
});
