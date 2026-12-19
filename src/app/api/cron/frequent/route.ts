import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { runCronLane } from "@/lib/cron/run-lane";

export const maxDuration = 120;

// ============================================================
// FREQUENT cron lane — the time-sensitive jobs that must NOT wait for the
// daily 2 AM batch. Scheduled hourly in vercel.json (runs at its real cadence
// on Vercel Pro; throttled to daily on Hobby — still correct, just slower).
// Records a CronRunLog heartbeat and alerts admins on any failure.
// ============================================================

const JOBS = [
  "fast", // first-response SLA escalation + cadence steps/exits + overdue tasks
  "escalation-check", // overdue escalation sweep
  "support-sla", // support tickets past their priority SLA
  "acq-sla", // BD/acquisition first-contact SLA + re-engagement
  "rep-availability", // refresh openLeadCount + auto-offline idle reps (smart-routing)
  "quote-nudge", // viewed-but-unpaid 24h quote nudge (one-shot via QuoteShareLink.silentNudgeFiredAt; NOT quote-silent-nudge)
  "event-interval-reminders", // 48/24/12/4h pre-event reminders (vendor/guest/property) + T-1h readiness check
  "lapsed-hold-release", // unpaid HOLDs past holdExpiresAt → CANCELLED + PublicHold EXPIRED; never a hold with any payment (src/lib/holds/lapsed-hold.ts)
  "sync-callvibe", // pull CallVibe call records (CallVibe cannot push to us)
  "claim-routes", // give in-flight reimbursement claims without an approval chain one (src/lib/hr/claim-workflow.ts)
  "sales-team-sort", // give Unsorted leads their sales team once the event type names one (src/lib/crm/sales-team-db.ts)
  "follow-up-digest", // from 9 am IST, one notice per rep with follow-ups due today/overdue (src/lib/crm/follow-up-digest.ts)
  "sales-points", // points for quotations, site visits and advances, paid from the records (src/lib/crm/sales-points.server.ts)
] as const;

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

  const summary = await runCronLane("frequent", JOBS, expected);
  return NextResponse.json({ success: true, ranAt: new Date().toISOString(), ...summary });
}
