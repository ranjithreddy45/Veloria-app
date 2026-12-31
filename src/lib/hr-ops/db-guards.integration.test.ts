// AC 7 against a real Postgres: an employee cannot alter historical completion
// records — not through the app and not by a direct UPDATE/DELETE as the
// application's own database user. Runs only against a *_test database.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { installHrOpsGuards, isGuardError } from "./db-guards";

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
let taskId = "";
let eventId = "";

async function refused(p: Promise<unknown>) {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e, "expected the database to refuse").not.toBeNull();
  expect(isGuardError(e), String(e)).toBe(true);
}

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  await installHrOpsGuards(prisma); // idempotent
  const entity = await prisma.legalEntity.create({ data: { name: `Guard Co ${U}`, shortCode: `G${U}` } });
  const user = await prisma.user.create({ data: { email: `guard-${U}@test.local`, name: "Guard MD", role: "SUPER_ADMIN" } });
  const emp = await prisma.employee.create({ data: { empCode: `G-${U}`, firstName: "Guard", lastName: "HR", legalEntityId: entity.id } });
  const cat = await prisma.hrTaskCategory.create({ data: { key: `guard-${U}`, name: "Guard tests" } });
  const past = new Date("2020-01-01T00:00:00.000Z");
  const task = await prisma.hrTask.create({
    data: {
      code: `HR-G${U}`, title: "Guard task", categoryId: cat.id, legalEntityId: entity.id, assignedById: user.id,
      assigneeEmployeeId: emp.id, originalDueAt: new Date(Date.now() + 86_400_000), currentDueAt: past,
      // A client trying to pre-date completion on insert:
      completedAt: past, assignedAt: past, createdAt: past,
    },
  });
  taskId = task.id;
  const ev = await prisma.hrTaskEvent.create({ data: { taskId, kind: "CREATED", note: "made", createdAt: past } });
  eventId = ev.id;
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.$disconnect();
});

describe("HR-ops database guards (AC 7)", () => {
  it("insert: the database sets the clock, not the client", async () => {
    const t = await prisma.hrTask.findUniqueOrThrow({ where: { id: taskId } });
    expect(t.completedAt).toBeNull();
    expect(t.assignedAt.getUTCFullYear()).toBeGreaterThan(2020);
    expect(t.currentDueAt.getTime()).toBe(t.originalDueAt.getTime());
    const ev = await prisma.hrTaskEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(ev.createdAt.getUTCFullYear()).toBeGreaterThan(2020);
  }, T);

  it("a completion time is stamped by the database and can never be changed", async () => {
    await prisma.hrTask.update({ where: { id: taskId }, data: { status: "SUBMITTED", submittedAt: new Date("2020-01-01") } });
    await prisma.hrTask.update({ where: { id: taskId }, data: { status: "COMPLETED", completedAt: new Date("2020-01-01"), verifiedAt: new Date() } });
    const done = await prisma.hrTask.findUniqueOrThrow({ where: { id: taskId } });
    expect(done.completedAt!.getUTCFullYear()).toBeGreaterThan(2020); // the client's 2020 was ignored
    await refused(prisma.hrTask.update({ where: { id: taskId }, data: { completedAt: new Date("2021-06-01") } }));
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTask" SET "completedAt" = '2021-06-01' WHERE id = $1`, taskId));
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTask" SET "completedAt" = NULL WHERE id = $1`, taskId));
    // A completed task can only be reopened — not pushed back to work, and its verification is frozen.
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTask" SET status = 'IN_PROGRESS' WHERE id = $1`, taskId));
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTask" SET "verifiedById" = 'someone-else' WHERE id = $1`, taskId));
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTask" SET "verificationStatus" = 'AUTO_VERIFIED' WHERE id = $1`, taskId));
  }, T);

  it("history rows cannot be edited or deleted, even by direct SQL", async () => {
    await refused(prisma.hrTaskEvent.update({ where: { id: eventId }, data: { note: "rewritten" } }));
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTaskEvent" SET note = 'x' WHERE id = $1`, eventId));
    await refused(prisma.$executeRawUnsafe(`DELETE FROM "HrTaskEvent" WHERE id = $1`, eventId));
    await refused(prisma.$executeRawUnsafe(`TRUNCATE "HrTaskEvent"`));
    const audit = await prisma.hrOpsAuditEvent.create({ data: { entityType: "HrTask", entityId: taskId, action: "TEST" } });
    await refused(prisma.$executeRawUnsafe(`DELETE FROM "HrOpsAuditEvent" WHERE id = $1`, audit.id));
  }, T);

  it("tasks are never deleted, and the original deadline never moves", async () => {
    await refused(prisma.$executeRawUnsafe(`DELETE FROM "HrTask" WHERE id = $1`, taskId));
    await refused(prisma.$executeRawUnsafe(`UPDATE "HrTask" SET "originalDueAt" = now() WHERE id = $1`, taskId));
  }, T);

  it("reopening clears the completion (history keeps it); a direct deadline change without an extension is refused", async () => {
    await prisma.hrTask.update({ where: { id: taskId }, data: { status: "REOPENED", completedAt: null, submittedAt: null, verifiedAt: null } });
    const t = await prisma.hrTask.findUniqueOrThrow({ where: { id: taskId } });
    expect(t.completedAt).toBeNull();
    await refused(prisma.hrTask.update({ where: { id: taskId }, data: { currentDueAt: new Date(Date.now() + 9 * 86_400_000) } }));
    await prisma.hrTask.update({ where: { id: taskId }, data: { currentDueAt: new Date(Date.now() + 9 * 86_400_000), extensionCount: { increment: 1 } } });
  }, T);

  it("a cancelled task is frozen", async () => {
    await prisma.hrTask.update({ where: { id: taskId }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledReason: "test" } });
    await refused(prisma.hrTask.update({ where: { id: taskId }, data: { title: "changed" } }));
  }, T);
});
