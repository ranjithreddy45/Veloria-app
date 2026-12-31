// ============================================================
// HR-ops delivery policy — pure (spec 2.4). Decides, for one queued message,
// whether to send it now, hold it, or log it in sandbox; and how long to wait
// after a failure. The runner applies the decision.
// ============================================================

import { isWithinWorkingHours, nextWorkingMoment, type WorkCalendar } from "./calendar";
import type { Priority } from "./engine";

export type Channel = "IN_APP" | "EMAIL" | "WHATSAPP" | "PUSH";

/** Back-off after the Nth failed attempt, in minutes. */
const BACKOFF = [1, 5, 15, 60, 240];
export function backoffMinutes(attempt: number): number {
  return BACKOFF[Math.min(Math.max(attempt, 1), BACKOFF.length) - 1];
}

export interface DeliveryDecisionInput {
  now: Date;
  channel: Channel;
  priority: Priority;
  /** The recipient's working calendar (quiet hours outside it). */
  calendar: WorkCalendar;
  /** Non-critical messages already sent to this person today (IST). */
  sentToday: number;
  dailyCap: number;
  /** True only in production with the HR-ops send switch on. */
  live: boolean;
  /** The person switched this channel off (escalations ignore it). */
  channelDisabled: boolean;
  isEscalation: boolean;
}

export type DeliveryDecision =
  | { action: "SEND" }
  | { action: "HOLD"; until: Date; reason: string }
  | { action: "SANDBOX"; reason: string }
  | { action: "SKIP"; reason: string };

export function decideDelivery(d: DeliveryDecisionInput): DeliveryDecision {
  if (d.channelDisabled && !d.isEscalation) return { action: "SKIP", reason: "The person switched this channel off." };
  // The in-app entry is the stored record and makes no noise: never held or
  // capped. Quiet hours and the daily cap govern the channels that interrupt
  // people — email, WhatsApp, push (DECISIONS D33).
  if (d.channel === "IN_APP") return { action: "SEND" };
  // Outbound channels log instead of sending outside production (spec 0.3).
  if (!d.live) return { action: "SANDBOX", reason: "Sandbox: logged, not sent." };
  if (d.priority === "CRITICAL") return { action: "SEND" };
  if (!isWithinWorkingHours(d.calendar, d.now)) {
    return { action: "HOLD", until: nextWorkingMoment(d.calendar, d.now), reason: "Outside working hours." };
  }
  if (d.sentToday >= d.dailyCap) {
    const tomorrow = new Date(d.now.getTime() + 24 * 3_600_000);
    return { action: "HOLD", until: nextWorkingMoment(d.calendar, new Date(Date.parse(`${tomorrow.toISOString().slice(0, 10)}T00:00:00.000Z`))), reason: "Daily message limit reached." };
  }
  return { action: "SEND" };
}

/** record + rule + occurrence + recipient + channel (spec 2.4). */
export function deliveryKey(p: { entityType: string; entityId: string; ruleKey: string; occurrence: string; userId: string; channel: Channel }): string {
  return [p.entityType, p.entityId, p.ruleKey, p.occurrence, p.userId, p.channel].join("|");
}

/** The module switches a queued message can belong to (server/flags.ts keys). */
export type DeliveryModule = "tasks" | "checklists" | "eod" | "recruitment" | "hire_reviews" | "scorecard" | "integrity" | "reports" | "finance_ops";

/**
 * Which module a queued message belongs to, from what it is about. A message
 * whose module was switched off after it was queued is skipped, not sent (and
 * not deleted — RUNBOOK). Null = not tied to one module (a digest): always sent.
 */
export function deliveryModule(entityType: string): DeliveryModule | null {
  if (entityType === "HrTask" || entityType === "HrTaskExtension") return "tasks";
  if (entityType === "HrChecklistInstance") return "checklists";
  if (entityType.startsWith("HrEod")) return "eod";
  if (entityType.startsWith("Rec")) return "recruitment";
  if (entityType === "HrHireReview" || entityType.startsWith("HrNewHireFeedback")) return "hire_reviews";
  if (entityType === "HrScorecardSnapshot" || entityType === "HrScoreDispute") return "scorecard";
  if (entityType === "HrIntegrityFlag") return "integrity";
  if (entityType === "HrReportRun") return "reports";
  // finance-ops (docs/finance-ops): chase items, digests, runs, bank changes, asks.
  if (entityType.startsWith("Fin")) return "finance_ops";
  return null;
}
