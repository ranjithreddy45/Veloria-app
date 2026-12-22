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
import type { FixCheck, FixListMode } from "./types";
import {
  DIGEST_LAST_HOUR_IST,
  REPORT_AFTER_DAYS,
  ageInDays,
  emailList,
  fixListDay,
  fixStage,
  inDigestWindow,
  parseFixListMode,
  planFixSync,
} from "./escalation";
import {
  FIX_LIST_PATH,
  buildDigest,
  buildPreviewEmail,
  fixListAppUrl,
  planRecipients,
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
// message (email + bell + WhatsApp) listing what they must fix; at 3+ days
// their manager hears too. Claimed once per reader per day (CronLaneLease,
// insert-if-absent), so a doubled run never sends twice.
//
// FIX_LIST_MODE: off (default) does nothing at all; preview sends one combined
// email to FIX_LIST_PREVIEW_TO only (no staff bell or WhatsApp, lastNotifiedDay
// untouched); on sends to staff.
// ============================================================

const SYNC_EVERY_MS = 15 * 60 * 1000;
const MANAGEMENT_ROLES = ["MANAGEMENT", "CEO"] as const;

export function fixListMode(): FixListMode {
  return parseFixListMode(process.env.FIX_LIST_MODE);
}

// ------------------------------------------------------------
// Sync
// ------------------------------------------------------------

export interface FixCheckSyncResult {
  key: string;
  found?: number;
  created: number;
  updated: number;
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
    let candidates;
    try {
      candidates = (await check.find(now)).filter((c) => c && c.recordId && c.ownerUserId);
    } catch (e) {
      // Resolve nothing: a broken check must not look like everything got fixed.
      r.error = e instanceof Error ? e.message : "unknown";
      console.error(`[FIX_LIST] check ${check.key} failed; nothing resolved for it`, e);
      continue;
    }
    r.found = candidates.length;
    try {
      const foundIds = [...new Set(candidates.map((c) => c.recordId))];
      const existing = await prisma.fixListItem.findMany({
        where: {
          checkKey: check.key,
          OR: [{ resolvedAt: null }, ...chunks(foundIds).map((ids) => ({ recordId: { in: ids } }))],
        },
        select: { id: true, recordId: true, recordType: true, ownerUserId: true, label: true, href: true, resolvedAt: true },
      });
      const plan = planFixSync(check.key, candidates, existing, now);
      for (const part of chunks(plan.creates)) {
        r.created += (await prisma.fixListItem.createMany({ data: part, skipDuplicates: true })).count;
      }
      for (const u of plan.updates) {
        await prisma.fixListItem.update({ where: { id: u.id }, data: u.data });
        r.updated++;
      }
      for (const ids of chunks(plan.touchIds)) {
        await prisma.fixListItem.updateMany({ where: { id: { in: ids } }, data: { lastSeenAt: now } });
      }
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
  recipients: number;
  emails: number;
  bells: number;
  whatsapps: number;
  failed: number;
}

/** Claim a send for today. False = already sent (or being sent) today. */
async function claim(lane: string, until: Date): Promise<boolean> {
  const { count } = await prisma.cronLaneLease.createMany({ data: [{ lane, leaseUntil: until }], skipDuplicates: true });
  return count === 1;
}

async function giveBack(lane: string): Promise<void> {
  await prisma.cronLaneLease.deleteMany({ where: { lane } }).catch(() => undefined);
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

interface Built {
  user: { id: string; name: string | null; email: string; phone: string | null };
  digest: PersonDigest;
}

/** Everyone's message for today, built from the open, not-dismissed items. */
async function buildAll(now: Date, checks: readonly FixCheck[]): Promise<Built[]> {
  const open = await prisma.fixListItem.findMany({
    where: { resolvedAt: null, dismissedAt: null },
    select: { id: true, checkKey: true, ownerUserId: true, label: true, href: true, since: true },
  });
  if (open.length === 0) return [];
  const escalated = [...new Set(open.filter((i) => fixStage(ageInDays(i.since, now)) !== "OWNER").map((i) => i.ownerUserId))];
  const managers = await managersFor(escalated);
  const plans = planRecipients(open, managers, now);

  const ids = [...new Set([...plans.keys(), ...open.map((i) => i.ownerUserId)])];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, phone: true, isActive: true } });
  const userOf = new Map(users.map((u) => [u.id, u]));
  const nameOf = (id: string) => {
    const u = userOf.get(id);
    return u?.name?.trim() || u?.email || "Unknown";
  };

  const info: DigestCheckInfo[] = checks.map((c) => ({ key: c.key, title: c.title, howToFix: c.howToFix }));
  const appUrl = fixListAppUrl();
  const label = dayLabel(now);
  const out: Built[] = [];
  for (const [uid, plan] of plans) {
    const u = userOf.get(uid);
    if (!u?.isActive) continue; // an inactive login gets nothing; their manager still hears at 3+ days
    const team = [...plan.team].map(([ownerId, items]) => ({ userId: ownerId, name: nameOf(ownerId), items }));
    if (plan.own.length === 0 && team.length === 0) continue;
    out.push({
      user: { id: u.id, name: u.name, email: u.email, phone: u.phone },
      digest: buildDigest({ name: nameOf(uid), dayLabel: label, items: plan.own, team, checks: info, appUrl }),
    });
  }
  return out.sort((a, b) => b.digest.ownCount - a.digest.ownCount || (a.user.name ?? "").localeCompare(b.user.name ?? ""));
}

/** Send today's messages to everyone who has not had one. Idempotent per India day. */
export async function sendFixListDigests(now: Date = new Date(), checks: readonly FixCheck[] = FIX_CHECKS): Promise<FixDigestResult> {
  const mode = fixListMode();
  const none = { recipients: 0, emails: 0, bells: 0, whatsapps: 0, failed: 0 };
  if (mode === "off") return { mode, skipped: "FIX_LIST_MODE is off", ...none };
  if (!inDigestWindow(now)) return { mode, skipped: "Sends from 10:00 to 11:59 India time", ...none };

  const day = fixListDay(now);
  const until = new Date(istDayWindow(now).end.getTime() + 24 * 60 * 60 * 1000);
  const emailOn = isEmailConfigured();

  if (mode === "preview") {
    const to = emailList(process.env.FIX_LIST_PREVIEW_TO);
    if (to.length === 0) return { mode, day, skipped: "No preview address set (FIX_LIST_PREVIEW_TO)", ...none };
    if (!emailOn) return { mode, day, skipped: "Email is not set up", ...none };
    const lanes = to.map((e) => `fix-list:${day}:preview:${e}`);
    const done = new Set((await prisma.cronLaneLease.findMany({ where: { lane: { in: lanes } }, select: { lane: true } })).map((l) => l.lane));
    if (lanes.every((l) => done.has(l))) return { mode, day, ...none };

    const built = await buildAll(now, checks);
    if (built.length === 0) return { mode, day, skipped: "Nothing to fix for anyone", ...none };
    const template = process.env.FIX_LIST_WHATSAPP_TEMPLATE?.trim() || null;
    const entries: PreviewEntry[] = built.map((b) => ({
      name: b.user.name?.trim() || b.user.email,
      email: b.user.email,
      channels: ["email", "bell", ...(template && b.digest.whatsapp && phoneOf(b.user.phone) ? ["WhatsApp"] : [])],
      digest: b.digest,
    }));
    const preview = buildPreviewEmail(entries, dayLabel(now), fixListAppUrl());
    let emails = 0;
    const failures: string[] = [];
    for (let i = 0; i < to.length; i++) {
      if (done.has(lanes[i]) || !(await claim(lanes[i], until))) continue;
      const res = await sendEmail({ to: to[i], subject: preview.subject, html: preview.html }).catch((e) => ({
        success: false,
        error: e instanceof Error ? e.message : "unknown",
      }));
      if (res.success) emails++;
      else {
        await giveBack(lanes[i]);
        failures.push(`preview ${to[i]}: ${"error" in res ? res.error : "failed"}`);
      }
    }
    if (failures.length) console.error("[FIX_LIST] preview send failed, will retry", failures);
    return { mode, day, recipients: built.length, emails, bells: 0, whatsapps: 0, failed: failures.length };
  }

  // ---- on ----------------------------------------------------------------
  const built = await buildAll(now, checks);
  if (built.length === 0) return { mode, day, skipped: "Nothing to fix for anyone", ...none };
  const lane = (uid: string) => `fix-list:${day}:${uid}`;
  const done = new Set(
    (await prisma.cronLaneLease.findMany({ where: { lane: { in: built.map((b) => lane(b.user.id)) } }, select: { lane: true } })).map((l) => l.lane),
  );
  const template = process.env.FIX_LIST_WHATSAPP_TEMPLATE?.trim() || null;
  const language = process.env.FIX_LIST_WHATSAPP_LANG?.trim() || "en";

  let recipients = 0;
  let emails = 0;
  let bells = 0;
  let whatsapps = 0;
  const failures: string[] = [];

  for (const { user, digest } of built) {
    const key = lane(user.id);
    if (done.has(key) || !(await claim(key, until))) continue;
    let delivered = false;
    const who = user.name?.trim() || user.id;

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
      bells++;
      delivered = true;
    } catch (e) {
      failures.push(`bell ${who}: ${e instanceof Error ? e.message : "failed"}`);
    }

    if (emailOn && user.email) {
      const res = await sendEmail({ to: user.email, subject: digest.subject, html: digest.html }).catch((e) => ({
        success: false,
        error: e instanceof Error ? e.message : "unknown",
      }));
      if (res.success) {
        emails++;
        delivered = true;
      } else failures.push(`email ${who}: ${"error" in res ? res.error : "failed"}`);
    }

    const phone = template && digest.whatsapp ? phoneOf(user.phone) : null;
    if (template && digest.whatsapp && phone) {
      const res = await sendWhatsApp({
        to: phone,
        template,
        language,
        // Positional {{1}} name, {{2}} count, {{3}} link: insertion order is the
        // template's order (AiSensy and Meta both send Object.values in order).
        params: { name: digest.whatsapp.name, count: digest.whatsapp.count, link: digest.whatsapp.link },
      }).catch((e) => ({ success: false, error: e instanceof Error ? e.message : "unknown" }));
      if (res.success) {
        whatsapps++;
        delivered = true;
      } else failures.push(`WhatsApp ${who} …${phone.slice(-4)}: ${"error" in res ? res.error : "failed"}`);
    }

    if (!delivered) {
      // Nothing reached them: give the claim back so the next tick tries again.
      await giveBack(key);
      continue;
    }
    recipients++;
    for (const ids of chunks(digest.itemIds)) {
      await prisma.fixListItem.updateMany({ where: { id: { in: ids } }, data: { lastNotifiedDay: day } }).catch((e) => {
        console.error("[FIX_LIST] could not mark items as notified", e);
      });
    }
  }

  if (failures.length > 0 && istHour(now) >= DIGEST_LAST_HOUR_IST && (await claim(`fix-list:${day}:alerted`, until))) {
    await reportSystemFailure({
      area: "CRM fix list",
      title: `The daily fix list had ${failures.length} failed send${failures.length === 1 ? "" : "s"}`,
      detail: failures.join("; ").slice(0, 900),
    });
  } else if (failures.length > 0) {
    console.error("[FIX_LIST] some sends failed", failures);
  }

  return { mode, day, recipients, emails, bells, whatsapps, failed: failures.length };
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
 * then send today's messages while the 10 AM window is open.
 */
export async function runFixList(now: Date = new Date()): Promise<FixListRunResult> {
  const mode = fixListMode();
  if (mode === "off") return { mode, skipped: "FIX_LIST_MODE is off" };
  // A lease that is never given back paces the sync to once per 15 minutes.
  const sync = (await claimCronLease("fix-list:sync-pace", SYNC_EVERY_MS, now))
    ? await syncFixList(now)
    : { skipped: "Synced less than 15 minutes ago" };
  const digests = inDigestWindow(now) ? await sendFixListDigests(now) : undefined;
  return { mode, sync, ...(digests ? { digests } : {}) };
}

// ------------------------------------------------------------
// For the 7 PM sales report
// ------------------------------------------------------------

export interface FixListWeekOldPerson {
  userId: string;
  name: string;
  count: number;
  oldestDays: number;
}

/** Per person: open, not-dismissed items aged 7+ days, and the oldest one's age. Most first. */
export async function fixListWeekOld(now: Date = new Date()): Promise<FixListWeekOldPerson[]> {
  // Age >= 7 whole India days = began before the start of the India day 6 days ago.
  const before = istDayWindow(now, -(REPORT_AFTER_DAYS - 1)).start;
  const rows = await prisma.fixListItem.findMany({
    where: { resolvedAt: null, dismissedAt: null, since: { lt: before } },
    select: { ownerUserId: true, since: true },
  });
  const by = new Map<string, { count: number; oldestDays: number }>();
  for (const r of rows) {
    const age = ageInDays(r.since, now);
    if (age < REPORT_AFTER_DAYS) continue;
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
