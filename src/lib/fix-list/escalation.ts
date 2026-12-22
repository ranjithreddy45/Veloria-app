// ============================================================
// Fix list: timing, escalation and the sync plan. Pure (no database).
// Spec: docs/fix-list/SPEC.md
//
// Age is counted in whole India calendar days: a problem that began at 9 PM
// yesterday is 1 day old at 10 AM today. The daily message goes out once a
// day at 10 AM, so counting calendar days keeps "3 days" meaning "the fourth
// morning it is on the list", whatever the time of day it began.
//
// Escalation counts from FixListItem.firstNotifiedAt (the first delivered
// morning message that listed it for its current owner), not from `since`: a
// backlog item still gives its owner 3 mornings before the manager hears and 7
// before the 7 PM report. Not reminded yet (null) = the owner only. `since`
// stays for display ("problem since").
// ============================================================

import { istDateKey, istDateOnly, istHour } from "@/lib/home/ist";
import type { FixCandidate, FixListMode, FixStage } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 0–2 days: the owner only. */
export const MANAGER_AFTER_DAYS = 3;
/** 7+ days: also in the 7 PM sales report. */
export const REPORT_AFTER_DAYS = 7;

/** The daily message goes out from 10:00; a missed tick retries until 11:59. */
export const DIGEST_HOUR_IST = 10;
export const DIGEST_LAST_HOUR_IST = 11;

/** India's calendar day as yyyy-mm-dd. Used for claims and lastNotifiedDay. */
export function fixListDay(now: Date): string {
  return istDateKey(now);
}

/** Whole India calendar days from `since` to `now`. Never negative. */
export function ageInDays(since: Date, now: Date): number {
  const days = Math.round((istDateOnly(now).getTime() - istDateOnly(since).getTime()) / DAY_MS);
  return Math.max(0, days);
}

/** Who hears about it, by age in whole days. */
export function fixStage(ageDays: number): FixStage {
  if (ageDays >= REPORT_AFTER_DAYS) return "OWNER_REPORT";
  if (ageDays >= MANAGER_AFTER_DAYS) return "MANAGER";
  return "OWNER";
}

/** Whole India days since the owner was first reminded; null = not reminded yet. */
export function remindedDays(firstNotifiedAt: Date | null | undefined, now: Date): number | null {
  return firstNotifiedAt ? ageInDays(firstNotifiedAt, now) : null;
}

/** Who hears about it: counted from the first delivered reminder. Not reminded yet = the owner only. */
export function escalationStage(firstNotifiedAt: Date | null | undefined, now: Date): FixStage {
  const d = remindedDays(firstNotifiedAt, now);
  return d === null ? "OWNER" : fixStage(d);
}

/** A send that has not answered in this long counts as failed. */
export const SEND_TIMEOUT_MS = 20_000;

/**
 * Wait for `work`, but give up after `ms` with an error. The work itself is not
 * cancelled (a late answer is ignored); the caller treats the timeout as a failure.
 */
export async function withTimeout<T>(work: Promise<T>, ms: number, what = "send"): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True from 10:00 to 11:59 India time. */
export function inDigestWindow(now: Date): boolean {
  const h = istHour(now);
  return h >= DIGEST_HOUR_IST && h <= DIGEST_LAST_HOUR_IST;
}

/** FIX_LIST_MODE: anything other than "preview" or "on" is "off". */
export function parseFixListMode(raw: string | undefined | null): FixListMode {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "preview" || v === "on" ? v : "off";
}

/** Email addresses from a comma / space list, lower-cased, de-duplicated. */
export function emailList(raw: string | undefined | null): string[] {
  return [
    ...new Set(
      (raw ?? "")
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)),
    ),
  ];
}

// ------------------------------------------------------------
// Sync plan: what one check's run means for its FixListItem rows.
// ------------------------------------------------------------

/** A FixListItem row as the sync needs it. */
export interface ExistingFixRow {
  id: string;
  recordId: string;
  recordType: string;
  ownerUserId: string;
  label: string;
  href: string;
  resolvedAt: Date | null;
}

export interface FixRowCreate {
  checkKey: string;
  recordType: string;
  recordId: string;
  ownerUserId: string;
  label: string;
  href: string;
  since: Date;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export interface FixRowUpdate {
  id: string;
  data: {
    recordType: string;
    ownerUserId: string;
    label: string;
    href: string;
    lastSeenAt: Date;
    /** Only when a resolved problem came back. */
    resolvedAt?: null;
    since?: Date;
    /** Reset when the owner changes or a fixed problem comes back: the new owner's clock starts at their first reminder. */
    firstNotifiedAt?: null;
  };
}

export interface FixSyncPlan {
  creates: FixRowCreate[];
  /** Rows whose owner / label / link changed, or that came back after being fixed. */
  updates: FixRowUpdate[];
  /** Open rows found again with nothing changed: only lastSeenAt moves. */
  touchIds: string[];
  /** Open rows still a problem but with no owner right now (skipped): only lastSeenAt moves; never resolved. */
  keptIds: string[];
  /** Open rows the check no longer finds: fixed now. */
  resolveIds: string[];
}

/**
 * Plan the writes for one check that ran without error. A check that threw
 * must not be planned at all: it resolves nothing. Dismissed rows are planned
 * like any other; the plan never touches dismissedAt, so a dismissal stays.
 *
 * Skipped records (`skippedRecordIds`, plus any candidate with no owner) are
 * still a problem with nobody to chase right now: an open row for one keeps its
 * owner, since and reminder clock (only lastSeenAt moves) and is never resolved;
 * no row is created or re-opened for one until the check names an owner.
 */
export function planFixSync(
  checkKey: string,
  candidates: readonly FixCandidate[],
  existing: readonly ExistingFixRow[],
  now: Date,
  skippedRecordIds: readonly string[] = [],
): FixSyncPlan {
  // One candidate per record; the first with an owner wins.
  const found = new Map<string, FixCandidate>();
  const skipped = new Set(skippedRecordIds.filter(Boolean));
  for (const c of candidates) {
    if (!c?.recordId) continue;
    if (!c.ownerUserId) skipped.add(c.recordId);
    else if (!found.has(c.recordId)) found.set(c.recordId, c);
  }
  for (const id of found.keys()) skipped.delete(id);
  const byRecord = new Map(existing.map((r) => [r.recordId, r]));

  const plan: FixSyncPlan = { creates: [], updates: [], touchIds: [], keptIds: [], resolveIds: [] };
  for (const c of found.values()) {
    const since = c.since && !Number.isNaN(c.since.getTime()) && c.since <= now ? c.since : now;
    const row = byRecord.get(c.recordId);
    if (!row) {
      plan.creates.push({
        checkKey,
        recordType: c.recordType,
        recordId: c.recordId,
        ownerUserId: c.ownerUserId,
        label: c.label,
        href: c.href,
        since,
        firstSeenAt: now,
        lastSeenAt: now,
      });
      continue;
    }
    const fresh = { recordType: c.recordType, ownerUserId: c.ownerUserId, label: c.label, href: c.href, lastSeenAt: now };
    if (row.resolvedAt) {
      plan.updates.push({ id: row.id, data: { ...fresh, resolvedAt: null, since, firstNotifiedAt: null } });
    } else if (row.ownerUserId !== c.ownerUserId) {
      plan.updates.push({ id: row.id, data: { ...fresh, firstNotifiedAt: null } });
    } else if (row.recordType !== c.recordType || row.label !== c.label || row.href !== c.href) {
      plan.updates.push({ id: row.id, data: fresh });
    } else {
      plan.touchIds.push(row.id);
    }
  }
  for (const r of existing) {
    if (r.resolvedAt || found.has(r.recordId)) continue;
    if (skipped.has(r.recordId)) plan.keptIds.push(r.id);
    else plan.resolveIds.push(r.id);
  }
  return plan;
}
