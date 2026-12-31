// ============================================================
// HR-ops engine runner (spec §4, §2.4). One tick, from the 5-minute cron lane:
//   1. evaluate every open task and pending approval against the rules;
//   2. turn intents into keyed deliveries (record + rule + occurrence +
//      recipient + channel) — inserted with skipDuplicates, so a job that runs
//      twice cannot send twice (AC 4, 15);
//   3. drain the outbox: send, hold, sandbox or retry with back-off; give up
//      after the configured attempts and flag it to admins (AC 16).
// Every person-facing message is a title and a link — never task detail.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { reportSystemFailure } from "@/lib/ops-alert";
import { writeInAppNotification } from "@/lib/notify";
import { grantCovers, type HrOpsRole } from "../access";
import { HR_DEFAULT_CALENDAR, isWithinWorkingHours, istDayKey, type WorkCalendar } from "../calendar";
import {
  DEFAULT_RULES,
  escalationRecipients,
  evaluateApproval,
  evaluateTask,
  ESCALATION_LEVELS,
  type EscalationLevel,
  type Intent,
  type Priority,
  type ReminderRule,
  type RuleTrigger,
  type RuleUnit,
} from "../engine";
import { backoffMinutes, decideDelivery, deliveryKey, deliveryModule, type Channel, type DeliveryModule } from "../outbox";
import type { HrTaskStatus } from "../task-machine";
import { taskVerifiers, type HolderGrant } from "../task-verifier";
import { loadEmployeeCalendars, loadUserCalendars } from "./calendars";
import { isHrOpsFlagOn } from "./flags";
import { financeStale } from "@/lib/finance-ops/server/stale";

const APP_URL = () => (process.env.NEXT_PUBLIC_APP_URL || "https://app.theveloriagrand.com").replace(/\/$/, "");
const OPEN: HrTaskStatus[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "REOPENED"];

export interface Message {
  userId: string;
  kind: string;
  ruleKey: string;
  occurrence: string;
  entityType: string;
  entityId: string;
  title: string;
  link: string;
  priority: Priority;
  /** Escalations ignore the person's channel preferences (spec 2.4). */
  isEscalation?: boolean;
}

async function numberSetting(key: string, fallback: number): Promise<number> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key }, select: { value: true } });
  const n = typeof row?.value === "number" ? row.value : Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** The rules, with any spec default that is missing added (never overwriting an edited one). */
export async function loadRules(): Promise<ReminderRule[]> {
  let rows = await prisma.hrOpsReminderRule.findMany();
  if (rows.length < DEFAULT_RULES.length) {
    await prisma.hrOpsReminderRule.createMany({
      data: DEFAULT_RULES.map((r) => ({ key: r.key, label: r.label, trigger: r.trigger, amount: r.amount, unit: r.unit, workingTime: r.workingTime, active: r.active })),
      skipDuplicates: true,
    });
    rows = await prisma.hrOpsReminderRule.findMany();
  }
  return rows.map((r) => ({ key: r.key, trigger: r.trigger as RuleTrigger, amount: r.amount, unit: r.unit as RuleUnit, workingTime: r.workingTime, active: r.active }));
}

const PRIORITY_RANK: Record<string, number> = { CRITICAL: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
/** Kinds that speak to the task's current state — dropped if the task is resolved before they go out. */
const STATE_KINDS = new Set(["REMINDER", "OVERDUE", "EXPLANATION", "ESCALATION", "LEAVE_REASSIGN"]);

/** Outbound email is live only in production, with the server switch set AND the HR-ops "outbound" flag on (spec 0.3). */
export async function outboundLive(): Promise<boolean> {
  return process.env.NODE_ENV === "production" && process.env.HR_OPS_OUTBOUND_LIVE === "1" && (await isHrOpsFlagOn("outbound"));
}

/** Channels for a message: in-app always; email too (sandboxed unless live). WhatsApp waits for an internal number (owner decision 3). */
const CHANNELS: Channel[] = ["IN_APP", "EMAIL"];

/**
 * Queue messages (duplicates by key are ignored). Returns the keys queued.
 * `at` is the evaluation time: a message is due from then, so the drain that
 * follows in the same tick (or notifyNow) can send it at once.
 */
export async function enqueue(messages: Message[], at: Date = new Date()): Promise<string[]> {
  const rows = messages.flatMap((m) =>
    CHANNELS.map((channel) => ({
      dedupeKey: deliveryKey({ entityType: m.entityType, entityId: m.entityId, ruleKey: m.ruleKey, occurrence: m.occurrence, userId: m.userId, channel }),
      userId: m.userId,
      channel,
      priority: m.priority,
      kind: m.isEscalation ? "ESCALATION" : m.kind,
      entityType: m.entityType,
      entityId: m.entityId,
      title: m.title.slice(0, 200),
      link: m.link,
      nextAttemptAt: at,
    })),
  );
  if (rows.length) await prisma.hrOpsDelivery.createMany({ data: rows, skipDuplicates: true });
  return rows.map((r) => r.dedupeKey);
}

async function usersHolding(roles: HrOpsRole[], scope: { legalEntityId: string; departmentId?: string | null; location?: string | null }, grants: { userId: string; role: string; legalEntityId: string | null; departmentId: string | null; location: string | null }[]): Promise<string[]> {
  return Array.from(new Set(grants.filter((g) => roles.includes(g.role as HrOpsRole) && grantCovers({ ...g, role: g.role as HrOpsRole }, scope)).map((g) => g.userId)));
}

// ------------------------------------------------------------
// 1–2. Evaluate and queue
// ------------------------------------------------------------
export async function evaluateAll(now: Date): Promise<{ tasks: number; queued: number }> {
  const rules = await loadRules();
  const approvalHours = await numberSetting("approval.dueHours", 24);
  const [tasks, grants] = await Promise.all([
    prisma.hrTask.findMany({
      where: { status: { in: [...OPEN, "SUBMITTED"] } },
      select: {
        id: true, code: true, status: true, priority: true, assignedAt: true, currentDueAt: true, submittedAt: true,
        legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true,
        assignee: { select: { userId: true, reportingManager: { select: { userId: true } } } },
        exclusions: { select: { startedAt: true, endedAt: true } },
      },
    }),
    prisma.hrOpsRoleGrant.findMany({ where: { revokedAt: null, user: { isActive: true } }, select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true } }),
  ]);
  if (!tasks.length) return { tasks: 0, queued: 0 };

  const explained = await prisma.hrDelayExplanation.findMany({ where: { taskId: { in: tasks.map((t) => t.id) } }, select: { taskId: true, dueAtExplained: true } });
  const explainedKey = new Set(explained.map((e) => `${e.taskId}|${e.dueAtExplained.toISOString()}`));
  const calendars = await loadEmployeeCalendars(tasks.map((t) => t.assigneeEmployeeId), new Date(now.getTime() - 60 * 86_400_000), new Date(now.getTime() + 30 * 86_400_000));
  const priorEscalations = await prisma.hrOpsDelivery.findMany({
    where: { entityType: "HrTask", entityId: { in: tasks.map((t) => t.id) }, kind: "ESCALATION", channel: "IN_APP" },
    select: { entityId: true, dedupeKey: true, userId: true },
  });

  const messages: Message[] = [];
  const today = istDayKey(now);

  const involved = new Map<string, Set<string>>(); // userId → overdue task codes they hold or were escalated on
  const addInvolved = (u: string | null | undefined, code: string) => { if (u) involved.set(u, (involved.get(u) ?? new Set()).add(code)); };
  for (const t of tasks) {
   try {
    const cal = calendars.get(t.assigneeEmployeeId) ?? HR_DEFAULT_CALENDAR;
    const assigneeUser = t.assignee.userId;
    const link = `/hr-ops/tasks/${t.id}`;
    const base = { entityType: "HrTask", entityId: t.id, link };

    if (t.status === "SUBMITTED") {
      // Verification has its own clock; it never counts against HR (spec 3.2).
      if (!t.submittedAt) continue;
      const dueAt = new Date(t.submittedAt.getTime() + approvalHours * 3_600_000);
      const verdict = evaluateApproval({ dueAt }, rules, { now, calendar: HR_DEFAULT_CALENDAR });
      // Same rule as the task page and the approval centre (task-verifier.ts, D189):
      // a covering Verifier, else CEO/Management, never the assignee.
      const who = taskVerifiers(grants as HolderGrant[], { legalEntityId: t.legalEntityId, departmentId: t.departmentId, location: t.location, assigneeUserId: assigneeUser });
      const occ = t.submittedAt.toISOString();
      if (who.by === "NOBODY") {
        // Not even management covers it: tell every CEO/Management holder once per submission (D11).
        for (const u of (await usersHolding(["MANAGEMENT", "CEO"], t, grants)).filter((x) => x !== assigneeUser)) {
          messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "no-verifier", occurrence: occ, priority: "HIGH", title: `${t.code}: nobody can check this task` });
        }
      } else if (verdict.remind) {
        const title = who.by === "VERIFIER" ? `${t.code} waiting for your verification` : `${t.code} waiting for your check (no Verifier named)`;
        for (const u of who.userIds) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "approval-due", occurrence: occ, priority: "HIGH", title });
      }
      if (verdict.escalate) {
        for (const u of await usersHolding(["CEO"], t, grants)) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "approval-escalate", occurrence: occ, priority: "CRITICAL", title: `${t.code}: verification overdue`, isEscalation: true });
      }
      continue;
    }

    const intents: Intent[] = evaluateTask(
      { code: t.code, status: t.status as HrTaskStatus, priority: t.priority, assignedAt: t.assignedAt, currentDueAt: t.currentDueAt },
      rules,
      { now, calendar: cal, exclusions: t.exclusions, explanationGiven: explainedKey.has(`${t.id}|${t.currentDueAt.toISOString()}`) },
    );
    for (const i of intents) {
      if (i.kind === "DAILY") {
        addInvolved(assigneeUser, t.code);
        // Everyone this task was escalated to follows it in their summary too.
        for (const d of priorEscalations.filter((x) => x.entityId === t.id && x.dedupeKey.includes(`|${t.currentDueAt.toISOString()}|`))) addInvolved(d.userId, t.code);
        continue;
      }
      if (i.kind === "LEAVE_REASSIGN") {
        const mgr = t.assignee.reportingManager?.userId;
        const to = mgr ? [mgr] : await usersHolding(["MANAGEMENT", "CEO"], t, grants);
        for (const u of to) messages.push({ ...base, userId: u, kind: "LEAVE_REASSIGN", ruleKey: i.ruleKey, occurrence: i.occurrence, priority: i.priority, title: i.title });
        continue;
      }
      if (i.kind === "ESCALATION") {
        const management = await usersHolding(["MANAGEMENT"], t, grants);
        const people: Partial<Record<EscalationLevel, string[]>> = {
          // No reporting manager with a login: management takes the first level (never nobody).
          MANAGER: t.assignee.reportingManager?.userId ? [t.assignee.reportingManager.userId] : management,
          MANAGEMENT: management,
          CEO: await usersHolding(["CEO"], t, grants),
        };
        // What each person has already been sent for this deadline.
        const alreadyAt = new Map<string, EscalationLevel>();
        for (const d of priorEscalations.filter((x) => x.entityId === t.id && x.dedupeKey.includes(`|${i.occurrence}|`))) {
          const lvl = ESCALATION_LEVELS.find((l) => d.dedupeKey.includes(`|escalation-${l.toLowerCase()}|`));
          if (lvl && (!alreadyAt.get(d.userId) || ESCALATION_LEVELS.indexOf(lvl) > ESCALATION_LEVELS.indexOf(alreadyAt.get(d.userId)!))) alreadyAt.set(d.userId, lvl);
        }
        for (const r of escalationRecipients(i.levels, people, { exclude: [assigneeUser], alreadyAt })) {
          messages.push({ ...base, userId: r.userId, kind: "ESCALATION", ruleKey: `escalation-${r.level.toLowerCase()}`, occurrence: i.occurrence, priority: r.level === "CEO" ? "CRITICAL" : "HIGH", title: i.title, isEscalation: true });
          addInvolved(r.userId, t.code);
        }
        continue;
      }
      if (assigneeUser) messages.push({ ...base, userId: assigneeUser, kind: i.kind, ruleKey: i.ruleKey, occurrence: i.occurrence, priority: i.priority, title: i.title });
    }
   } catch (e) {
    // One bad task (a broken calendar, a long leave stretch) must not stop everyone's reminders.
    console.error("[HR_OPS_ENGINE] task", t.id, e);
   }
  }

  // Pending deadline requests: the decider's clock (spec 4.3).
  const extensions = await prisma.hrTaskExtension.findMany({
    where: { status: "PENDING" },
    select: { id: true, dueAt: true, requestedById: true, task: { select: { id: true, code: true, legalEntityId: true, departmentId: true, location: true } } },
  });
  for (const x of extensions) {
    const verdict = evaluateApproval({ dueAt: x.dueAt }, rules, { now, calendar: HR_DEFAULT_CALENDAR });
    const base = { entityType: "HrTaskExtension", entityId: x.id, link: `/hr-ops/tasks/${x.task.id}`, occurrence: x.dueAt.toISOString() };
    if (verdict.remind) for (const u of (await usersHolding(["MANAGEMENT", "CEO"], x.task, grants)).filter((u) => u !== x.requestedById)) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "approval-due", priority: "HIGH", title: `${x.task.code}: deadline request waiting for you` });
    if (verdict.escalate) for (const u of (await usersHolding(["CEO"], x.task, grants)).filter((u) => u !== x.requestedById)) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "approval-escalate", priority: "CRITICAL", title: `${x.task.code}: deadline request overdue`, isEscalation: true });
  }

  // One overdue summary per person per day (spec 4.1 "until resolved"), made
  // once their working day has begun so it covers the day's escalations too.
  if (involved.size) {
    const userCals = await loadUserCalendars([...involved.keys()], now, new Date(now.getTime() + 86_400_000));
    for (const [userId, codes] of involved) {
      if (!isWithinWorkingHours(userCals.get(userId) ?? HR_DEFAULT_CALENDAR, now)) continue;
      messages.push({ userId, kind: "DIGEST", ruleKey: "daily", occurrence: today, entityType: "HrOpsDigest", entityId: userId, link: "/hr-ops/tasks", priority: "LOW", title: `Overdue HR tasks today: ${codes.size}` });
    }
  }

  const keys = await enqueue(messages, now);
  return { tasks: tasks.length, queued: keys.length };
}

// ------------------------------------------------------------
// 3. Drain the outbox
// ------------------------------------------------------------
export interface DrainResult {
  sent: number;
  held: number;
  sandboxed: number;
  skipped: number;
  retried: number;
  failed: number;
}

/** Send what is due. `onlyKeys` limits the drain to messages just queued (instant assignment notices). */
export async function drainDeliveries(now: Date, opts: { limit?: number; onlyKeys?: string[]; sendEmailFn?: typeof sendEmail } = {}): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, held: 0, sandboxed: 0, skipped: 0, retried: 0, failed: 0 };
  const send = opts.sendEmailFn ?? sendEmail;
  const maxAttempts = await numberSetting("delivery.maxAttempts", 5);
  const dailyCap = await numberSetting("delivery.dailyCap", 20);
  const live = await outboundLive();

  const candidates = await prisma.hrOpsDelivery.findMany({
    where: {
      status: { in: ["QUEUED", "HELD"] },
      nextAttemptAt: { lte: now },
      OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date() } }],
      ...(opts.onlyKeys ? { dedupeKey: { in: opts.onlyKeys } } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: 1000,
  });
  // Most urgent first (by rank, not alphabetically).
  const due = candidates.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)).slice(0, opts.limit ?? 200);
  if (!due.length) return result;

  // What each message is about, as it stands NOW: a message held overnight must
  // not go out after the task was resolved or the approval decided (AC 15).
  const taskIds = due.filter((d) => d.entityType === "HrTask").map((d) => d.entityId);
  // End-of-day report reminders: "employeeId:dayKey" — dropped once the report is in.
  const eodDue = due.filter((d) => d.entityType === "HrEodDue").map((d) => d.entityId.split(":"));
  const eodIn = eodDue.length
    ? new Set((await prisma.hrEodReport.findMany({ where: { OR: eodDue.map(([employeeId, dayKey]) => ({ employeeId, dayKey })) }, select: { employeeId: true, dayKey: true } })).map((r) => `${r.employeeId}:${r.dayKey}`))
    : new Set<string>();
  const extIds = due.filter((d) => d.entityType === "HrTaskExtension").map((d) => d.entityId);
  const [taskNow, extNow] = await Promise.all([
    taskIds.length ? prisma.hrTask.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true } }) : [],
    extIds.length ? prisma.hrTaskExtension.findMany({ where: { id: { in: extIds } }, select: { id: true, status: true } }) : [],
  ]);
  const taskStatus = new Map(taskNow.map((t) => [t.id, t.status as string]));
  const extStatus = new Map(extNow.map((x) => [x.id, x.status as string]));
  // Recruitment (Phase 4): a delay flag once resolved, a clock once met, an approval once decided, a conflict once reviewed.
  const recStale = await recruitmentStale(due);
  const p5 = await phase5Stale(due);
  // finance-ops: an item resolved, a run decided, a bank account checked.
  const fin = await financeStale(due);
  // A message whose module has been switched off since it was queued is skipped (kept, not deleted — RUNBOOK).
  const modules = Array.from(new Set(due.map((d) => deliveryModule(d.entityType)).filter((m): m is DeliveryModule => !!m)));
  const moduleOn = new Map(await Promise.all(modules.map(async (m) => [m, await isHrOpsFlagOn(m)] as const)));
  const stale = (d: (typeof due)[number]): boolean => {
    if (fin.has(`${d.entityType}|${d.entityId}`)) return true;
    if (REC_WATCHED.has(d.entityType)) return recStale.has(`${d.entityType}|${d.entityId}`);
    if (P5_WATCHED.has(d.entityType)) return d.kind !== "INFO" && p5.has(`${d.entityType}|${d.entityId}`);
    if (d.entityType === "HrTaskExtension") return extStatus.get(d.entityId) !== "PENDING";
    if (d.entityType === "HrEodDue") return eodIn.has(d.entityId);
    if (d.entityType !== "HrTask") return false;
    const st = taskStatus.get(d.entityId);
    if (d.kind === "APPROVAL") return st !== "SUBMITTED";
    if (STATE_KINDS.has(d.kind)) return !st || !(OPEN as string[]).includes(st);
    return false;
  };

  const users = await prisma.user.findMany({ where: { id: { in: Array.from(new Set(due.map((d) => d.userId))) } }, select: { id: true, email: true, isActive: true } });
  const userById = new Map(users.map((u) => [u.id, u]));
  const prefs = await prisma.hrNotificationPref.findMany({ where: { userId: { in: users.map((u) => u.id) }, enabled: false }, select: { userId: true, channel: true } });
  const off = new Set(prefs.map((p) => `${p.userId}|${p.channel}`));
  const calendars: Map<string, WorkCalendar> = await loadUserCalendars(users.map((u) => u.id), now, new Date(now.getTime() + 7 * 86_400_000));
  const dayStart = new Date(Date.parse(`${istDayKey(now)}T00:00:00+05:30`));
  const sentTodayRows = await prisma.hrOpsDelivery.groupBy({
    by: ["userId"],
    where: { userId: { in: users.map((u) => u.id) }, status: "SENT", channel: { not: "IN_APP" }, priority: { not: "CRITICAL" }, sentAt: { gte: dayStart } },
    _count: { _all: true },
  });
  const sentToday = new Map(sentTodayRows.map((r) => [r.userId, r._count._all]));

  for (const d of due) {
    // Claim it against the real clock (a long tick must not leave an already-expired claim), so two drains never send the same message.
    const wallNow = new Date();
    const won = await prisma.hrOpsDelivery.updateMany({
      where: { id: d.id, status: { in: ["QUEUED", "HELD"] }, OR: [{ claimedUntil: null }, { claimedUntil: { lt: wallNow } }] },
      data: { claimedUntil: new Date(wallNow.getTime() + 2 * 60_000) },
    });
    if (won.count === 0) continue;
    const mod = deliveryModule(d.entityType);
    if (mod && moduleOn.get(mod) === false) {
      await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: `The ${mod} switch is off`, claimedUntil: null } });
      result.skipped++;
      continue;
    }
    if (stale(d)) {
      await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: "Resolved before it was sent", claimedUntil: null } });
      result.skipped++;
      continue;
    }

    const user = userById.get(d.userId);
    if (!user?.isActive) {
      await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: "Recipient inactive or missing", claimedUntil: null } });
      result.skipped++;
      continue;
    }
    const decision = decideDelivery({
      now, channel: d.channel as Channel, priority: d.priority as Priority, calendar: calendars.get(d.userId) ?? HR_DEFAULT_CALENDAR,
      sentToday: sentToday.get(d.userId) ?? 0, dailyCap, live, channelDisabled: off.has(`${d.userId}|${d.channel}`), isEscalation: d.kind === "ESCALATION",
    });
    if (decision.action === "HOLD") {
      await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "HELD", nextAttemptAt: decision.until, lastError: decision.reason, claimedUntil: null } });
      result.held++;
      continue;
    }
    if (decision.action === "SANDBOX" || decision.action === "SKIP") {
      if (decision.action === "SANDBOX") console.info(`[HR_OPS_SANDBOX] ${d.channel} to ${d.userId}: ${d.title} (${d.link})`);
      await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: decision.action === "SANDBOX" ? "SANDBOXED" : "SKIPPED", lastError: decision.reason, claimedUntil: null } });
      if (decision.action === "SANDBOX") result.sandboxed++;
      else result.skipped++;
      continue;
    }

    try {
      let notificationId: string | null = null;
      if (d.channel === "IN_APP") {
        // Through notify.ts (its Venue-owner guard), without the push mirror: push is its own channel.
        notificationId = await writeInAppNotification({
          userId: d.userId,
          type: d.kind === "ESCALATION" ? "TASK_ESCALATED" : d.kind === "ASSIGNMENT" ? "TASK_ASSIGNED" : d.kind === "OVERDUE" ? "TASK_OVERDUE" : "SYSTEM",
          title: d.title,
          message: "Open it to see the details.",
          actionUrl: d.link,
          metadata: { hrOpsDeliveryId: d.id },
        });
      } else if (d.channel === "EMAIL") {
        if (!user.email) throw new Error("No email address");
        const r = await send({ to: user.email, subject: d.title, html: `<p>${escapeHtml(d.title)}</p><p><a href="${APP_URL()}${d.link}">Open in the CRM</a></p>` });
        if (!r?.success) throw new Error((r as { error?: string })?.error ?? "Email not sent");
      } else {
        throw new Error(`Channel ${d.channel} is not set up`);
      }
      await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "SENT", sentAt: now, attempts: { increment: 1 }, notificationId, lastError: null, claimedUntil: null } });
      if (d.channel !== "IN_APP" && d.priority !== "CRITICAL") sentToday.set(d.userId, (sentToday.get(d.userId) ?? 0) + 1);
      result.sent++;
    } catch (e) {
      const attempts = d.attempts + 1;
      const error = e instanceof Error ? e.message : String(e);
      if (attempts >= maxAttempts) {
        await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "FAILED", attempts, lastError: error, claimedUntil: null, adminFlaggedAt: now } });
        await reportSystemFailure({ area: "HR-ops messages", title: `A message could not be delivered after ${attempts} attempts`, detail: `${d.channel} · ${d.kind} · ${d.entityType} ${d.entityId}: ${error}` });
        result.failed++;
      } else {
        await prisma.hrOpsDelivery.update({ where: { id: d.id }, data: { status: "QUEUED", attempts, lastError: error, nextAttemptAt: new Date(now.getTime() + backoffMinutes(attempts) * 60_000), claimedUntil: null } });
        result.retried++;
      }
    }
  }
  return result;
}

/**
 * Recruitment subjects that can stop being live. One-off notices (owner
 * changed, approval decided, evaluator assigned) aren't watched: they always send.
 */
const REC_WATCHED = new Set(["RecDelayFlag", "RecManagementClock", "RecApproval", "RecConflict", "RecRequisition"]);

/** Recruitment messages whose subject is no longer live: "entityType|entityId". */
async function recruitmentStale(due: { entityType: string; entityId: string }[]): Promise<Set<string>> {
  const ids = (t: string) => due.filter((d) => d.entityType === t).map((d) => d.entityId);
  const [flags, clocks, approvals, conflicts, reqs] = [ids("RecDelayFlag"), ids("RecManagementClock"), ids("RecApproval"), ids("RecConflict"), ids("RecRequisition")];
  if (!flags.length && !clocks.length && !approvals.length && !conflicts.length && !reqs.length) return new Set();
  const [f, c, a, x, r] = await Promise.all([
    flags.length ? prisma.recDelayFlag.findMany({ where: { id: { in: flags } }, select: { id: true, resolvedAt: true, requisition: { select: { status: true } } } }) : [],
    clocks.length ? prisma.recManagementClock.findMany({ where: { id: { in: clocks } }, select: { id: true, kind: true, metAt: true, closedAt: true, requisition: { select: { status: true } } } }) : [],
    approvals.length ? prisma.recApproval.findMany({ where: { id: { in: approvals } }, select: { id: true, status: true } }) : [],
    conflicts.length ? prisma.recConflict.findMany({ where: { id: { in: conflicts } }, select: { id: true, status: true } }) : [],
    reqs.length ? prisma.recRequisition.findMany({ where: { id: { in: reqs } }, select: { id: true, status: true } }) : [],
  ]);
  const live = new Set<string>([
    ...f.filter((y) => !y.resolvedAt && ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"].includes(y.requisition.status)).map((y) => `RecDelayFlag|${y.id}`),
    // A clock is live while open and its requisition runs (the decision clock while it waits) — none on hold or closed.
    ...c.filter((y) => !y.metAt && !y.closedAt && (y.kind === "REQUISITION_DECISION" ? y.requisition.status === "RAISED" : ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"].includes(y.requisition.status))).map((y) => `RecManagementClock|${y.id}`),
    ...a.filter((y) => y.status === "PENDING").map((y) => `RecApproval|${y.id}`),
    ...x.filter((y) => y.status === "OPEN").map((y) => `RecConflict|${y.id}`),
    ...r.filter((y) => y.status === "RAISED").map((y) => `RecRequisition|${y.id}`),
  ]);
  return new Set(due.filter((d) => REC_WATCHED.has(d.entityType) && !live.has(`${d.entityType}|${d.entityId}`)).map((d) => `${d.entityType}|${d.entityId}`));
}

// Phase 5: a review once submitted, a flag once reviewed, a dispute once decided — their reminders stop.
const P5_WATCHED = new Set(["HrHireReview", "HrIntegrityFlag", "HrScoreDispute"]);

async function phase5Stale(due: { entityType: string; entityId: string }[]): Promise<Set<string>> {
  const ids = (t: string) => due.filter((d) => d.entityType === t).map((d) => d.entityId);
  const [reviews, flags, disputes] = [ids("HrHireReview"), ids("HrIntegrityFlag"), ids("HrScoreDispute")];
  if (!reviews.length && !flags.length && !disputes.length) return new Set();
  const [r, f, d] = await Promise.all([
    reviews.length ? prisma.hrHireReview.findMany({ where: { id: { in: reviews } }, select: { id: true, submittedAt: true } }) : [],
    flags.length ? prisma.hrIntegrityFlag.findMany({ where: { id: { in: flags } }, select: { id: true, status: true } }) : [],
    disputes.length ? prisma.hrScoreDispute.findMany({ where: { id: { in: disputes } }, select: { id: true, status: true } }) : [],
  ]);
  const live = new Set<string>([
    ...r.filter((y) => !y.submittedAt).map((y) => `HrHireReview|${y.id}`),
    ...f.filter((y) => y.status === "OPEN").map((y) => `HrIntegrityFlag|${y.id}`),
    ...d.filter((y) => y.status === "OPEN").map((y) => `HrScoreDispute|${y.id}`),
  ]);
  return new Set(due.filter((x) => P5_WATCHED.has(x.entityType) && !live.has(`${x.entityType}|${x.entityId}`)).map((x) => `${x.entityType}|${x.entityId}`));
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Queue and immediately deliver (e.g. "task assigned"): the in-app entry lands at once. */
export async function notifyNow(messages: Message[], now = new Date()): Promise<void> {
  try {
    const keys = await enqueue(messages, now);
    // Only the in-app entries go out inside the person's request; email waits for the cron drain.
    const inApp = keys.filter((k) => k.endsWith("|IN_APP"));
    if (inApp.length) await drainDeliveries(now, { onlyKeys: inApp });
  } catch (e) {
    // The cron drain retries anything left queued.
    console.error("[HR_OPS] notifyNow", e);
  }
}
