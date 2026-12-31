// HR-ops tasks end to end against a real Postgres, through the server actions
// (only sign-in and cache revalidation are mocked). Covers AC 1 (assigning
// notifies HR), AC 8 (verifier ≠ assignee; management reopens a completed
// task with a reason), AC 14 (no access for outsiders; auditors read only)
// and spec 3.3 (deadline moves only by an approved request).
// *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { prisma } from "@/lib/prisma";
import {
  addHrTaskComment,
  addHrTaskEvidence,
  changeHrTaskStatus,
  createHrTask,
  decideHrTaskExtension,
  getHrTask,
  getHrTaskAttachment,
  getHrTaskFormOptions,
  listHrTasks,
  reassignHrTask,
  requestHrTaskExtension,
} from "./hr-ops-task.actions";
import { grantHrOpsRole, saveHrTaskCategory, setHrOpsFlag } from "./hr-ops-admin.actions";
import { getApprovalCentre } from "./hr-ops-followup.actions";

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

const ids = {
  entity: "", otherEntity: "", category: "", md: "", hrUser: "", hrEmp: "", verifier: "", outsider: "", outsiderEmp: "", auditor: "", task: "", task2: "",
  attachment: "", manager: "", hrExec: "", recruiter: "", deptHead: "", posh: "", otherMgmt: "",
  // D189: a company with management but no Verifier.
  coB: "", mgmtB: "", hrB: "", hrEmpB: "", otherEmpB: "", verB: "", taskB: "",
};
const PDF = `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n%test evidence\n").toString("base64")}`;
const as = (id: string, role = "STAFF") => { session.user = { id, role, name: `user-${id.slice(-4)}` }; };

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  const entity = await prisma.legalEntity.create({ data: { name: `HR-ops Co ${U}`, shortCode: `H${U}` } });
  ids.entity = entity.id;
  ids.otherEntity = (await prisma.legalEntity.create({ data: { name: `Other Co ${U}`, shortCode: `O${U}` } })).id;
  const mk = (tag: string, role: "ADMIN" | "HR_MANAGER" | "STAFF" | "AUDITOR") =>
    prisma.user.create({ data: { email: `hrops-${tag}-${U}@test.local`, name: `HR-ops ${tag}`, role } });
  const [md, hr, ver, out, aud] = await Promise.all([mk("md", "ADMIN"), mk("hr", "HR_MANAGER"), mk("verifier", "ADMIN"), mk("outsider", "STAFF"), mk("auditor", "AUDITOR")]);
  Object.assign(ids, { md: md.id, hrUser: hr.id, verifier: ver.id, outsider: out.id, auditor: aud.id });
  // Role-holders for the "every role" access checks (AC 14).
  const [mgr, hrExec, recruiter, deptHead, posh, otherMgmt] = await Promise.all(
    ["manager", "hrexec", "recruiter", "depthead", "posh", "othermgmt"].map((t) => prisma.user.create({ data: { email: `hrops-${t}-${U}@test.local`, name: `HR-ops ${t}`, role: "STAFF" } })),
  );
  Object.assign(ids, { manager: mgr.id, hrExec: hrExec.id, recruiter: recruiter.id, deptHead: deptHead.id, posh: posh.id, otherMgmt: otherMgmt.id });
  const mgrEmp = await prisma.employee.create({ data: { empCode: `MGR-${U}`, firstName: "Mira", lastName: "Manager", legalEntityId: entity.id, userId: mgr.id } });
  const hrEmp = await prisma.employee.create({ data: { empCode: `HRO-${U}`, firstName: "Hema", lastName: "HR", legalEntityId: entity.id, userId: hr.id, reportingManagerId: mgrEmp.id } });
  ids.outsiderEmp = (await prisma.employee.create({ data: { empCode: `OUT-${U}`, firstName: "Otto", lastName: "Side", legalEntityId: entity.id, userId: out.id } })).id;
  ids.hrEmp = hrEmp.id;
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: md.id, role: "MANAGEMENT", legalEntityId: entity.id },
      { userId: ver.id, role: "VERIFIER", legalEntityId: entity.id },
      { userId: aud.id, role: "AUDITOR", legalEntityId: entity.id },
      // The assignee also holds Verifier — and must still never verify their own task.
      { userId: hr.id, role: "VERIFIER", legalEntityId: entity.id },
      { userId: hrExec.id, role: "HR_EXECUTIVE", legalEntityId: entity.id },
      { userId: recruiter.id, role: "RECRUITER", legalEntityId: entity.id },
      { userId: deptHead.id, role: "DEPARTMENT_HEAD", legalEntityId: entity.id },
      { userId: posh.id, role: "POSH_COMMITTEE", legalEntityId: entity.id },
      // Management, but of another company.
      { userId: otherMgmt.id, role: "MANAGEMENT", legalEntityId: ids.otherEntity },
    ],
  });
  ids.category = (await prisma.hrTaskCategory.create({ data: { key: `hrops-test-${U}`, name: `Test ${U}` } })).id;
  await prisma.hrOpsFlag.upsert({ where: { key: "tasks" }, create: { key: "tasks", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.$disconnect();
});

describe("HR-ops tasks through the server actions", () => {
  it("AC 1: management assigns a task and HR is notified (title + link only)", async () => {
    as(ids.md, "ADMIN");
    const r = await createHrTask({
      title: `Collect joining documents ${U}`, categoryId: ids.category, legalEntityId: ids.entity, assigneeEmployeeId: ids.hrEmp,
      priority: "HIGH", dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    });
    expect(r.success).toBe(true);
    if (!r.success || "duplicates" in r.data) throw new Error("not created");
    ids.task = r.data.id;
    expect(r.data.assigneeNotified).toBe(true);
    const n = await prisma.notification.findFirst({ where: { userId: ids.hrUser, actionUrl: `/hr-ops/tasks/${ids.task}` } });
    expect(n).not.toBeNull();
    expect(n!.title).toContain(r.data.code);
    expect(n!.message).not.toContain("joining documents");
  }, T);

  it("a task needs only what, who and when: no category = General (added if missing), no company = the person's own", async () => {
    as(ids.md, "ADMIN");
    const r = await createHrTask({
      title: `Hire a telecaller ${U}`, assigneeEmployeeId: ids.hrEmp, priority: "CRITICAL", dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    });
    expect(r.success).toBe(true);
    if (!r.success || "duplicates" in r.data) throw new Error("not created");
    const t = await prisma.hrTask.findUniqueOrThrow({ where: { id: r.data.id }, select: { legalEntityId: true, category: { select: { key: true } }, assignee: { select: { legalEntityId: true } } } });
    expect(t.category.key).toBe("general");
    expect(t.legalEntityId).toBe(t.assignee.legalEntityId);
  });

  it("warns about a likely duplicate before creating it", async () => {
    as(ids.md, "ADMIN");
    const r = await createHrTask({
      title: `Collect joining documents ${U}`, categoryId: ids.category, legalEntityId: ids.entity, assigneeEmployeeId: ids.hrEmp,
      priority: "HIGH", dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    });
    expect(r.success && "duplicates" in r.data && r.data.duplicates[0].id).toBe(ids.task);
  }, T);

  it("AC 14: an unrelated employee can neither see nor change the task", async () => {
    as(ids.outsider);
    expect((await getHrTask(ids.task)).success).toBe(false);
    expect((await changeHrTaskStatus(ids.task, { to: "ACKNOWLEDGED" })).success).toBe(false);
    const list = await listHrTasks();
    expect(list.success && list.data.rows.some((t) => t.id === ids.task)).toBe(false);
    // Assigning needs a grant.
    const r = await createHrTask({ title: "Sneaky", categoryId: ids.category, legalEntityId: ids.entity, assigneeEmployeeId: ids.hrEmp, priority: "LOW", dueAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(r.success).toBe(false);
  }, T);

  it("AC 14: every role without a claim on this task is refused by every action", async () => {
    as(ids.hrUser, "HR_MANAGER");
    expect((await changeHrTaskStatus(ids.task, { to: "ACKNOWLEDGED" })).success).toBe(true);
    expect((await changeHrTaskStatus(ids.task, { to: "IN_PROGRESS" })).success).toBe(true);
    const ev = await addHrTaskEvidence(ids.task, [{ fileName: "proof.pdf", mimeType: "application/pdf", data: PDF }]);
    expect(ev.success, !ev.success ? ev.error : "").toBe(true);
    ids.attachment = (await prisma.hrTaskAttachment.findFirstOrThrow({ where: { taskId: ids.task } })).id;
    // HTML dressed as a PDF is refused (stored-XSS guard).
    const html = `data:application/pdf;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`;
    expect((await addHrTaskEvidence(ids.task, [{ fileName: "x.pdf", mimeType: "application/pdf", data: html }])).success).toBe(false);

    for (const [who, uid] of [["outsider", ids.outsider], ["HR executive", ids.hrExec], ["recruiter", ids.recruiter], ["department head", ids.deptHead], ["POSH committee", ids.posh], ["other-company management", ids.otherMgmt]] as const) {
      as(uid);
      expect((await getHrTask(ids.task)).success, `${who}: getHrTask`).toBe(false);
      const list = await listHrTasks();
      expect(list.success && list.data.rows.some((t) => t.id === ids.task), `${who}: list`).toBe(false);
      expect((await changeHrTaskStatus(ids.task, { to: "CANCELLED", note: "not mine to cancel" })).success, `${who}: status`).toBe(false);
      expect((await getHrTaskAttachment(ids.attachment)).success, `${who}: attachment`).toBe(false);
      expect((await addHrTaskComment(ids.task, "hello")).success, `${who}: comment`).toBe(false);
      expect((await reassignHrTask(ids.task, { assigneeEmployeeId: ids.outsiderEmp, reason: "take it" })).success, `${who}: reassign`).toBe(false);
      expect((await requestHrTaskExtension(ids.task, { newDueAt: new Date(Date.now() + 9 * 86_400_000).toISOString(), reason: "I want more time please" })).success, `${who}: extension`).toBe(false);
      expect((await setHrOpsFlag("tasks", false)).success, `${who}: flag`).toBe(false);
      expect((await grantHrOpsRole({ userId: uid, role: "MANAGEMENT" })).success, `${who}: self-grant`).toBe(false);
      expect((await saveHrTaskCategory({ name: "Sneaky auto", autoVerify: true, evidenceRequired: false, isActive: true })).success, `${who}: category`).toBe(false);
    }
    // Other-company management cannot assign here, nor list this company's people.
    as(ids.otherMgmt);
    const opts = await getHrTaskFormOptions();
    expect(opts.success && opts.data.employees.some((e) => e.id === ids.hrEmp)).toBe(false);
    expect((await createHrTask({ title: "Cross-company", categoryId: ids.category, legalEntityId: ids.entity, assigneeEmployeeId: ids.hrEmp, priority: "LOW", dueAt: new Date(Date.now() + 86_400_000).toISOString() })).success).toBe(false);
  }, T);

  it("AC 14: the assignee's reporting manager sees the task but cannot act on it", async () => {
    as(ids.manager);
    const t = await getHrTask(ids.task);
    expect(t.success).toBe(true);
    if (t.success) expect(t.data.can.next).toEqual([]);
    expect((await changeHrTaskStatus(ids.task, { to: "CANCELLED", note: "manager tries" })).success).toBe(false);
    expect((await getHrTaskAttachment(ids.attachment)).success).toBe(true);
  }, T);

  it("every task action is refused while the module is switched off", async () => {
    await prisma.hrOpsFlag.update({ where: { key: "tasks" }, data: { enabled: false } });
    as(ids.md, "ADMIN");
    expect((await listHrTasks()).success).toBe(false);
    expect((await getHrTask(ids.task)).success).toBe(false);
    expect((await changeHrTaskStatus(ids.task, { to: "CANCELLED", note: "while off" })).success).toBe(false);
    await prisma.hrOpsFlag.update({ where: { key: "tasks" }, data: { enabled: true } });
  }, T);

  it("AC 14: an auditor reads but cannot change", async () => {
    as(ids.auditor, "AUDITOR");
    const t = await getHrTask(ids.task);
    expect(t.success && t.data.can.readOnly).toBe(true);
    expect((await changeHrTaskStatus(ids.task, { to: "CANCELLED", note: "auditor tries" })).success).toBe(false);
  }, T);

  it("deadline moves only through an approved request; the original stays", async () => {
    as(ids.hrUser, "HR_MANAGER");
    const before = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.task } });
    const newDue = new Date(before.currentDueAt.getTime() + 86_400_000);
    const req = await requestHrTaskExtension(ids.task, { newDueAt: newDue.toISOString(), reason: "Waiting on the candidate's relieving letter" });
    expect(req.success).toBe(true);
    if (!req.success) return;
    // The assignee can't approve it.
    expect((await decideHrTaskExtension(req.data.id, { approve: true })).success).toBe(false);
    as(ids.md, "ADMIN");
    expect((await decideHrTaskExtension(req.data.id, { approve: true })).success).toBe(true);
    const after = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.task } });
    expect(after.currentDueAt.getTime()).toBe(newDue.getTime());
    expect(after.originalDueAt.getTime()).toBe(before.originalDueAt.getTime());
    expect(after.extensionCount).toBe(1);
  }, T);

  it("AC 8: the assignee can't verify their own task; the verifier completes; management reopens with a reason", async () => {
    as(ids.hrUser, "HR_MANAGER");
    const r = await changeHrTaskStatus(ids.task, { to: "SUBMITTED" });
    expect(r.success, !r.success ? r.error : "").toBe(true);
    expect((await changeHrTaskStatus(ids.task, { to: "COMPLETED" })).success).toBe(false);
    // A Verifier is named for this company, so management does not verify (D189).
    as(ids.md, "ADMIN");
    expect((await changeHrTaskStatus(ids.task, { to: "COMPLETED" })).success).toBe(false);
    const mdQueue = await getApprovalCentre();
    expect(mdQueue.success && mdQueue.data.items.some((i) => i.kind === "Verification" && i.taskId === ids.task)).toBe(false);
    // The verifier was told on submit; the assignee (also a Verifier) was not.
    expect(await prisma.notification.count({ where: { userId: ids.verifier, actionUrl: `/hr-ops/tasks/${ids.task}`, title: { startsWith: "Task waiting for verification" } } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: ids.md, actionUrl: `/hr-ops/tasks/${ids.task}`, title: { startsWith: "Task waiting for verification" } } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: ids.hrUser, actionUrl: `/hr-ops/tasks/${ids.task}`, title: { startsWith: "Task waiting for verification" } } })).toBe(0);

    as(ids.verifier, "ADMIN");
    const vq = await getApprovalCentre();
    expect(vq.success && vq.data.items.some((i) => i.kind === "Verification" && i.taskId === ids.task)).toBe(true);
    expect((await changeHrTaskStatus(ids.task, { to: "COMPLETED" })).success).toBe(true);
    const done = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.task } });
    expect(done.completedAt).not.toBeNull();
    expect(done.verifiedById).toBe(ids.verifier);

    as(ids.md, "ADMIN");
    expect((await changeHrTaskStatus(ids.task, { to: "REOPENED" })).success).toBe(false); // no reason
    expect((await changeHrTaskStatus(ids.task, { to: "REOPENED", note: "Signed offer letter missing from the file" })).success).toBe(true);
    const reopened = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.task } });
    expect(reopened.status).toBe("REOPENED");
    expect(reopened.completedAt).toBeNull();
    // The completion stays in the append-only history.
    const events = await prisma.hrTaskEvent.findMany({ where: { taskId: ids.task, kind: "STATUS" }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.toStatus)).toEqual(["ACKNOWLEDGED", "IN_PROGRESS", "SUBMITTED", "COMPLETED", "REOPENED"]);
    expect(events.at(-1)!.note).toContain("offer letter");
  }, T);

  it("AC 8: the verifier sends a submission back only with a reason; the submission stays in the history", async () => {
    as(ids.md, "ADMIN");
    const c = await createHrTask({ title: `Statutory challan upload ${U}`, categoryId: ids.category, legalEntityId: ids.entity, assigneeEmployeeId: ids.hrEmp, priority: "MEDIUM", dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    if (!c.success || "duplicates" in c.data) throw new Error("not created");
    ids.task2 = c.data.id;
    as(ids.hrUser, "HR_MANAGER");
    for (const to of ["ACKNOWLEDGED", "IN_PROGRESS", "SUBMITTED"]) expect((await changeHrTaskStatus(ids.task2, { to })).success).toBe(true);
    // HR can't cancel a task management assigned.
    expect((await changeHrTaskStatus(ids.task2, { to: "CANCELLED", note: "I'd rather not" })).success).toBe(false);
    as(ids.verifier, "ADMIN");
    expect((await changeHrTaskStatus(ids.task2, { to: "REOPENED" })).success).toBe(false);
    expect((await changeHrTaskStatus(ids.task2, { to: "REOPENED", note: "Challan is for November, not December" })).success).toBe(true);
    const t = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.task2 } });
    expect(t.submittedAt).toBeNull();
    expect(t.verificationStatus).toBe("REJECTED");
    const submitted = await prisma.hrTaskEvent.count({ where: { taskId: ids.task2, toStatus: "SUBMITTED" } });
    expect(submitted).toBe(1);
  }, T);

  it("D189: with no Verifier for the company, management verifies and is told; the assignee never; a named Verifier takes over", async () => {
    ids.coB = (await prisma.legalEntity.create({ data: { name: `No-verifier Co ${U}`, shortCode: `N${U}` } })).id;
    const mk = (tag: string) => prisma.user.create({ data: { email: `hrops-${tag}-${U}@test.local`, name: `HR-ops ${tag}`, role: "STAFF" } });
    const [mgmtB, hrB, verB] = await Promise.all([mk("mgmtb"), mk("hrb"), mk("verb")]);
    Object.assign(ids, { mgmtB: mgmtB.id, hrB: hrB.id, verB: verB.id });
    ids.hrEmpB = (await prisma.employee.create({ data: { empCode: `HRB-${U}`, firstName: "Bina", lastName: "HR", legalEntityId: ids.coB, userId: hrB.id } })).id;
    ids.otherEmpB = (await prisma.employee.create({ data: { empCode: `OTB-${U}`, firstName: "Omar", lastName: "Other", legalEntityId: ids.coB } })).id;
    await prisma.hrOpsRoleGrant.createMany({
      data: [
        { userId: mgmtB.id, role: "MANAGEMENT", legalEntityId: ids.coB },
        // The assignee holds Management here too, and still never verifies their own task.
        { userId: hrB.id, role: "MANAGEMENT", legalEntityId: ids.coB },
      ],
    });

    as(ids.mgmtB);
    const c = await createHrTask({ title: `Exit file for B ${U}`, categoryId: ids.category, legalEntityId: ids.coB, assigneeEmployeeId: ids.hrEmpB, priority: "MEDIUM", dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    if (!c.success || "duplicates" in c.data) throw new Error(!c.success ? c.error : "duplicate");
    ids.taskB = c.data.id;
    as(ids.hrB);
    for (const to of ["ACKNOWLEDGED", "IN_PROGRESS", "SUBMITTED"]) {
      const r = await changeHrTaskStatus(ids.taskB, { to });
      expect(r.success, !r.success ? r.error : to).toBe(true);
    }
    // The assignee can't verify, though they hold Management for the company.
    expect((await changeHrTaskStatus(ids.taskB, { to: "COMPLETED" })).success).toBe(false);
    const own = await getApprovalCentre();
    expect(own.success && own.data.items.some((i) => i.taskId === ids.taskB)).toBe(false);
    const waitTitle = { startsWith: "Task waiting for verification" };
    expect(await prisma.notification.count({ where: { userId: ids.mgmtB, actionUrl: `/hr-ops/tasks/${ids.taskB}`, title: waitTitle } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: ids.hrB, actionUrl: `/hr-ops/tasks/${ids.taskB}`, title: waitTitle } })).toBe(0);
    // Management of another company is not told.
    expect(await prisma.notification.count({ where: { userId: ids.md, actionUrl: `/hr-ops/tasks/${ids.taskB}`, title: waitTitle } })).toBe(0);

    // Management sees it in the approval centre, with working controls; send back needs a reason.
    as(ids.mgmtB);
    const q = await getApprovalCentre();
    expect(q.success && q.data.items.some((i) => i.kind === "Verification" && i.taskId === ids.taskB)).toBe(true);
    const page = await getHrTask(ids.taskB);
    if (!page.success) throw new Error(page.error);
    expect(page.data.checkedBy).toBe("MANAGEMENT");
    expect(page.data.can.next).toEqual(expect.arrayContaining(["COMPLETED", "REOPENED"]));
    expect((await changeHrTaskStatus(ids.taskB, { to: "REOPENED" })).success).toBe(false);
    expect((await changeHrTaskStatus(ids.taskB, { to: "REOPENED", note: "The exit interview notes are missing" })).success).toBe(true);
    let row = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.taskB } });
    expect(row.verificationStatus).toBe("REJECTED");
    expect(row.verifiedById).toBe(ids.mgmtB);

    // Resubmitted; a Verifier is then named for the company and takes over at once.
    as(ids.hrB);
    for (const to of ["IN_PROGRESS", "SUBMITTED"]) expect((await changeHrTaskStatus(ids.taskB, { to })).success).toBe(true);
    await prisma.hrOpsRoleGrant.create({ data: { userId: ids.verB, role: "VERIFIER", legalEntityId: ids.coB } });
    as(ids.mgmtB);
    const after = await getHrTask(ids.taskB);
    expect(after.success && after.data.checkedBy).toBe("VERIFIER");
    expect(after.success && after.data.can.next.includes("COMPLETED")).toBe(false);
    expect((await changeHrTaskStatus(ids.taskB, { to: "COMPLETED" })).success).toBe(false);
    const q2 = await getApprovalCentre();
    expect(q2.success && q2.data.items.some((i) => i.taskId === ids.taskB)).toBe(false);
    as(ids.verB);
    const vq = await getApprovalCentre();
    expect(vq.success && vq.data.items.some((i) => i.kind === "Verification" && i.taskId === ids.taskB)).toBe(true);
    expect((await changeHrTaskStatus(ids.taskB, { to: "COMPLETED" })).success).toBe(true);
    row = await prisma.hrTask.findUniqueOrThrow({ where: { id: ids.taskB } });
    expect(row.status).toBe("COMPLETED");
    expect(row.verifiedById).toBe(ids.verB);
  }, T);

  it("JA 6: the 'reassigned to someone else' notice links to the task list, not a task they can no longer open", async () => {
    as(ids.mgmtB);
    const c = await createHrTask({ title: `Reassign me ${U}`, categoryId: ids.category, legalEntityId: ids.coB, assigneeEmployeeId: ids.hrEmpB, priority: "LOW", dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString() });
    if (!c.success || "duplicates" in c.data) throw new Error(!c.success ? c.error : "duplicate");
    const r = await reassignHrTask(c.data.id, { assigneeEmployeeId: ids.otherEmpB, reason: "Bina is on leave" });
    expect(r.success, !r.success ? r.error : "").toBe(true);
    const n = await prisma.notification.findFirst({ where: { userId: ids.hrB, title: `Task reassigned to someone else: ${c.data.code}` } });
    expect(n?.actionUrl).toBe("/hr-ops/tasks");
  }, T);
});
