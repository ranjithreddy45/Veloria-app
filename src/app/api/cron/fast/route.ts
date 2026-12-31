import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { processDueCadenceSteps } from "@/lib/cadence-executor";
import {
  processCadenceExits,
  escalateLeadSlaBreaches,
  escalateOverdueTasks,
} from "@/lib/lead-pipeline";
import { escalateAcqLeadSlaBreaches } from "@/lib/acq/sla-escalation";
import { runSlaWarRoomEscalation } from "@/lib/sla/war-room-escalation";
import { sendEventDayTaskReminders } from "@/lib/ops/event-reminders";
import { releaseLapsedHolds } from "@/lib/holds/release-lapsed-holds";
import { processDueCallVibePushJobs } from "@/lib/integrations/callvibe/push";
import { processDueLeadAlerts } from "@/lib/crm/new-lead-alert";
import { sendMissedFollowUpAlerts } from "@/lib/crm/follow-up-missed";
import { refreshLeaderItems } from "@/lib/sales-ops/leader-items.server";
import { retryDueNewLeadWhatsApps } from "@/lib/crm/new-lead-whatsapp";
import { backfillLeadAreas } from "@/lib/crm/area-backfill";
import { drainMetaLeadJobs } from "@/lib/meta/queue";
import { maybeRunMetaBackfill } from "@/lib/meta/schedule";
import { claimCronLease, releaseCronLease, withCronLease } from "@/lib/cron/lease";
import { runHrOpsTick } from "@/lib/hr-ops/server/tick";
import { sendDailySalesReport } from "@/lib/crm/daily-sales-report.server";
import { runFixList } from "@/lib/fix-list/run.server";
import { watchWhatsAppChats } from "@/lib/front-desk/chat-watch.server";
import { sweepWaitingCustomers } from "@/lib/front-desk/waiting.server";
import { sendMissedCallReplies } from "@/lib/front-desk/missed-call-reply.server";

export const maxDuration = 120;

// ============================================================
// Fast cron — the time-sensitive sweep (speed-to-lead)
// ============================================================
// Bundles everything that must run far more often than once a day:
//   • advance due cadence steps          (relentless follow-up)
//   • exit cadences whose prospect replied (don't over-message)
//   • escalate breached first-response SLAs (speed-to-lead)
//   • escalate overdue follow-up tasks
//   • release lapsed date holds           (the database agrees with availability)
//
// Drive it every 1–5 minutes. On Vercel Pro add a per-minute cron in
// vercel.json (`*/2 * * * *`). On Hobby (capped at daily crons), point a
// free external pinger (cron-job.org / GitHub Actions) at:
//   GET /api/cron/fast   Authorization: Bearer <CRON_SECRET>
// It is also invoked once daily by /api/cron/daily as a floor.

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const expected = `Bearer ${process.env.CRON_SECRET}`;
  if (
    !authHeader ||
    !process.env.CRON_SECRET ||
    authHeader.length !== expected.length ||
    !timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected))
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // The fast job runs every ~5 min on its own AND inside the hourly lane; only
  // one may run at a time, or its senders (SLA escalations, cadences) double up.
  const holder = await claimCronLease("job:fast", FAST_LEASE_MS);
  if (!holder) {
    console.warn("[CRON_LANE_SKIPPED] fast: another run is in progress");
    return NextResponse.json({ success: true, skipped: true });
  }
  try {
    return await runFast();
  } finally {
    await releaseCronLease("job:fast", holder);
  }
}

/** Longer than this route's maxDuration (120s). */
const FAST_LEASE_MS = 4 * 60 * 1000;

async function runFast() {
  const results: Record<string, unknown> = {};

  try {
    // Meta leads: drain whatever the webhook queued but could not fetch (a slow
    // Graph call, a token replaced mid-flight). Cheap when the queue is empty,
    // and it is what stops a failed fetch becoming a lost lead.
    results.metaLeadQueue = await drainMetaLeadJobs(50);
  } catch (e) {
    results.metaLeadQueue = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // The safety-net poll, paced to roughly every 15 minutes inside this
    // 5-minute lane. Catches anything Meta never delivered at all.
    results.metaBackfill = await maybeRunMetaBackfill();
  } catch (e) {
    results.metaBackfill = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    results.cadenceSteps = await processDueCadenceSteps();
  } catch (e) {
    results.cadenceSteps = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    results.cadenceExits = await processCadenceExits();
  } catch (e) {
    results.cadenceExits = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    results.slaEscalations = await escalateLeadSlaBreaches();
  } catch (e) {
    results.slaEscalations = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    results.slaTieredEscalations = await runSlaWarRoomEscalation();
  } catch (e) {
    results.slaTieredEscalations = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    results.overdueTaskEscalations = await escalateOverdueTasks();
  } catch (e) {
    results.overdueTaskEscalations = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    results.bdSlaEscalations = await escalateAcqLeadSlaBreaches();
  } catch (e) {
    results.bdSlaEscalations = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // Day-of "your task starts soon" nudges (one-shot via reminderSentAt). On the
    // fast lane so the ~45-min lead window is honoured (5-min external cadence).
    results.eventTaskReminders = await sendEventDayTaskReminders();
  } catch (e) {
    results.eventTaskReminders = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // Unpaid HOLDs past holdExpiresAt → CANCELLED (and their PublicHold →
    // EXPIRED), so the bookings calendar, reports and the team's booking form
    // agree with the availability views within minutes. Guarded by the one
    // lapsed-hold rule (src/lib/holds/lapsed-hold.ts): never a hold with any
    // money, a proof awaiting verification, or a checkout in flight.
    // Idempotent, so overlapping with the frequent lane's lapsed-hold-release
    // job is safe.
    results.lapsedHoldRelease = await releaseLapsedHolds();
  } catch (e) {
    results.lapsedHoldRelease = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // CallVibe lead pushes waiting for a retry (first attempts run right after
    // the request that queued them). A CallVibe outage leaves jobs in RETRY —
    // that is not a lane failure, so only a crash of the sweep itself counts.
    results.callvibePush = await processDueCallVibePushJobs({ budgetMs: 45_000 });
  } catch (e) {
    results.callvibePush = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // New-lead group emails that failed or were cut short (a mail outage, a
    // restart mid-send) are retried here until they go out. A mail outage leaves
    // rows waiting — not a lane failure, so only a crash of the sweep counts.
    results.leadAlerts = await processDueLeadAlerts(20);
  } catch (e) {
    results.leadAlerts = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // A follow-up that passed 30 min ago with no call or note: tell the rep;
    // at 3 hours, the Sales Heads (src/lib/crm/follow-up-missed.ts). Never
    // writes to a lead; each alert is sent once.
    results.missedFollowUps = await sendMissedFollowUpAlerts();
  } catch (e) {
    results.missedFollowUps = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // The Head of Sales' list of missed follow-ups. Does nothing while the
    // sales_accountability switch is off. Sends nothing.
    results.salesLeaderItems = await refreshLeaderItems();
  } catch (e) {
    results.salesLeaderItems = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // Ask AiSensy who is waiting for a reply. First, so the sweep below sees
    // chats a person has taken over. Off until CHAT_WATCH_MODE is set.
    results.whatsAppChats = await withCronLease("job:whatsapp-chat-watch", 4 * 60 * 1000, () => watchWhatsAppChats()).then((r) =>
      r.ran ? r.value : { skipped: "Another run is in progress" },
    );
  } catch (e) {
    results.whatsAppChats = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // A customer who asked the WhatsApp AI agent for a person: close the ones
    // answered, tell the Head of Sales about the ones nobody answered in 10
    // working minutes. Off until CUSTOMER_WAITING_MODE=on.
    results.customerWaiting = await sweepWaitingCustomers();
  } catch (e) {
    results.customerWaiting = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // "Sorry we missed your call" to customers we already know (the call push
    // sends it first; this is the backstop). Off until MISSED_CALL_REPLY_MODE is set.
    results.missedCallReplies = await sendMissedCallReplies();
  } catch (e) {
    results.missedCallReplies = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // The 7 PM sales report by email + WhatsApp (src/lib/crm/daily-sales-report.server.ts).
    // Waits until 7 PM India time; each person gets it once a day.
    results.dailySalesReport = await withCronLease("job:daily-sales-report", 4 * 60 * 1000, () => sendDailySalesReport()).then((r) =>
      r.ran ? r.value : { skipped: "Another run is in progress" },
    );
  } catch (e) {
    results.dailySalesReport = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  // Managers' WhatsApp for new website / Google leads: one retry, and any send
  // a restart cut short. Never throws.
  results.leadWhatsApp = await retryDueNewLeadWhatsApps();
  try {
    // HR-ops follow-up (docs/hr-ops): reminders, delay explanations, escalations
    // and the message outbox. Keyed deliveries make a double run harmless; the
    // lease stops two runs overlapping. Skips itself while HR tasks are off.
    results.hrOps = await withCronLease("job:hr-ops", 3 * 60 * 1000, () => runHrOpsTick()).then((r) =>
      r.ran ? r.value : { skipped: "Another run is in progress" },
    );
  } catch (e) {
    results.hrOps = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // One-time fill of Lead.area on older leads (crm/area-backfill); a no-op
    // once every lead has been read.
    results.leadAreas = await backfillLeadAreas(500);
  } catch (e) {
    results.leadAreas = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }
  try {
    // The CRM fix list (src/lib/fix-list/run.server.ts): re-check every 15
    // minutes, and at 10 AM India time remind each person once a day of what
    // they must fix. Writes only FixListItem. Does nothing while FIX_LIST_MODE is off.
    // Last in the lane: it stops starting new people after 120 s (the rest go
    // on the next tick), so it must not hold up the time-sensitive jobs above.
    results.fixList = await withCronLease("job:fix-list", 4 * 60 * 1000, () => runFixList()).then((r) =>
      r.ran ? r.value : { skipped: "Another run is in progress" },
    );
  } catch (e) {
    results.fixList = `error: ${e instanceof Error ? e.message : "unknown"}`;
  }

  // Surface partial failures with a non-2xx so the lane orchestrator
  // (runCronLane) counts it as failed and alerts admins — otherwise a broken
  // SLA/cadence task reports success and goes unnoticed.
  const failed = Object.values(results).filter(
    (v) => typeof v === "string" && v.startsWith("error:")
  );
  return NextResponse.json(
    { success: failed.length === 0, ranAt: new Date().toISOString(), results },
    { status: failed.length > 0 ? 500 : 200 }
  );
}
