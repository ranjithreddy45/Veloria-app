// ============================================================
// One HR-ops cron tick (fast lane, every 5 minutes, under a lease): each part
// runs only while its switch is on, one failing part doesn't stop the others,
// and every message goes through the outbox.
// ============================================================

import { prisma } from "@/lib/prisma";
import { ensureHrOpsGuards } from "../db-guards";
import { autoCompleteChecklists, generateChecklists, generateRecurringTasks, markMissed } from "./checklists";
import { drainDeliveries, enqueue, evaluateAll, type Message } from "./engine-runner";
import { evaluateEodAll } from "./eod-runner";
import { isHrOpsFlagOn } from "./flags";
import { runHireReviews } from "./hire-reviews";
import { runIntegrityDaily, runIntegrityFast } from "./integrity-scan";
import { evaluateRecruitmentAll } from "./recruitment";
import { runReportSchedules } from "./report-jobs";
import { runMonthlySnapshots } from "./scorecard-jobs";
import { runFinanceOpsTick } from "@/lib/finance-ops/server/chase-runner";

export async function runHrOpsTick(now = new Date()): Promise<Record<string, unknown>> {
  const [tasks, checklists, eod, recruitment, hireReviews, scorecard, integrity, reports, finance] = await Promise.all([
    isHrOpsFlagOn("tasks"), isHrOpsFlagOn("checklists"), isHrOpsFlagOn("eod"), isHrOpsFlagOn("recruitment"),
    isHrOpsFlagOn("hire_reviews"), isHrOpsFlagOn("scorecard"), isHrOpsFlagOn("integrity"), isHrOpsFlagOn("reports"),
    isHrOpsFlagOn("finance_ops"),
  ]);
  if (!tasks && !checklists && !eod && !recruitment && !hireReviews && !scorecard && !integrity && !reports && !finance) return { skipped: "HR-ops is switched off" };
  // S-6: after a deploy that bumps GUARDS_VERSION, install the new guards before any step writes (cheap when the marker matches).
  await ensureHrOpsGuards(prisma);
  const out: Record<string, unknown> = {};
  const errors: string[] = [];
  const messages: Message[] = [];
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      const r = await fn();
      if (r && typeof r === "object" && !Array.isArray(r)) Object.assign(out, r);
    } catch (e) {
      console.error(`[HR_OPS_TICK] ${name}`, e);
      errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  if (tasks) await step("tasks", () => evaluateAll(now));
  if (checklists) {
    await step("generate", () => generateChecklists(now));
    await step("auto", () => autoCompleteChecklists(now));
    await step("missed", () => markMissed(now));
  }
  // Recurring tasks are HR tasks (spec 3.4): they follow the tasks switch alone.
  if (tasks) await step("recurring", async () => { const m = await generateRecurringTasks(now); messages.push(...m); return { recurringTasks: m.length }; });
  if (eod) await step("eod", async () => { const m = await evaluateEodAll(now); messages.push(...m); return { eodMessages: m.length }; });
  if (recruitment) {
    await step("recruitment", async () => {
      const r = await evaluateRecruitmentAll(now);
      messages.push(...r.messages);
      return { recruitmentFlagsRaised: r.flagsRaised, recruitmentFlagsResolved: r.flagsResolved, recruitmentHardMatches: r.hardMatches, recruitmentMessages: r.messages.length };
    });
  }
  // Phase 5 (each behind its own switch). Scores are never sent anywhere but the outbox's title-and-link messages.
  if (hireReviews) {
    await step("hire-reviews", async () => {
      const r = await runHireReviews(now);
      messages.push(...r.messages);
      return { reviewsScheduled: r.scheduled, hireLinksBackfilled: r.linked, reviewMessages: r.messages.length };
    });
  }
  if (scorecard) {
    await step("scorecard", async () => {
      const r = await runMonthlySnapshots(now);
      messages.push(...r.messages);
      return { scorecardSnapshots: r.snapshots };
    });
  }
  if (integrity) {
    await step("integrity", async () => {
      const f = await runIntegrityFast(now);
      const d = await runIntegrityDaily(now);
      messages.push(...f.messages, ...d.messages);
      return { integrityFlagsRaised: f.raised + d.raised };
    });
  }
  // Phase 6: scheduled reports (title and link only; their own outbox rows, one per recipient and channel).
  if (reports) await step("reports", () => runReportSchedules(now));
  // finance-ops step 3 (docs/finance-ops/STEP3.md): chasing, customer reminders, matching. Queues its own messages.
  if (finance) await step("finance", () => runFinanceOpsTick(now));
  if (messages.length) await step("enqueue", async () => ({ queuedExtra: (await enqueue(messages, now)).length }));
  await step("drain", () => drainDeliveries(now));
  if (errors.length) throw new Error(`HR-ops tick: ${errors.join("; ")}`);
  return out;
}
