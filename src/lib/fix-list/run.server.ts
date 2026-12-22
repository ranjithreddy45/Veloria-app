import "server-only";
import { prisma } from "@/lib/prisma";
import { sendEmail, isEmailConfigured } from "@/lib/email";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { canonicalPhone } from "@/lib/phone";
import { reportSystemFailure } from "@/lib/ops-alert";
import { claimCronLease } from "@/lib/cron/lease";
import { istDayWindow, istHour } from "@/lib/home/ist";
import { roleHolders } from "@/lib/hr-ops/server/people";
import { FIX_CHECKS } from "./checks/index.server";
import type { FixCheck, FixFindResult, FixListMode } from "./types";
import {
  DIGEST_LAST_HOUR_IST,
  REPORT_AFTER_DAYS,
  SEND_TIMEOUT_MS,
  emailList,
  fixListDay,
  inDigestWindow,
  parseFixListMode,
  planFixSync,
  remindedDays,
  withTimeout,
} from "./escalation";
import {
  FIX_LIST_PATH,
  buildDigest,
  buildPreviewEmail,
  fixListAppUrl,
  planRecipients,
  recipientStage,
  type DigestCheckInfo,
  type PersonDigest,
  type PreviewEntry,
} from "./digest";

// ============================================================
// Fix list engine. Spec: docs/fix-list/SPEC.md
//
// syncFixList: run every check and bring FixListItem up to date. Writes only
// FixListItem; never a CRM record. A check that throws resolves nothing.
//
// sendFixListDigests: once a day, 10:00–11:59 India time, each person gets one
// message (bell + email + WhatsApp) listing what they must fix. Escalation
// counts from firstNotifiedAt (the first delivered "on" message that listed it
// for its current owner): 3+ days → their manager hears too, 7+ → the 7 PM
// report. Each channel is claimed once per person per day (CronLaneLease,
// insert-if-absent, fix-list:<day>:<uid>:bell|email|wa), so a doubled run never
// sends twice and a failed email / WhatsApp is retried on the next tick without
// a second bell. A check that failed today has its items left out (stale data
// is not sent) and the admins are told once.
//
// FIX_LIST_MODE: off (default) does nothing at all; preview sends one combined
// email to FIX_LIST_PREVIEW_TO only (no staff bell or WhatsApp, lastNotifiedDay
// and firstNotifiedAt untouched); on sends to staff.
// sendFixListPreviewNow: the same preview, on demand, outside the window.
// ============================================================

const SYNC_EVERY_MS = 15 * 60 * 1000;
/** Stop starting new people after this long in one run; the rest go on the next tick. */
export const RUN_BUDGET_MS = 120_000;
const MANAGEMENT_ROLES = ["MANAGEMENT", "CEO"] as const;

export function fixListMode(): FixListMode {
  return parseFixListMode(process.env.FIX_LIST_MODE);
}

// ------------------------------------------------------------
// Sync
// ------------------------------------------------------------

export interface FixCheckSyncResult {
  key: string;
  /** Candidates with an owner. */
  found?: number;
  /** Records still a problem but with no owner right now. */
  skipped?: number;
  created: number;
  updated: number;
  /** Open rows kept open because their record was skipped. */
  kept?: number;
  resolved: number;
  error?: string;
}

export interface FixSyncResult {
  checks: FixCheckSyncResult[];
}

function chunks<T>(list: readonly T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Run every check and bring FixListItem up to date. Never throws for one check. */
export async function syncFixList(now: Date = new Date(), checks: readonly FixCheck[] = FIX_CHECKS): Promise<FixSyncResult> {
  const results: FixCheckSyncResult[] = [];
  for (const check of checks) {
    const r: FixCheckSyncResult = { key: check.key, created: 0, updated: 0, resolved: 0 };
    results.push(r);
    let result: FixFindResult;
    try {
      result = await check.find(now);
      if (!result || !Array.isArray(result.candidates) || !Array.isArray(result.skippedRecordIds)) {
        throw new Error("check did not return { candidates, skippedRecordIds }");
      }
    } catch (e) {
      // Resolve nothing: a broken check must not look like everything got fixed.
      r.error = e instanceof Error ? e.message : "unknown";
      console.error(`[FIX_LIST] check ${check.key} failed; nothing resolved for it`, e);
      continue;
    }
    const candidates = result.candidates.filter((c) => c && c.recordId);
    const ownedIds = new Set(candidates.filter((c) => c.ownerUserId).map((c) => c.recordId));
    // A candidate with no owner is a skip, never a fix.
    const skippedIds = [...new Set([...result.skippedRecordIds, ...candidates.filter((c) => !c.ownerUserId).map((c) => c.recordId)])].filter(
      (id) => id && !ownedIds.has(id),
    );
    r.found = ownedIds.size;
    r.skipped = skippedIds.length;
    try {
      const foundIds = [...ownedIds];
      const existing = await prisma.fixListItem.findMany({
        where: {
          checkKey: check.key,
          OR: [{ resolvedAt: null }, ...chunks(foundIds).map((ids) => ({ recordId: { in: ids } }))],
        },
        select: { id: true, recordId: true, recordType: true, ownerUserId: true, label: true, href: true, resolvedAt: true },
      });
      const plan = planFixSync(check.key, candidates, existing, now, skippedIds);
      for (const part of chunks(plan.creates)) {
        r.created += (await prisma.fixListItem.createMany({ data: part, skipDuplicates: true })).count;
      }
      for (const u of plan.updates) {
        await prisma.fixListItem.update({ where: { id: u.id }, data: u.data });
        r.updated++;
      }
      for (const ids of chunks([...plan.touchIds, ...plan.keptIds])) {
        await prisma.fixListItem.updateMany({ where: { id: { in: ids } }, data: { lastSeenAt: now } });
      }
      r.kept = plan.keptIds.length;
      for (const ids of chunks(plan.resolveIds)) {
        r.resolved += (await prisma.fixListItem.updateMany({ where: { id: { in: ids }, resolvedAt: null }, data: { resolvedAt: now } })).count;
      }
    } catch (e) {
      r.error = e instanceof Error ? e.message : "unknown";
      console.error(`[FIX_LIST] saving check ${check.key} failed`, e);
    }
  }
  return { checks: results };
}

// ------------------------------------------------------------
// Daily claims (CronLaneLease rows, insert-if-absent)
// ------------------------------------------------------------

/** Claim a send for today. False = already sent (or being sent) today. */
async function claim(lane: string, until: Date): Promise<boolean> {
  const { count } = await prisma.cronLaneLease.createMany({ data: [{ lane, leaseUntil: until }], skipDuplicates: true });
  return count === 1;
}

async function giveBack(lane: string): Promise<void> {
  await prisma.cronLaneLease.deleteMany({ where: { lane } }).catch(() => undefined);
}

/** Claims live until the end of tomorrow (India), then are just old rows. */
function claimUntil(now: Date): Date {
  return new Date(istDayWindow(now).end.getTime() + 24 * 60 * 60 * 1000);
}

const checkFailedPrefix = (day: string) => `fix-list:${day}:check-failed:`;

/**
 * Tell the admins once a day per check that failed in this sync. The claim row
 * also marks the check as failed for the rest of the India day: its items are
 * left out of today's messages so nobody is chased on stale data.
 */
export async function reportCheckFailures(sync: FixSyncResult, now: Date): Promise<void> {
  const failed = sync.checks.filter((c) => c.error);
  if (failed.length === 0) return;
  const day = fixListDay(now);
  const until = claimUntil(now);
  for (const c of failed) {
    const won = await claim(`${checkFailedPrefix(day)}${c.key}`, until).catch((e) => {
      console.error("[FIX_LIST] could not record a failed check", e);
      return false;
    });
    if (!won) continue;
    await reportSystemFailure({
      area: "CRM fix list",
      title: `The "${c.key}" check failed; its items are left out of today's reminders`,
      detail: (c.error ?? "unknown").slice(0, 900),
      actionUrl: FIX_LIST_PATH,
    });
  }
}

/** Checks that failed at any sync today (India day). */
async function failedChecksToday(now: Date): Promise<Set<string>> {
  const prefix = checkFailedPrefix(fixListDay(now));
  const rows = await prisma.cronLaneLease.findMany({ where: { lane: { startsWith: prefix } }, select: { lane: true } });
  return new Set(rows.map((r) => r.lane.slice(prefix.length)));
}

// ------------------------------------------------------------
// Who manages whom
// ------------------------------------------------------------

/**
 * Each person's manager: their Employee.reportingManager's login when that
 * manager is active and has not left; otherwise the HR-ops MANAGEMENT / CEO
 * holders. Never the person themselves.
 */
async function managersFor(userIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (userIds.length === 0) return out;
  const emps = await prisma.employee.findMany({
    where: { userId: { in: userIds }, deletedAt: null },
    select: {
      userId: true,
      reportingManager: { select: { userId: true, deletedAt: true, status: true, user: { select: { isActive: true } } } },
    },
  });
  const byUser = new Map(emps.map((e) => [e.userId!, e]));
  let fallback: string[] | null = null;
  for (const uid of userIds) {
    const m = byUser.get(uid)?.reportingManager;
    if (m?.userId && m.userId !== uid && !m.deletedAt && m.status !== "EXITED" && m.user?.isActive === true) {
      out.set(uid, [m.userId]);
      continue;
    }
    fallback ??= [...new Set((await roleHolders([...MANAGEMENT_ROLES])).map((h) => h.userId))];
    out.set(uid, fallback.filter((id) => id !== uid));
  }
  return out;
}

// ------------------------------------------------------------
// Daily message
// ------------------------------------------------------------

export interface FixDigestResult {
  mode: FixListMode;
  skipped?: string;
  day?: string;
  /** People who got at least one channel in this run. */
  recipients: number;
  emails: number;
  bells: number;
  whatsapps: number;
  failed: number;
  /** People not started because the run's time budget ran out (next tick). */
  deferred?: number;
  /** Checks whose items were left out because the check failed today. */
  leftOut?: string[];
}

function dayLabel(now: Date): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" })
    .format(now)
    .replace(",", "");
}

function phoneOf(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const p = canonicalPhone(raw);
  return p.replace(/\D/g, "").length >= 10 ? p : null;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : "unknown";
}

/** sendEmail with the send timeout; a timeout or throw is a failure. */
async function emailWithTimeout(to: string, subject: string, html: string): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await withTimeout(sendEmail({ to, subject, html }), SEND_TIMEOUT_MS, "email");
    return res.success ? { success: true } : { success: false, error: "error" in res && res.error ? String(res.error) : "failed" };
  } catch (e) {
    return { success: false, error: errorText(e) };
  }
}

interface Built {
  user: { id: string; name: string | null; email: string; phone: string | null };
  digest: PersonDigest;
}

interface BuiltAll {
  built: Built[];
  /** Open, not-dismissed items per check that today's messages include, in check order. */
  checkCounts: { key: string; title: string; count: number }[];
}

/**
 * Everyone's message for today, built from the open, not-dismissed items.
 * Items of a check in `leftOut` (it failed today) are not included.
 */
async function buildAll(now: Date, checks: readonly FixCheck[], leftOut: ReadonlySet<string>): Promise<BuiltAll> {
  const open = await prisma.fixListItem.findMany({
    where: { resolvedAt: null, dismissedAt: null, ...(leftOut.size ? { checkKey: { notIn: [...leftOut] } } : {}) },
    select: { id: true, checkKey: true, ownerUserId: true, label: true, href: true, since: true, firstNotifiedAt: true },
  });
  const counts = new Map<string, number>();
  for (const i of open) counts.set(i.checkKey, (counts.get(i.checkKey) ?? 0) + 1);
  const checkCounts = checks.filter((c) => !leftOut.has(c.key)).map((c) => ({ key: c.key, title: c.title, count: counts.get(c.key) ?? 0 }));
  if (open.length === 0) return { built: [], checkCounts };

  const owners = [...new Set(open.map((i) => i.ownerUserId))];
  const userSelect = { id: true, name: true, email: true, phone: true, isActive: true } as const;
  const ownerUsers = await prisma.user.findMany({ where: { id: { in: owners } }, select: userSelect });
  const active = new Set(ownerUsers.filter((u) => u.isActive).map((u) => u.id));
  // Escalation counts from firstNotifiedAt for everyone (checks only name active owners).
  const unreachableOwners = new Set(owners.filter((id) => !active.has(id)));
  const escalated = [...new Set(open.filter((i) => recipientStage(i, now, { unreachableOwners }) !== "OWNER").map((i) => i.ownerUserId))];
  const managers = await managersFor(escalated);
  const plans = planRecipients(open, managers, now, { unreachableOwners });

  const known = new Set(ownerUsers.map((u) => u.id));
  const more = [...plans.keys()].filter((id) => !known.has(id));
  const users = more.length ? [...ownerUsers, ...(await prisma.user.findMany({ where: { id: { in: more } }, select: userSelect }))] : ownerUsers;
  const userOf = new Map(users.map((u) => [u.id, u]));
  const nameOf = (id: string) => {
    const u = userOf.get(id);
    return u?.name?.trim() || u?.email || "Unknown";
  };

  const info: DigestCheckInfo[] = checks.map((c) => ({ key: c.key, title: c.title, howToFix: c.howToFix }));
  const appUrl = fixListAppUrl();
  const label = dayLabel(now);
  const built: Built[] = [];
  for (const [uid, plan] of plans) {
    const u = userOf.get(uid);
    if (!u?.isActive) continue; // an inactive login gets nothing; their manager still hears
    const team = [...plan.team].map(([ownerId, items]) => ({ userId: ownerId, name: nameOf(ownerId), items }));
    if (plan.own.length === 0 && team.length === 0) continue;
    built.push({
      user: { id: u.id, name: u.name, email: u.email, phone: u.phone },
      digest: buildDigest({ name: nameOf(uid), dayLabel: label, items: plan.own, team, checks: info, appUrl }),
    });
  }
  built.sort((a, b) => b.digest.ownCount - a.digest.ownCount || (a.user.name ?? "").localeCompare(b.user.name ?? ""));
  return { built, checkCounts };
}

/** The combined preview: what each person would get when the fix list is on. */
function previewFor(all: BuiltAll, now: Date, mode: "preview" | "on", leftOut: ReadonlySet<string>, checks: readonly FixCheck[]) {
  const emailOn = isEmailConfigured();
  const template = process.env.FIX_LIST_WHATSAPP_TEMPLATE?.trim() || null;
  const entries: PreviewEntry[] = all.built.map((b) => ({
    name: b.user.name?.trim() || b.user.email,
    email: b.user.email,
    channels: ["bell", ...(emailOn && b.user.email ? ["email"] : []), ...(template && b.digest.whatsapp && phoneOf(b.user.phone) ? ["WhatsApp"] : [])],
    digest: b.digest,
  }));
  const titleOf = new Map<string, string>(checks.map((c) => [c.key, c.title]));
  return buildPreviewEmail(entries, dayLabel(now), fixListAppUrl(), {
    mode,
    checks: all.checkCounts.map((c) => ({ title: c.title, count: c.count })),
    leftOut: [...leftOut].map((k) => titleOf.get(k) ?? k),
  });
}

async function alertSendFailures(failures: string[], now: Date, day: string, until: Date): Promise<void> {
  if (failures.length === 0) return;
  // Retried every tick; the admins hear once, from the last hour of the window, if any still fail.
  if (istHour(now) >= DIGEST_LAST_HOUR_IST && (await claim(`fix-list:${day}:alerted`, until).catch(() => false))) {
    await reportSystemFailure({
      area: "CRM fix list",
      title: `The daily fix list had ${failures.length} failed send${failures.length === 1 ? "" : "s"}`,
      detail: failures.join("; ").slice(0, 900),
      actionUrl: FIX_LIST_PATH,
    });
  } else {
    console.error("[FIX_LIST] some sends failed, will retry", failures);
  }
}

export interface FixDigestOptions {
  /** Checks to leave out on top of today's failed ones (e.g. this run's sync errors). */
  leftOut?: Iterable<string>;
  /** When the run started (Date.now()); the budget counts from here. */
  startedAt?: number;
  budgetMs?: number;
}

/** Send today's messages to everyone who has not had one. Idempotent per India day and channel. */
export async function sendFixListDigests(
  now: Date = new Date(),
  checks: readonly FixCheck[] = FIX_CHECKS,
  options: FixDigestOptions = {},
): Promise<FixDigestResult> {
  const mode = fixListMode();
  const none = { recipients: 0, emails: 0, bells: 0, whatsapps: 0, failed: 0 };
  if (mode === "off") return { mode, skipped: "FIX_LIST_MODE is off", ...none };
  if (!inDigestWindow(now)) return { mode, skipped: "Sends from 10:00 to 11:59 India time", ...none };

  const startedAt = options.startedAt ?? Date.now();
  const budgetMs = options.budgetMs ?? RUN_BUDGET_MS;
  const day = fixListDay(now);
  const until = claimUntil(now);
  const emailOn = isEmailConfigured();
  const leftOut = new Set([...(await failedChecksToday(now)), ...(options.leftOut ?? [])]);
  const leftOutList = leftOut.size ? { leftOut: [...leftOut] } : {};

  if (mode === "preview") {
    const to = emailList(process.env.FIX_LIST_PREVIEW_TO);
    if (to.length === 0) return { mode, day, skipped: "No preview address set (FIX_LIST_PREVIEW_TO)", ...none };
    if (!emailOn) return { mode, day, skipped: "Email is not set up", ...none };
    const lanes = to.map((e) => `fix-list:${day}:preview:${e}`);
    const done = new Set((await prisma.cronLaneLease.findMany({ where: { lane: { in: lanes } }, select: { lane: true } })).map((l) => l.lane));
    if (lanes.every((l) => done.has(l))) return { mode, day, ...none };

    const all = await buildAll(now, checks, leftOut);
    if (all.built.length === 0) return { mode, day, skipped: "Nothing to fix for anyone", ...none, ...leftOutList };
    const preview = previewFor(all, now, "preview", leftOut, checks);
    let emails = 0;
    const failures: string[] = [];
    for (let i = 0; i < to.length; i++) {
      if (done.has(lanes[i]) || !(await claim(lanes[i], until))) continue;
      const res = await emailWithTimeout(to[i], preview.subject, preview.html);
      if (res.success) emails++;
      else {
        await giveBack(lanes[i]);
        failures.push(`preview ${to[i]}: ${res.error}`);
      }
    }
    await alertSendFailures(failures, now, day, until);
    return { mode, day, recipients: all.built.length, emails, bells: 0, whatsapps: 0, failed: failures.length, ...leftOutList };
  }

  // ---- on ----------------------------------------------------------------
  const { built } = await buildAll(now, checks, leftOut);
  if (built.length === 0) return { mode, day, skipped: "Nothing to fix for anyone", ...none, ...leftOutList };
  const template = process.env.FIX_LIST_WHATSAPP_TEMPLATE?.trim() || null;
  const language = process.env.FIX_LIST_WHATSAPP_LANG?.trim() || "en";
  type Channel = "bell" | "email" | "wa";
  const lane = (uid: string, ch: Channel) => `fix-list:${day}:${uid}:${ch}`;
  const channelsOf = (b: Built): Channel[] => [
    "bell",
    ...(emailOn && b.user.email ? (["email"] as const) : []),
    ...(template && b.digest.whatsapp && phoneOf(b.user.phone) ? (["wa"] as const) : []),
  ];
  const allLanes = built.flatMap((b) => channelsOf(b).map((ch) => lane(b.user.id, ch)));
  const done = new Set<string>();
  for (const part of chunks(allLanes)) {
    for (const l of await prisma.cronLaneLease.findMany({ where: { lane: { in: part } }, select: { lane: true } })) done.add(l.lane);
  }

  let recipients = 0;
  let emails = 0;
  let bells = 0;
  let whatsapps = 0;
  let deferred = 0;
  const failures: string[] = [];

  for (const b of built) {
    const { user, digest } = b;
    const pending = channelsOf(b).filter((ch) => !done.has(lane(user.id, ch)));
    if (pending.length === 0) continue;
    if (Date.now() - startedAt > budgetMs) {
      deferred++; // not claimed: the next tick picks them up
      continue;
    }
    const who = user.name?.trim() || user.id;
    let delivered = false;

    for (const ch of pending) {
      const key = lane(user.id, ch);
      if (!(await claim(key, until))) continue;
      let ok = false;
      let error = "failed";
      if (ch === "bell") {
        try {
          await prisma.notification.create({
            data: {
              userId: user.id,
              type: "SYSTEM",
              title: digest.bell.title,
              message: digest.bell.message,
              actionUrl: FIX_LIST_PATH,
              metadata: { kind: "fix-list", day, own: digest.ownCount, team: digest.teamCount },
            },
          });
          ok = true;
          bells++;
        } catch (e) {
          error = errorText(e);
        }
      } else if (ch === "email") {
        const res = await emailWithTimeout(user.email, digest.subject, digest.html);
        ok = res.success;
        if (ok) emails++;
        else error = res.error ?? "failed";
      } else if (digest.whatsapp && template) {
        const phone = phoneOf(user.phone)!;
        try {
          const res = await withTimeout(
            sendWhatsApp({
              to: phone,
              template,
              language,
              // Positional {{1}} name, {{2}} count, {{3}} link: insertion order is the
              // template's order (AiSensy and Meta both send Object.values in order).
              params: { name: digest.whatsapp.name, count: digest.whatsapp.count, link: digest.whatsapp.link },
            }),
            SEND_TIMEOUT_MS,
            "WhatsApp",
          );
          ok = res.success;
          if (!ok) error = "error" in res && res.error ? String(res.error) : "failed";
        } catch (e) {
          error = errorText(e);
        }
        if (ok) whatsapps++;
        else error = `…${phone.slice(-4)}: ${error}`;
      }
      if (ok) delivered = true;
      else {
        // This channel did not reach them: give its claim back so the next tick retries it alone.
        await giveBack(key);
        failures.push(`${ch === "wa" ? "WhatsApp" : ch} ${who}: ${error}`);
      }
    }

    if (!delivered) continue;
    recipients++;
    for (const ids of chunks(digest.itemIds)) {
      await prisma.fixListItem.updateMany({ where: { id: { in: ids } }, data: { lastNotifiedDay: day } }).catch((e) => {
        console.error("[FIX_LIST] could not mark items as notified", e);
      });
    }
    // Their own items start the reminder clock (escalation counts from here). Team listings do not.
    for (const ids of chunks(digest.ownItemIds)) {
      await prisma.fixListItem
        .updateMany({ where: { id: { in: ids }, ownerUserId: user.id, firstNotifiedAt: null }, data: { firstNotifiedAt: now } })
        .catch((e) => console.error("[FIX_LIST] could not record the first reminder", e));
    }
  }

  await alertSendFailures(failures, now, day, until);
  return { mode, day, recipients, emails, bells, whatsapps, failed: failures.length, ...(deferred ? { deferred } : {}), ...leftOutList };
}

// ------------------------------------------------------------
// Preview on demand
// ------------------------------------------------------------

export interface FixPreviewNowResult {
  mode: FixListMode;
  skipped?: string;
  /** People who would get a message. */
  people: number;
  /** Their own open items, in total. */
  items: number;
  emails: number;
  failed: number;
  checks: { key: string; open: number; failed?: true }[];
}

/**
 * Build every person's message exactly as the 10 AM run would (after a fresh
 * sync) and email the combined preview ONLY to FIX_LIST_PREVIEW_TO, now. Ignores
 * the time window and the daily claims; never a bell, WhatsApp or staff email,
 * and never touches lastNotifiedDay or firstNotifiedAt. Needs mode preview or on.
 */
export async function sendFixListPreviewNow(now: Date = new Date(), checks: readonly FixCheck[] = FIX_CHECKS): Promise<FixPreviewNowResult> {
  const mode = fixListMode();
  const none = { people: 0, items: 0, emails: 0, failed: 0, checks: [] };
  if (mode === "off") return { mode, skipped: "FIX_LIST_MODE is off", ...none };
  const to = emailList(process.env.FIX_LIST_PREVIEW_TO);
  if (to.length === 0) return { mode, skipped: "No preview address set (FIX_LIST_PREVIEW_TO)", ...none };
  if (!isEmailConfigured()) return { mode, skipped: "Email is not set up", ...none };

  const sync = await syncFixList(now, checks);
  await reportCheckFailures(sync, now);
  const syncFailed = sync.checks.filter((c) => c.error).map((c) => c.key);
  const leftOut = new Set([...(await failedChecksToday(now)), ...syncFailed]);
  const all = await buildAll(now, checks, leftOut);
  const preview = previewFor(all, now, mode, leftOut, checks);

  let emails = 0;
  const failures: string[] = [];
  for (const address of to) {
    const res = await emailWithTimeout(address, preview.subject, preview.html);
    if (res.success) emails++;
    else failures.push(`preview ${address}: ${res.error}`);
  }
  if (failures.length) console.error("[FIX_LIST] preview-now send failed", failures);
  const openOf = new Map(all.checkCounts.map((c) => [c.key, c.count]));
  return {
    mode,
    people: all.built.length,
    items: all.built.reduce((n, b) => n + b.digest.ownCount, 0),
    emails,
    failed: failures.length,
    checks: checks.map((c) => ({ key: c.key, open: openOf.get(c.key) ?? 0, ...(leftOut.has(c.key) ? { failed: true as const } : {}) })),
  };
}

// ------------------------------------------------------------
// The cron entry point
// ------------------------------------------------------------

export interface FixListRunResult {
  mode: FixListMode;
  skipped?: string;
  sync?: FixSyncResult | { skipped: string };
  digests?: FixDigestResult;
}

/**
 * From the 5-minute fast lane. Off: nothing at all. Otherwise: sync at most
 * every 15 minutes (so fixes drop off the page and the list during the day),
 * tell the admins once a day about a check that failed, then send today's
 * messages while the 10 AM window is open.
 */
export async function runFixList(now: Date = new Date()): Promise<FixListRunResult> {
  const mode = fixListMode();
  if (mode === "off") return { mode, skipped: "FIX_LIST_MODE is off" };
  const startedAt = Date.now();
  // A lease that is never given back paces the sync to once per 15 minutes.
  const synced = (await claimCronLease("fix-list:sync-pace", SYNC_EVERY_MS, now)) ? await syncFixList(now) : null;
  if (synced) await reportCheckFailures(synced, now);
  const sync = synced ?? { skipped: "Synced less than 15 minutes ago" };
  const leftOut = synced ? synced.checks.filter((c) => c.error).map((c) => c.key) : [];
  const digests = inDigestWindow(now) ? await sendFixListDigests(now, FIX_CHECKS, { startedAt, leftOut }) : undefined;
  return { mode, sync, ...(digests ? { digests } : {}) };
}

// ------------------------------------------------------------
// For the 7 PM sales report
// ------------------------------------------------------------

export interface FixListWeekOldPerson {
  userId: string;
  name: string;
  count: number;
  /** Whole days since the longest-waiting one was first reminded. */
  oldestDays: number;
}

/**
 * Per person: open, not-dismissed items whose current owner was first reminded
 * 7+ whole India days ago (firstNotifiedAt), and the longest of those. Never an
 * item not reminded yet. Most first.
 */
export async function fixListWeekOld(now: Date = new Date()): Promise<FixListWeekOldPerson[]> {
  // 7+ whole India days = first reminded before the start of the India day 6 days ago.
  const before = istDayWindow(now, -(REPORT_AFTER_DAYS - 1)).start;
  const rows = await prisma.fixListItem.findMany({
    where: { resolvedAt: null, dismissedAt: null, firstNotifiedAt: { lt: before } },
    select: { ownerUserId: true, firstNotifiedAt: true },
  });
  const by = new Map<string, { count: number; oldestDays: number }>();
  for (const r of rows) {
    const age = remindedDays(r.firstNotifiedAt, now);
    if (age === null || age < REPORT_AFTER_DAYS) continue;
    const p = by.get(r.ownerUserId) ?? { count: 0, oldestDays: 0 };
    p.count++;
    p.oldestDays = Math.max(p.oldestDays, age);
    by.set(r.ownerUserId, p);
  }
  if (by.size === 0) return [];
  const users = await prisma.user.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, name: true, email: true } });
  const nameOf = new Map(users.map((u) => [u.id, u.name?.trim() || u.email || "Unknown"]));
  return [...by]
    .map(([userId, p]) => ({ userId, name: nameOf.get(userId) ?? "Unknown", ...p }))
    .sort((a, b) => b.count - a.count || b.oldestDays - a.oldestDays || a.name.localeCompare(b.name));
}
