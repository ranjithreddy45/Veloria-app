"use server";

// ============================================================
// The HR "Today" page (release 2, SIMPLE_HR_BRIEF §2): one list of what this
// person must do today — their HR tasks, daily checks, daily report and
// hiring steps — plus "To decide", "Needs your attention" (management),
// "Waiting on others" and "Done today". Assembled from the existing loaders
// (each checks its own access and switch); the few reads made here go through
// the same access rules (taskAccess, mayVerifyTask). Behind the `simple_home`
// switch. Every export is async.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { holdsAnywhere, taskAccess } from "@/lib/hr-ops/access";
import { istDayKey, istTime } from "@/lib/hr-ops/calendar";
import { canSeeHrDashboard } from "@/lib/hr-ops/dashboards";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { crmAccessFrom, refLink } from "@/lib/hr-ops/scorecard-links";
import { ASSIGNEE_CLOCK_STATUSES, OPEN_STATUSES, isOverdue, type HrTaskStatus } from "@/lib/hr-ops/task-machine";
import { mayVerifyTask, taskVerifiers } from "@/lib/hr-ops/task-verifier";
import { getHrOpsContext, isHrOpsFlagOn, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { listMyDecisions } from "@/lib/hr-ops/server/decisions";
import { loadVerifyGrants } from "@/lib/hr-ops/server/task-verifiers";
import {
  attentionWhen,
  checkRows,
  countNeedsYou,
  decisionRow,
  doneLines,
  eodRow,
  firstNameOf,
  greetingFor,
  hiringRows,
  sortRows,
  taskRow,
  waitingRow,
  type TodayAttention,
  type TodayData,
  type TodayDecision,
  type TodayDoneTaskInput,
  type TodayModules,
  type TodayRow,
} from "@/lib/hr-ops/today";
import { listMyOpenHrTasks } from "./hr-ops-followup.actions";
import { getMyChecklist, getMyHrOpsToday } from "./hr-ops-checklist.actions";
import { getMyRecruitmentPart } from "./hr-ops-recruitment.actions";
import { getAttentionPanel } from "./hr-ops-dashboard.actions";

type Result<T> = { success: true; data: T } | { success: false; error: string; code?: "OFF" | "NO_MODULES" | "SIGNED_OUT" };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });

const DECISIONS_ON_TODAY = 5;
const ATTENTION_ON_TODAY = 3;

async function start(): Promise<Result<{ ctx: HrOpsContext; modules: TodayModules; dashboards: boolean }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return { success: false, error: "Not signed in.", code: "SIGNED_OUT" };
  const [simple, tasks, checklists, eod, recruitment, dashboards] = await Promise.all([
    isHrOpsFlagOn("simple_home"),
    isHrOpsFlagOn("tasks"),
    isHrOpsFlagOn("checklists"),
    isHrOpsFlagOn("eod"),
    isHrOpsFlagOn("recruitment"),
    isHrOpsFlagOn("dashboards"),
  ]);
  if (!simple) return { success: false, error: "The Today page is switched off.", code: "OFF" };
  if (!tasks && !checklists && !eod && !recruitment) return { success: false, error: "No HR module is switched on yet.", code: "NO_MODULES" };
  await ensureHrOpsGuards(prisma);
  return ok({ ctx, modules: { tasks, checklists, eod, recruitment }, dashboards });
}

/** Run one section; a failure leaves the section out with a plain note instead of breaking the page. */
async function section<T>(problems: string[], what: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    console.error("[HR_OPS_TODAY]", what, e);
    problems.push(`Couldn't load ${what}. Try again in a moment.`);
    return null;
  }
}

/** Everything the Today page shows for the signed-in person. */
export async function getHrToday(): Promise<Result<TodayData>> {
  const s = await start();
  if (!s.success) return s;
  const { ctx, modules, dashboards } = s.data;
  const { viewer } = ctx;
  const now = new Date();
  const todayStart = istTime(istDayKey(now), "00:00");
  const isManagement = holdsAnywhere(viewer, ["CEO", "MANAGEMENT"]);
  const problems: string[] = [];

  const [myTasks, checklist, hrToday, part, decisions, attention, waitingTasks, doneTasks] = await Promise.all([
    // My open HR tasks, with whether a reason for delay is due (the same loader My Work uses).
    modules.tasks ? section(problems, "your tasks", () => listMyOpenHrTasks()) : null,
    modules.checklists ? section(problems, "your daily checks", async () => {
      const r = await getMyChecklist();
      if (!r.success) throw new Error(r.error);
      return r.data;
    }) : null,
    // The daily report: due today, sent or not (checks the writer roles and calendar).
    modules.eod ? section(problems, "your daily report", () => getMyHrOpsToday()) : null,
    modules.recruitment ? section(problems, "your hiring tasks", async () => {
      const r = await getMyRecruitmentPart();
      if (!r.success) throw new Error(r.error);
      return r.data;
    }) : null,
    section(problems, "what is waiting for your decision", async () => {
      // One read: the count is defined as the full list's length (countMyDecisions), so take both from it.
      const all = await listMyDecisions(viewer);
      return { count: all.length, items: all.slice(0, DECISIONS_ON_TODAY) };
    }),
    isManagement && dashboards ? section(problems, "what needs your attention", async () => {
      const [r, session] = await Promise.all([getAttentionPanel({}), auth()]);
      if (!r.success) throw new Error(r.error);
      // A record link into a CRM page is built only when that page opens for this person.
      return { panel: r.data.panel, crm: crmAccessFrom(session) };
    }) : null,
    modules.tasks ? section(problems, "tasks waiting on others", () => loadWaiting(ctx, now)) : null,
    modules.tasks && viewer.employeeId
      ? section(problems, "what you finished today", () =>
          prisma.hrTask.findMany({
            where: {
              assigneeEmployeeId: viewer.employeeId!,
              OR: [{ status: "COMPLETED", completedAt: { gte: todayStart } }, { status: "SUBMITTED", submittedAt: { gte: todayStart } }],
            },
            orderBy: { updatedAt: "desc" },
            take: 20,
            select: { title: true, status: true },
          }),
        )
      : null,
  ]);

  // ---- Do today
  const rows: TodayRow[] = [];
  if (myTasks?.length) {
    // What the button may do in place: proof attached? does the category check itself?
    const extra = await section(problems, "your tasks", () =>
      prisma.hrTask.findMany({
        where: { id: { in: myTasks.map((t) => t.id) } },
        select: { id: true, evidenceRequired: true, category: { select: { autoVerify: true } }, _count: { select: { attachments: true } } },
      }),
    );
    const byId = new Map((extra ?? []).map((x) => [x.id, x]));
    for (const t of myTasks) {
      const x = byId.get(t.id);
      const row = taskRow(
        {
          id: t.id, title: t.title, status: t.status as HrTaskStatus, priority: t.priority, currentDueAt: t.currentDueAt, overdue: t.overdue,
          explanationDue: t.explanationDue, evidenceMissing: !!x && x.evidenceRequired && x._count.attachments === 0, autoVerify: !!x?.category.autoVerify,
        },
        now,
      );
      if (row) rows.push(row);
    }
  }
  const checks = checklist ? checkRows(checklist.items, checklist.missedDays, now) : null;
  if (checks) rows.push(...checks.rows);
  const eod = eodRow(hrToday?.eod ?? null, now);
  if (eod.row) rows.push(eod.row);
  if (part) rows.push(...hiringRows(part, now));
  const doToday = sortRows(rows);

  // ---- To decide: always for management (a quiet "nothing waiting"), otherwise only when something waits.
  const decisionView: TodayData["decisions"] =
    decisions && (isManagement || decisions.count > 0)
      ? { count: decisions.count, items: decisions.items.slice(0, DECISIONS_ON_TODAY).map((d): TodayDecision => decisionRow(d, now)) }
      : null;

  const attentionView: TodayData["attention"] = attention
    ? {
        total: attention.panel.items.length,
        message: attention.panel.message,
        items: attention.panel.items.slice(0, ATTENTION_ON_TODAY).map((i): TodayAttention => ({
          id: i.id,
          title: i.title,
          impact: i.impact,
          when: attentionWhen(i.ageLabel),
          href: (i.refs[0] && refLink(i.refs[0], attention.crm)) || "/hr-ops/attention",
        })),
      }
    : null;

  const done = doneLines({ tasks: (doneTasks ?? []) as TodayDoneTaskInput[], checksTicked: checks?.doneToday ?? 0, dailyAllDone: checks?.dailyAllDone ?? null, eod: eod.done });

  return ok({
    firstName: firstNameOf(ctx.userName),
    greeting: greetingFor(now),
    needsYouCount: countNeedsYou(doToday) + (decisionView?.count ?? 0),
    isManagement,
    // The same display rule as the task list's "New task" button; createHrTask checks the company.
    canAssign: modules.tasks && holdsAnywhere(viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]),
    canSeeNumbers: dashboards && canSeeHrDashboard(viewer),
    modules,
    doToday,
    decisions: decisionView,
    attention: attentionView,
    waiting: waitingTasks ?? [],
    done,
    problems: Array.from(new Set(problems)),
  });
}

/**
 * Tasks I gave that aren't done yet, and my own tasks sent for checking. A
 * task I gave that is waiting for my own check is left out: it is in "To decide".
 */
async function loadWaiting(ctx: HrOpsContext, now: Date): Promise<TodayRow[]> {
  const { viewer, userId } = ctx;
  const found = await prisma.hrTask.findMany({
    where: {
      OR: [
        { assignedById: userId, status: { in: [...OPEN_STATUSES] }, ...(viewer.employeeId ? { assigneeEmployeeId: { not: viewer.employeeId } } : {}) },
        ...(viewer.employeeId ? [{ assigneeEmployeeId: viewer.employeeId, status: "SUBMITTED" as const }] : []),
      ],
    },
    orderBy: { currentDueAt: "asc" },
    take: 100,
    select: {
      id: true, title: true, status: true, currentDueAt: true, submittedAt: true, assignedById: true, assigneeEmployeeId: true,
      legalEntityId: true, departmentId: true, location: true, assignee: { select: { firstName: true, userId: true } },
    },
  });
  const visible = found.filter((t) => taskAccess(viewer, t).canView);
  const needCheck = visible.filter((t) => t.status === "SUBMITTED" && t.assigneeEmployeeId !== viewer.employeeId);
  const grants = needCheck.length ? await loadVerifyGrants() : null;
  const mineToCheck = new Set(
    needCheck
      .filter((t) => {
        const target = { ...t, assigneeUserId: t.assignee.userId };
        return grants && mayVerifyTask(viewer, target, taskVerifiers(grants, target));
      })
      .map((t) => t.id),
  );
  return visible
    .filter((t) => !mineToCheck.has(t.id))
    .map((t) =>
      waitingRow(
        {
          id: t.id, title: t.title, status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt.toISOString(), submittedAt: t.submittedAt?.toISOString() ?? null,
          overdue: (ASSIGNEE_CLOCK_STATUSES as readonly string[]).includes(t.status) && isOverdue({ status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt }, now),
          gaveIt: t.assigneeEmployeeId !== viewer.employeeId, assigneeFirstName: t.assignee.firstName || "them",
        },
        now,
      ),
    )
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.sortAt - b.sortAt);
}
