// HR-ops Phase 6 (dashboards and reports) against a real Postgres.
// AC 17: every dashboard number opens exactly the records it counted — every
// id exists in its table, the overdue figure equals an independent query, and
// the drill-down returns the same ids as the number for every drillable figure.
// AC 13: every report reconciles to its records (tables agree with figures,
// every figure's ids exist), and a scheduled run's stored digest equals a
// recomputation from the same "as of".
// Role visibility (spec 2.1): a grievance is never shown to the person it is
// about, POSH only to the Internal Committee, codes only (no summary text);
// auditors are read-only; a department head sees candidate counts but not the
// candidates; a person with no HR role sees only their own view.
// Scheduler: two concurrent runs and a third make one run and one delivery
// per recipient and channel; email is logged (sandboxed) outside production;
// runs are append-only and schedules are never deleted.
// Synthetic data only. *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { prisma } from "@/lib/prisma";
import { installHrOpsGuards } from "./db-guards";
import { drillHref, type MetricValue } from "./dashboards";
import { rangeOf } from "./dashboard-query";
import { REPORTS, reconcileReport, runDigest, type ReportKey } from "./reports";
import type { Ref } from "./scorecard";
import { OPEN_STATUSES } from "./task-machine";
import { drainDeliveries } from "./server/engine-runner";
import { buildReportFor, runReportSchedules, systemViewer } from "./server/report-jobs";
import { getAttentionPanel, getHrDashboard, getIndividualView, getMetricRecords, getRecruitmentDashboard } from "@/actions/hr-ops-dashboard.actions";
import { getReport, getReportCsv, listRecruitmentCosts, recordRecruitmentCost, reverseRecruitmentCost } from "@/actions/hr-ops-reports.actions";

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
const T = 120_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const ids = { entity: "", code: "", dept: "", ceo: "", mgmt: "", auditor: "", dh: "", staff: "", ceoEmp: "", staffEmp: "", cat: "", g1: "", g2: "", g3: "", schedule: "" };
const tasks: Record<string, string> = {};
const as = (userId: string) => {
  session.user = { id: userId, role: "HR_MANAGER", name: "Test" };
};
const filter = () => ({ company: ids.entity });
const SECRET = `Synthetic grievance wording ${U}`;

type Delegate = { findUnique: (a: { where: { id: string } }) => Promise<unknown> };
const delegates = prisma as unknown as Record<string, Delegate | undefined>;
/** Every ref that names a table must exist in it (ids made of two parts, like "employee|day", name no single row). */
async function missingRefs(refs: Ref[]): Promise<string[]> {
  const out: string[] = [];
  for (const r of refs) {
    const d = delegates[r.type[0].toLowerCase() + r.type.slice(1)];
    if (!d?.findUnique || r.id.includes("|")) continue;
    if (!(await d.findUnique({ where: { id: r.id } }))) out.push(`${r.type}:${r.id}`);
  }
  return out;
}
const idsOf = (refs: Ref[]) => refs.map((r) => `${r.type}:${r.id}`).sort();

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  ids.code = `D${U}`;
  ids.entity = (await prisma.legalEntity.create({ data: { name: `Dash Co ${U}`, shortCode: ids.code } })).id;
  ids.dept = (await prisma.department.create({ data: { name: `Dash Dept ${U}` } })).id;
  const users = await Promise.all(["ceo", "mgmt", "auditor", "dh", "staff"].map((t) => prisma.user.create({ data: { email: `dash-${t}-${U}@test.local`, name: `Dash ${t}`, role: "HR_MANAGER" } })));
  [ids.ceo, ids.mgmt, ids.auditor, ids.dh, ids.staff] = users.map((u) => u.id);
  ids.ceoEmp = (await prisma.employee.create({ data: { empCode: `DC-${U}`, firstName: "Chitra", lastName: "Chief", legalEntityId: ids.entity, userId: ids.ceo } })).id;
  ids.staffEmp = (await prisma.employee.create({ data: { empCode: `DS-${U}`, firstName: "Sana", lastName: "Staff", legalEntityId: ids.entity, departmentId: ids.dept, userId: ids.staff } })).id;
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: ids.ceo, role: "CEO", legalEntityId: ids.entity },
      { userId: ids.mgmt, role: "MANAGEMENT", legalEntityId: ids.entity },
      { userId: ids.mgmt, role: "POSH_COMMITTEE", legalEntityId: ids.entity },
      { userId: ids.auditor, role: "AUDITOR", legalEntityId: ids.entity },
      { userId: ids.dh, role: "DEPARTMENT_HEAD", legalEntityId: ids.entity, departmentId: ids.dept },
    ],
  });
  for (const key of ["dashboards", "reports"]) await prisma.hrOpsFlag.upsert({ where: { key }, create: { key, enabled: true }, update: { enabled: true } });

  ids.cat = (await prisma.hrTaskCategory.create({ data: { key: `dash-${U}`, name: `Dash ${U}` } })).id;
  const base = { categoryId: ids.cat, legalEntityId: ids.entity, departmentId: ids.dept, assignedById: ids.ceo, assigneeEmployeeId: ids.staffEmp };
  const now = Date.now();
  const mk = async (k: string, d: { priority?: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"; status?: "ASSIGNED" | "IN_PROGRESS" | "SUBMITTED" | "BLOCKED"; dueIn: number }) => {
    const due = new Date(now + d.dueIn);
    tasks[k] = (await prisma.hrTask.create({ data: { ...base, code: `HR-D${k}${U}`, title: `Dash ${k}`, priority: d.priority ?? "MEDIUM", status: d.status ?? "ASSIGNED", originalDueAt: due, currentDueAt: due } })).id;
  };
  await mk("O1", { priority: "CRITICAL", status: "IN_PROGRESS", dueIn: -2 * HOUR });
  await mk("O2", { priority: "HIGH", dueIn: -DAY });
  await mk("SUB", { status: "SUBMITTED", dueIn: -HOUR });
  await mk("BLK", { status: "BLOCKED", dueIn: 3 * DAY });
  await mk("FUT", { dueIn: 3 * DAY });

  const g = (type: "GENERAL" | "POSH", about: string) =>
    prisma.hrGrievance.create({ data: { legalEntityId: ids.entity, type, aboutEmployeeId: about, summary: SECRET, dueAt: new Date(now - DAY), raisedAt: new Date(now - 10 * DAY), recordedById: ids.mgmt } });
  ids.g1 = (await g("GENERAL", ids.ceoEmp)).id;
  ids.g2 = (await g("GENERAL", ids.staffEmp)).id;
  ids.g3 = (await g("POSH", ids.staffEmp)).id;

  await prisma.recCandidate.create({ data: { entityId: ids.code, firstName: "Kiran", lastName: `Cand${U}`, source: "Job board" } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  session.user = null;
  await prisma.$disconnect();
});

describe("HR-ops dashboards: every number opens exactly its records (AC 17, real DB)", () => {
  it(
    "the HR dashboard's ids all exist, overdue equals an independent query, and every drill-down returns the same ids",
    async () => {
      as(ids.ceo);
      const res = await getHrDashboard(filter());
      expect(res.success).toBe(true);
      if (!res.success) return;
      const all: MetricValue[] = [...res.data.model.headline, ...res.data.model.detail];
      expect(all.length).toBeGreaterThan(5);
      expect(await missingRefs(all.flatMap((m) => [...m.refs, ...(m.previous?.refs ?? [])]))).toEqual([]);

      const overdue = all.find((m) => m.key === "tasks_overdue")!;
      const sql = await prisma.hrTask.findMany({
        where: { legalEntityId: ids.entity, status: { in: OPEN_STATUSES.filter((s) => s !== "SUBMITTED") }, currentDueAt: { lt: new Date() } },
        select: { id: true },
      });
      expect(idsOf(overdue.refs)).toEqual(sql.map((t) => `HrTask:${t.id}`).sort());
      expect(idsOf(overdue.refs)).toEqual([`HrTask:${tasks.O1}`, `HrTask:${tasks.O2}`].sort());
      expect(overdue.value).toBe(2);

      const f = res.data.model.filter;
      for (const m of all.filter((x) => x.drillable)) {
        const d = await getMetricRecords(drillHref({ metric: m.key, filter: f }));
        expect(d.success, m.key).toBe(true);
        if (!d.success) continue;
        expect(idsOf(d.data.records!.map((r) => r.ref)), m.key).toEqual(idsOf(m.refs));
        if (m.previous) {
          const p = await getMetricRecords(drillHref({ metric: m.key, filter: f, previous: true }));
          expect(p.success && idsOf(p.data.records!.map((r) => r.ref)), `${m.key} previous`).toEqual(idsOf(m.previous.refs));
        }
      }
    },
    T,
  );

  it(
    "the recruitment dashboard's ids exist; a department head sees the candidate count but not the candidates",
    async () => {
      as(ids.ceo);
      const res = await getRecruitmentDashboard(filter());
      expect(res.success).toBe(true);
      if (!res.success) return;
      const all = [...res.data.model.headline, ...res.data.model.detail];
      expect(await missingRefs(all.flatMap((m) => m.refs))).toEqual([]);
      const sourced = all.find((m) => m.key === "rec_candidates_sourced");
      if (sourced) {
        const d = await getMetricRecords(drillHref({ metric: "rec_candidates_sourced", filter: res.data.model.filter }));
        expect(d.success && d.data.records !== null).toBe(true);
      }

      as(ids.dh);
      const dh = await getMetricRecords(drillHref({ metric: "rec_candidates_sourced", filter: res.data.model.filter }));
      expect(!dh.success || dh.data.records === null).toBe(true);
    },
    T,
  );
});

describe("HR-ops dashboards: role visibility (spec 2.1, real DB)", () => {
  it(
    "a grievance is never shown to the person it is about; POSH only to the committee; codes only; auditors read-only",
    async () => {
      const grievanceIds = async (userId: string) => {
        as(userId);
        const r = await getAttentionPanel(filter());
        expect(r.success).toBe(true);
        if (!r.success) return { ids: [] as string[], json: "", readOnly: false };
        return { ids: r.data.panel.items.flatMap((i) => i.refs).filter((x) => x.type === "HrGrievance").map((x) => x.id).sort(), json: JSON.stringify(r.data.panel), readOnly: r.data.readOnly };
      };
      const ceo = await grievanceIds(ids.ceo);
      expect(ceo.ids).toEqual([ids.g2]); // not the one about them, not POSH
      const mgmt = await grievanceIds(ids.mgmt);
      expect(mgmt.ids).toEqual([ids.g1, ids.g2, ids.g3].sort());
      expect(mgmt.json).not.toContain(SECRET);
      const auditor = await grievanceIds(ids.auditor);
      expect(auditor.readOnly).toBe(true);
      expect(auditor.ids).toEqual([]);

      as(ids.staff);
      expect((await getAttentionPanel(filter())).success).toBe(false);
      expect((await getHrDashboard(filter())).success).toBe(false);
    },
    T,
  );

  it(
    "a person sees their own view and not someone else's",
    async () => {
      as(ids.staff);
      const me = await getIndividualView(null, filter());
      expect(me.success).toBe(true);
      if (me.success) {
        expect(me.data.view.self).toBe(true);
        const od = me.data.view.metrics.find((m) => m.key === "tasks_overdue");
        expect(od && idsOf(od.refs)).toEqual([`HrTask:${tasks.O1}`, `HrTask:${tasks.O2}`].sort());
      }
      expect((await getIndividualView(ids.ceoEmp, filter())).success).toBe(false);
      as(ids.ceo);
      expect((await getIndividualView(ids.staffEmp, filter())).success).toBe(true);
    },
    T,
  );
});

describe("HR-ops reports: every figure reconciles to its records (AC 13, real DB)", () => {
  it(
    "every report reconciles, its ids exist, and its CSV downloads",
    async () => {
      as(ids.ceo);
      for (const def of REPORTS) {
        const r = await getReport(def.key);
        expect(r.success, def.key).toBe(true);
        if (!r.success) continue;
        expect(reconcileReport(r.data), def.key).toEqual([]);
        expect(await missingRefs(Object.values(r.data.metrics).flatMap((m) => m?.refs ?? [])), def.key).toEqual([]);
      }
      const csv = await getReportCsv("daily_pending_overdue");
      expect(csv.success).toBe(true);
      if (csv.success) {
        expect(csv.data.csv.startsWith("\uFEFF")).toBe(true);
        expect(csv.data.csv).not.toContain(SECRET);
      }
      expect(await prisma.hrOpsAuditEvent.count({ where: { entityType: "HrReport", entityId: "daily_pending_overdue", action: "EXPORTED", actorId: ids.ceo } })).toBeGreaterThan(0);
    },
    T,
  );

  it(
    "recruitment costs are append-only: a reversal is the opposite amount, once; only cost roles read them",
    async () => {
      as(ids.ceo);
      const c = await recordRecruitmentCost({ legalEntityId: ids.entity, requisitionId: null, kind: "JOB_BOARD", amount: 1500, incurredOn: new Date().toISOString().slice(0, 10), note: "Synthetic job board fee" });
      expect(c.success).toBe(true);
      if (!c.success) return;
      expect((await reverseRecruitmentCost({ id: c.data.id, note: "Entered twice by mistake" })).success).toBe(true);
      expect((await reverseRecruitmentCost({ id: c.data.id, note: "Entered twice by mistake" })).success).toBe(false);
      await expect(prisma.hrRecruitmentCost.update({ where: { id: c.data.id }, data: { note: "changed" } })).rejects.toThrow(/HROPS_GUARD/);
      const rows = await prisma.hrRecruitmentCost.findMany({ where: { OR: [{ id: c.data.id }, { reversesId: c.data.id }] } });
      expect(rows.reduce((s, r) => s + Number(r.amount), 0)).toBe(0);
      as(ids.dh);
      expect((await listRecruitmentCosts()).success).toBe(false);
    },
    T,
  );
});

describe("HR-ops report scheduler: idempotent, title and link only (real DB)", () => {
  it(
    "concurrent and repeated ticks make one run and one delivery per recipient and channel; the digest recomputes; email is sandboxed",
    async () => {
      const key: ReportKey = "daily_pending_overdue";
      ids.schedule = (
        await prisma.hrReportSchedule.create({
          data: { reportKey: key, legalEntityId: ids.entity, frequency: "DAILY", time: "00:00", workingDaysOnly: false, recipientRoles: ["CEO"], channels: ["IN_APP", "EMAIL"], active: true, createdById: ids.ceo },
        })
      ).id;
      const now = new Date();
      const only = { onlyIds: [ids.schedule] };
      await Promise.all([runReportSchedules(now, only), runReportSchedules(now, only)]);
      await runReportSchedules(new Date(now.getTime() + 60_000), only);

      const runs = await prisma.hrReportRun.findMany({ where: { scheduleId: ids.schedule } });
      expect(runs).toHaveLength(1);
      const run = runs[0];
      expect(run.status).toBe("OK");
      expect(run.recipientUserIds).toContain(ids.ceo);
      expect(run.recipientUserIds).not.toContain(ids.mgmt);

      const rows = await prisma.hrOpsDelivery.findMany({ where: { entityType: "HrReportRun", entityId: run.id } });
      expect(rows).toHaveLength(run.recipientUserIds.length * 2);
      expect(new Set(rows.map((r) => `${r.userId}|${r.channel}`)).size).toBe(rows.length);
      for (const r of rows) {
        expect(r.link).toMatch(new RegExp(`^/hr-ops/reports/${key}\\?range=`));
        expect(r.title).not.toMatch(/\d+ (overdue|task)/i); // a title and a link, never the figures
      }

      // The stored digest equals a recomputation from the same "as of".
      const digest = run.digest as { asOf: string; figures: Record<string, { value: number | null; ids: string[] }> };
      const again = await buildReportFor(systemViewer(ids.entity), key, rangeOf(`${run.rangeKind}:${run.rangeKey}`)!, new Date(digest.asOf));
      expect(again.model).not.toBeNull();
      expect(runDigest(again.model!)).toEqual(digest.figures);
      expect(digest.figures.tasks_overdue?.ids).toEqual([`HrTask:${tasks.O1}`, `HrTask:${tasks.O2}`].sort());

      await drainDeliveries(new Date(), { onlyKeys: rows.map((r) => r.dedupeKey) });
      const after = await prisma.hrOpsDelivery.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
      expect(after.filter((r) => r.channel === "EMAIL").every((r) => r.status === "SANDBOXED")).toBe(true);
      expect(after.filter((r) => r.channel === "IN_APP").every((r) => r.status === "SENT")).toBe(true);

      await expect(prisma.hrReportRun.update({ where: { id: run.id }, data: { status: "FAILED" } })).rejects.toThrow(/HROPS_GUARD/);
      await expect(prisma.hrReportRun.delete({ where: { id: run.id } })).rejects.toThrow(/HROPS_GUARD/);
      await expect(prisma.hrReportSchedule.delete({ where: { id: ids.schedule } })).rejects.toThrow(/HROPS_GUARD/);
    },
    T,
  );
});
