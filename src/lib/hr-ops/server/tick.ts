// ============================================================
// One HR-ops cron tick (fast lane, every 5 minutes, under a lease): each part
// runs only while its switch is on, one failing part doesn't stop the others,
// and every message goes through the outbox.
// ============================================================

import { autoCompleteChecklists, generateChecklists, generateRecurringTasks, markMissed } from "./checklists";
import { drainDeliveries, enqueue, evaluateAll, type Message } from "./engine-runner";
import { evaluateEodAll } from "./eod-runner";
import { isHrOpsFlagOn } from "./flags";
import { evaluateRecruitmentAll } from "./recruitment";

export async function runHrOpsTick(now = new Date()): Promise<Record<string, unknown>> {
  const [tasks, checklists, eod, recruitment] = await Promise.all([isHrOpsFlagOn("tasks"), isHrOpsFlagOn("checklists"), isHrOpsFlagOn("eod"), isHrOpsFlagOn("recruitment")]);
  if (!tasks && !checklists && !eod && !recruitment) return { skipped: "HR-ops is switched off" };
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
  if (messages.length) await step("enqueue", async () => ({ queuedExtra: (await enqueue(messages, now)).length }));
  await step("drain", () => drainDeliveries(now));
  if (errors.length) throw new Error(`HR-ops tick: ${errors.join("; ")}`);
  return out;
}
