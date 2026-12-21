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
import { grantCovers, type HrOpsRole } from "../access";
import { HR_DEFAULT_CALENDAR, istDayKey, type WorkCalendar } from "../calendar";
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
} from "../engine";
import { backoffMinutes, decideDelivery, deliveryKey, type Channel } from "../outbox";
import type { HrTaskStatus } from "../task-machine";
import { loadEmployeeCalendars, loadUserCalendars } from "./calendars";
import { isHrOpsFlagOn } from "./context";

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

/** Seed the spec 4.1 rules if the table is empty; return the active set. */
export async function loadRules(): Promise<ReminderRule[]> {
  let rows = await prisma.hrOpsReminderRule.findMany();
  if (rows.length === 0) {
    await prisma.hrOpsReminderRule.createMany({
      data: DEFAULT_RULES.map((r) => ({ key: r.key, label: r.label, trigger: r.trigger, offsetMinutes: r.offsetMinutes, workingTime: r.workingTime, active: r.active })),
      skipDuplicates: true,
    });
    rows = await prisma.hrOpsReminderRule.findMany();
  }
  return rows.map((r) => ({ key: r.key, trigger: r.trigger as RuleTrigger, offsetMinutes: r.offsetMinutes, workingTime: r.workingTime, active: r.active }));
}

/** Channels for a message: in-app always; email too (sandboxed unless live). WhatsApp waits for an internal number (owner decision 3). */
const CHANNELS: Channel[] = ["IN_APP", "EMAIL"];

/** Queue messages (duplicates by key are ignored). Returns the keys queued. */
export async function enqueue(messages: Message[]): Promise<string[]> {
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
  const digest = new Map<string, Set<string>>(); // userId → task codes overdue today
  const today = istDayKey(now);

  for (const t of tasks) {
    const cal = calendars.get(t.assigneeEmployeeId) ?? HR_DEFAULT_CALENDAR;
    const assigneeUser = t.assignee.userId;
    const link = `/hr-ops/tasks/${t.id}`;
    const base = { entityType: "HrTask", entityId: t.id, link };

    if (t.status === "SUBMITTED") {
      // Verification has its own clock; it never counts against HR (spec 3.2).
      if (!t.submittedAt) continue;
      const dueAt = new Date(t.submittedAt.getTime() + approvalHours * 3_600_000);
      const verdict = evaluateApproval({ dueAt }, rules, { now, calendar: HR_DEFAULT_CALENDAR });
      const verifiers = (await usersHolding(["VERIFIER"], t, grants)).filter((u) => u !== assigneeUser);
      const occ = t.submittedAt.toISOString();
      if (verifiers.length === 0) {
        // Nobody can verify: tell management once per submission (D11).
        for (const u of await usersHolding(["MANAGEMENT", "CEO"], t, grants)) {
          messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "no-verifier", occurrence: occ, priority: "HIGH", title: `${t.code}: no verifier assigned` });
        }
      } else if (verdict.remind) {
        for (const u of verifiers) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "approval-due", occurrence: occ, priority: "HIGH", title: `${t.code} waiting for your verification` });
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
        if (assigneeUser) digest.set(assigneeUser, (digest.get(assigneeUser) ?? new Set()).add(t.code));
        continue;
      }
      if (i.kind === "LEAVE_REASSIGN") {
        const mgr = t.assignee.reportingManager?.userId;
        const to = mgr ? [mgr] : await usersHolding(["MANAGEMENT", "CEO"], t, grants);
        for (const u of to) messages.push({ ...base, userId: u, kind: "LEAVE_REASSIGN", ruleKey: i.ruleKey, occurrence: i.occurrence, priority: i.priority, title: i.title });
        continue;
      }
      if (i.kind === "ESCALATION") {
        const people: Partial<Record<EscalationLevel, string[]>> = {
          MANAGER: t.assignee.reportingManager?.userId ? [t.assignee.reportingManager.userId] : [],
          MANAGEMENT: await usersHolding(["MANAGEMENT"], t, grants),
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
          digest.set(r.userId, (digest.get(r.userId) ?? new Set()).add(t.code));
        }
        continue;
      }
      if (assigneeUser) messages.push({ ...base, userId: assigneeUser, kind: i.kind, ruleKey: i.ruleKey, occurrence: i.occurrence, priority: i.priority, title: i.title });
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

  // One overdue summary per person per day (spec 4.1 "until resolved").
  for (const [userId, codes] of digest) {
    messages.push({ userId, kind: "DIGEST", ruleKey: "daily", occurrence: today, entityType: "HrOpsDigest", entityId: userId, link: "/hr-ops/tasks", priority: "LOW", title: `Overdue HR tasks today: ${codes.size}` });
  }

  const keys = await enqueue(messages);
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
  const live = process.env.NODE_ENV === "production" && (await isHrOpsFlagOn("outbound"));

  const due = await prisma.hrOpsDelivery.findMany({
    where: {
      status: { in: ["QUEUED", "HELD"] },
      nextAttemptAt: { lte: now },
      OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }],
      ...(opts.onlyKeys ? { dedupeKey: { in: opts.onlyKeys } } : {}),
    },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
    take: opts.limit ?? 200,
  });
  if (!due.length) return result;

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
    // Claim it, so two drains never send the same message.
    const claim = new Date(now.getTime() + 2 * 60_000);
    const won = await prisma.hrOpsDelivery.updateMany({
      where: { id: d.id, status: { in: ["QUEUED", "HELD"] }, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
      data: { claimedUntil: claim },
    });
    if (won.count === 0) continue;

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
        const n = await prisma.notification.create({
          data: { userId: d.userId, type: d.kind === "ESCALATION" ? "TASK_ESCALATED" : "SYSTEM", title: d.title, message: "Open it to see the details.", actionUrl: d.link, metadata: { hrOpsDeliveryId: d.id } },
          select: { id: true },
        });
        notificationId = n.id;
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

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Queue and immediately deliver (e.g. "task assigned"): the in-app entry lands at once. */
export async function notifyNow(messages: Message[], now = new Date()): Promise<void> {
  try {
    const keys = await enqueue(messages);
    if (keys.length) await drainDeliveries(now, { onlyKeys: keys });
  } catch (e) {
    // The cron drain retries anything left queued.
    console.error("[HR_OPS] notifyNow", e);
  }
}

/** One cron tick. Skipped while HR tasks are switched off. */
export async function runHrOpsTick(now = new Date()): Promise<Record<string, unknown>> {
  if (!(await isHrOpsFlagOn("tasks"))) return { skipped: "HR tasks are switched off" };
  const evaluated = await evaluateAll(now);
  const drained = await drainDeliveries(now);
  return { ...evaluated, ...drained };
}
