// S-1 (spec 2.1) against a real Postgres: a grievance is never shown to, closed
// by or routed to the person it is about or anyone in their reporting line; one
// about the HR Head goes to management, one about management to the CEO; if
// nobody may handle it, the CRM admins are alerted; the database refuses a
// close by the person concerned or their line (guard v10).
// Org: CEO ← Management A ← HR Head ; Management A ← Rep ; CEO ← Management B.
// Synthetic data only. *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { prisma } from "@/lib/prisma";
import { installHrOpsGuards } from "./db-guards";
import { closeGrievance, getRecordsPage, recordGrievance } from "@/actions/hr-ops-records.actions";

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
const T = 90_000;
const ids = { entity: "", ceo: "", mgmtA: "", mgmtB: "", hr: "", rep: "", admin: "", ceoEmp: "", mgmtAEmp: "", mgmtBEmp: "", hrEmp: "", repEmp: "" };
const as = (userId: string) => { session.user = { id: userId, role: "HR_MANAGER", name: "Test" }; };
const listed = async (userId: string, id: string) => {
  as(userId);
  const p = await getRecordsPage();
  return p.success && p.data.grievances.some((g) => g.id === id);
};
const notified = async (id: string) => (await prisma.hrOpsDelivery.findMany({ where: { entityType: "HrGrievance", entityId: id, channel: "IN_APP" }, select: { userId: true } })).map((d) => d.userId).sort();

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  ids.entity = (await prisma.legalEntity.create({ data: { name: `Grievance Co ${U}`, shortCode: `G${U}` } })).id;
  const users = await Promise.all(["ceo", "mgmta", "mgmtb", "hr", "rep"].map((t) => prisma.user.create({ data: { email: `griev-${t}-${U}@test.local`, name: `Griev ${t}`, role: "HR_MANAGER" } })));
  [ids.ceo, ids.mgmtA, ids.mgmtB, ids.hr, ids.rep] = users.map((u) => u.id);
  ids.admin = (await prisma.user.create({ data: { email: `griev-admin-${U}@test.local`, name: "Griev admin", role: "SUPER_ADMIN" } })).id;
  const emp = (code: string, first: string, userId: string, reportingManagerId: string | null) =>
    prisma.employee.create({ data: { empCode: `GV-${code}-${U}`, firstName: first, lastName: "Synthetic", legalEntityId: ids.entity, userId, reportingManagerId } }).then((e) => e.id);
  ids.ceoEmp = await emp("C", "Cyra", ids.ceo, null);
  ids.mgmtAEmp = await emp("A", "Arun", ids.mgmtA, ids.ceoEmp);
  ids.mgmtBEmp = await emp("B", "Bina", ids.mgmtB, ids.ceoEmp);
  ids.hrEmp = await emp("H", "Hema", ids.hr, ids.mgmtAEmp);
  ids.repEmp = await emp("R", "Ravi", ids.rep, ids.mgmtAEmp);
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: ids.ceo, role: "CEO", legalEntityId: ids.entity },
      { userId: ids.mgmtA, role: "MANAGEMENT", legalEntityId: ids.entity },
      { userId: ids.mgmtB, role: "MANAGEMENT", legalEntityId: ids.entity },
      { userId: ids.hr, role: "HR_HEAD", legalEntityId: ids.entity },
    ],
  });
  await prisma.hrOpsFlag.upsert({ where: { key: "scorecard" }, create: { key: "scorecard", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  session.user = null;
  await prisma.$disconnect();
});

describe("S-1: grievance conflicts (real DB)", () => {
  it("about the HR Head: the HR Head and their manager neither see nor close it; other management and the CEO do, and only they are notified", async () => {
    as(ids.hr); // the HR Head records it (the complainant came to them), then loses sight of it
    const r = await recordGrievance({ legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: complaint about the HR head's conduct", aboutEmployeeId: ids.hrEmp, raisedByEmployeeId: ids.repEmp });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.handledBy).toBe("Management or the CEO / Founder handle it.");
    const id = r.data.id;

    expect(await listed(ids.hr, id)).toBe(false);
    expect(await listed(ids.mgmtA, id)).toBe(false); // the HR Head's own manager
    expect(await listed(ids.mgmtB, id)).toBe(true);
    expect(await listed(ids.ceo, id)).toBe(true);
    expect(await notified(id)).toEqual([ids.ceo, ids.mgmtB].sort());

    as(ids.hr);
    const self = await closeGrievance({ id, outcomeNote: "Closing a grievance about myself" });
    expect(self).toEqual({ success: false, error: "You can't handle this grievance: it concerns you or someone in your reporting line. Management or the CEO / Founder handle it." });
    as(ids.mgmtA);
    expect(await closeGrievance({ id, outcomeNote: "Closing one about my report" })).toMatchObject({ success: false });

    as(ids.mgmtB);
    expect(await closeGrievance({ id, outcomeNote: "Heard both sides; conduct coaching agreed" })).toEqual({ success: true, data: true });
    expect((await prisma.hrGrievance.findUniqueOrThrow({ where: { id } })).closedById).toBe(ids.mgmtB);
  }, T);

  it("a direct report's complaint against their manager (management): hidden from the manager, the HR Head below them and a management peer; the CEO handles it", async () => {
    as(ids.hr);
    const r = await recordGrievance({ legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: rep's complaint about their manager", aboutEmployeeId: ids.mgmtAEmp, raisedByEmployeeId: ids.repEmp });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.handledBy).toBe("The CEO / Founder handles it.");
    const id = r.data.id;

    expect(await listed(ids.mgmtA, id)).toBe(false); // the manager it is about
    expect(await listed(ids.hr, id)).toBe(false); // reports to them
    expect(await listed(ids.mgmtB, id)).toBe(false); // a peer: the next level up is the CEO
    expect(await listed(ids.ceo, id)).toBe(true);
    expect(await notified(id)).toEqual([ids.ceo]);

    as(ids.mgmtA);
    expect(await closeGrievance({ id, outcomeNote: "Closing the complaint about me" })).toMatchObject({ success: false, error: expect.stringContaining("The CEO / Founder handles it.") });
    as(ids.mgmtB);
    expect(await closeGrievance({ id, outcomeNote: "Closing a peer's complaint" })).toMatchObject({ success: false });
    // The CEO is up the manager's line, but the last level up: allowed in the app and by the guard.
    as(ids.ceo);
    expect(await closeGrievance({ id, outcomeNote: "Met the manager and the rep; roster rules clarified" })).toEqual({ success: true, data: true });
  }, T);

  it("the database refuses a close by the person it is about, anyone up their line (not a CEO), or anyone who reports to them", async () => {
    const mk = (aboutEmployeeId: string) => prisma.hrGrievance.create({ data: { legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: guard check", aboutEmployeeId, dueAt: new Date(Date.now() + 7 * 86_400_000), recordedById: ids.ceo } });
    const close = (id: string, closedById: string) => prisma.hrGrievance.update({ where: { id }, data: { closedAt: new Date(), closedById, outcomeNote: "Synthetic outcome note" } });

    const aboutHr = await mk(ids.hrEmp);
    await expect(close(aboutHr.id, ids.hr)).rejects.toThrow(/HROPS_GUARD: a grievance is never closed by the person it is about/);
    await expect(close(aboutHr.id, ids.mgmtA)).rejects.toThrow(/anyone above them in their reporting line/);
    await close(aboutHr.id, ids.ceo); // CEO: the last level up

    const aboutMgmt = await mk(ids.mgmtAEmp);
    await expect(close(aboutMgmt.id, ids.rep)).rejects.toThrow(/HROPS_GUARD: a grievance is never closed by someone who reports to the person it is about/);
    await expect(close(aboutMgmt.id, ids.hr)).rejects.toThrow(/reports to the person it is about/);
    await close(aboutMgmt.id, ids.mgmtB); // outside the line (the app's level rule is not in the guard)

    // POSH: no CEO exception.
    const posh = await prisma.hrGrievance.create({ data: { legalEntityId: ids.entity, type: "POSH", summary: "Synthetic: committee guard check", aboutEmployeeId: ids.repEmp, dueAt: new Date(Date.now() + 7 * 86_400_000), recordedById: ids.ceo } });
    await expect(close(posh.id, ids.ceo)).rejects.toThrow(/anyone above them in their reporting line/);
  }, T);

  it("about the CEO with no other CEO: nobody may handle it, so the CRM admins are alerted (code only)", async () => {
    as(ids.hr);
    const r = await recordGrievance({ legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: complaint about the founder", aboutEmployeeId: ids.ceoEmp });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.handledBy).toBe("Nobody may handle it yet: the CRM admins have been alerted.");
    expect(await notified(r.data.id)).toEqual([]);
    for (const u of [ids.ceo, ids.mgmtA, ids.mgmtB, ids.hr]) expect(await listed(u, r.data.id)).toBe(false);
    const alert = await prisma.notification.findFirst({ where: { userId: ids.admin, title: { contains: `G-${r.data.id.slice(-6).toUpperCase()}` } } });
    expect(alert).not.toBeNull();
    expect(`${alert?.title} ${alert?.message}`).not.toContain("founder");
    const audit = await prisma.hrOpsAuditEvent.findFirst({ where: { entityType: "HrGrievance", entityId: r.data.id, action: "CREATED" } });
    expect(JSON.parse(audit?.newValue ?? "{}")).toMatchObject({ handlers: 0 });
  }, T);

  it("recording about someone outside the company is refused", async () => {
    as(ids.ceo);
    expect(await recordGrievance({ legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: about nobody real", aboutEmployeeId: "no-such-employee" })).toMatchObject({ success: false });
  }, T);
});
