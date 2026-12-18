// ============================================================
// How often the safety-net poll actually runs.
// ------------------------------------------------------------
// The webhook is the real-time path. This poll only exists to catch what the
// webhook missed, so it runs on the 5-minute lane but does real work at most
// every 15 minutes — polling every 5 would spend three Graph calls to find
// nothing, three hundred times a day.
//
// The clock lives in CronRunLog rather than in memory, because there are four
// workers and a restart would otherwise reset it.
// ============================================================

import { prisma } from "@/lib/prisma";

import { runMetaBackfill, type BackfillSummary } from "./backfill";
import { getMetaCredentials } from "./graph";

export const BACKFILL_LANE = "meta-backfill";
const MIN_GAP_MS = 15 * 60 * 1000;

/**
 * True when Meta lead ads are simply not set up: no page token saved anywhere
 * AND nothing arriving from Meta. A lead notice that reached the webhook in the
 * last week means Meta is sending and we cannot fetch, which is an outage, so
 * that case is never treated as "not connected". Any doubt (a failed read)
 * counts as connected, so the checks still run and still alert.
 */
export async function metaNotConnected(): Promise<boolean> {
  try {
    const creds = await getMetaCredentials();
    if (creds.pageAccessToken) return false;
    const arriving = await prisma.metaLeadJob.count({
      where: { createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
    });
    return arriving === 0;
  } catch {
    return false;
  }
}

export async function maybeRunMetaBackfill(
  options?: { force?: boolean; hours?: number }
): Promise<BackfillSummary | { skipped: true; nextDueInMinutes: number }> {
  if (!options?.force) {
    const last = await prisma.cronRunLog
      .findFirst({ where: { lane: BACKFILL_LANE }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })
      .catch(() => null);
    if (last) {
      const elapsed = Date.now() - last.createdAt.getTime();
      if (elapsed < MIN_GAP_MS) {
        return { skipped: true, nextDueInMinutes: Math.ceil((MIN_GAP_MS - elapsed) / 60000) };
      }
    }
  }

  // Nothing to poll with until a page token is saved. Running anyway wrote a
  // FAILURE row every 15 minutes, about ninety a day, which filled the System
  // Health page and pushed the real lanes off it. A forced run (an admin asking
  // for it by hand) still goes through and reports the missing token.
  if (!options?.force && (await metaNotConnected())) {
    return { skipped: true, nextDueInMinutes: 15 };
  }

  const started = Date.now();
  const summary = await runMetaBackfill({ hours: options?.hours ?? 72 });

  await prisma.cronRunLog
    .create({
      data: {
        lane: BACKFILL_LANE,
        status: summary.ok ? (summary.errors > 0 ? "PARTIAL" : "SUCCESS") : "FAILURE",
        total: summary.seen,
        failed: summary.errors,
        durationMs: Date.now() - started,
        results: {
          forms: summary.forms,
          captured: summary.captured,
          duplicates: summary.duplicates,
          skipped: summary.skipped,
          note: summary.note ?? null,
        },
      },
    })
    .catch(() => undefined);

  return summary;
}
