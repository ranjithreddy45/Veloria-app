// ============================================================
// End-of-day report follow-up (spec 7): reminder, "missing", escalation to
// the reporting manager (management when there is none), and one summary a
// day to management. Returns messages; the outbox makes them idempotent.
// ============================================================

import { prisma } from "@/lib/prisma";
import { grantCovers, type HrOpsRole } from "../access";
import { HR_DEFAULT_CALENDAR, istDayKey, shiftDayKey } from "../calendar";
import { HR_OPS_FLAGS } from "./flags";
import { dayLabel, eodDueOn, evaluateEod, summaryWindowOpen } from "../eod";
import { loadEmployeeCalendars } from "./calendars";
import { roleHolders, type RoleHolder } from "./people";
import { loadEodRoles, loadEodSettings } from "./settings";
import type { Message } from "./engine-runner";

const DAY = 86_400_000;
/** How far back reports are chased — the same 7 days a late report can still be written. */
const LOOKBACK_DAYS = 7;

/** The people who write the report: holders of the configured roles, once each (dated from their earliest such role). */
export async function eodWriters(): Promise<RoleHolder[]> {
  const byEmp = new Map<string, RoleHolder>();
  for (const h of await roleHolders(await loadEodRoles())) {
    const seen = byEmp.get(h.employeeId);
    if (!seen) byEmp.set(h.employeeId, h);
    else if (h.since < seen.since) seen.since = h.since;
  }
  return [...byEmp.values()];
}

/**
 * The first day each writer owes a report: the later of the day the report was
 * switched on and the day they first held a writing role. Days before it are
 * never "missing" — not on their page, the team numbers or the monthly score.
 */
export async function eodFirstDays(): Promise<Map<string, string>> {
  const flag = await prisma.hrOpsFlag.findUnique({ where: { key: HR_OPS_FLAGS.eod }, select: { updatedAt: true } });
  const flagDay = flag ? istDayKey(flag.updatedAt) : "";
  const out = new Map<string, string>();
  for (const p of await eodWriters()) {
    const since = istDayKey(p.since);
    out.set(p.employeeId, since > flagDay ? since : flagDay);
  }
  return out;
}

export async function evaluateEodAll(now: Date): Promise<Message[]> {
  const people = await eodWriters();
  if (!people.length) return [];
  const settings = await loadEodSettings();
  const today = istDayKey(now);
  // Nothing is chased for a day before the report was switched on, or before the person became a writer.
  const flag = await prisma.hrOpsFlag.findUnique({ where: { key: HR_OPS_FLAGS.eod }, select: { updatedAt: true } });
  // (No row means the switch was never touched — only reachable from tests and scripts; no cut-off then.)
  const firstDay = flag ? istDayKey(flag.updatedAt) : "";
  const days = Array.from({ length: LOOKBACK_DAYS + 1 }, (_, i) => shiftDayKey(today, i - LOOKBACK_DAYS)).filter((d) => d >= firstDay);
  const [cals, reports, grants] = await Promise.all([
    loadEmployeeCalendars(people.map((p) => p.employeeId), new Date(now.getTime() - (LOOKBACK_DAYS + 2) * DAY), new Date(now.getTime() + 4 * DAY)),
    prisma.hrEodReport.findMany({ where: { employeeId: { in: people.map((p) => p.employeeId) }, dayKey: { in: days } }, select: { employeeId: true, dayKey: true } }),
    prisma.hrOpsRoleGrant.findMany({ where: { revokedAt: null, role: { in: ["MANAGEMENT", "CEO"] }, user: { isActive: true } }, select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true } }),
  ]);
  const submitted = new Set(reports.map((r) => `${r.employeeId}|${r.dayKey}`));
  const managementFor = (legalEntityId: string) =>
    Array.from(new Set(grants.filter((g) => grantCovers({ ...g, role: g.role as HrOpsRole }, { legalEntityId })).map((g) => g.userId)));
  const messages: Message[] = [];

  for (const p of people) {
    const cal = cals.get(p.employeeId) ?? HR_DEFAULT_CALENDAR;
    const personFirstDay = istDayKey(p.since);
    for (const day of days) {
      if (day < personFirstDay) continue;
      const base = { occurrence: day, entityType: "HrEodDue", entityId: `${p.employeeId}:${day}` };
      for (const i of evaluateEod({ dayKey: day, cal, now, submitted: submitted.has(`${p.employeeId}|${day}`), settings })) {
        if (i.kind === "ESCALATION") {
          const to = p.managerUserId && p.managerUserId !== p.userId ? [p.managerUserId] : managementFor(p.homeEntityId).filter((u) => u !== p.userId);
          for (const userId of to) {
            messages.push({ ...base, userId, kind: "ESCALATION", ruleKey: i.ruleKey, title: `${p.name}'s end-of-day report for ${dayLabel(day)} is missing`, link: `/hr-ops/eod?day=${day}`, priority: "HIGH", isEscalation: true });
          }
        } else {
          const title = i.kind === "REMINDER" ? `End-of-day report due at ${settings.dueAt}` : `Your end-of-day report for ${dayLabel(day)} is not in`;
          messages.push({ ...base, userId: p.userId, kind: i.kind, ruleKey: i.ruleKey, title, link: `/hr-ops/eod?day=${day}`, priority: i.kind === "REMINDER" ? "NORMAL" : "HIGH" });
        }
      }
    }
  }

  // One consolidated summary per day to management (spec 7), counting only the people each recipient covers.
  for (const day of days) {
    if (!summaryWindowOpen(day, now, settings)) continue;
    const due = people.filter((p) => day >= istDayKey(p.since) && eodDueOn(cals.get(p.employeeId) ?? HR_DEFAULT_CALENDAR, day));
    if (!due.length) continue;
    const recipients = Array.from(new Set(grants.map((g) => g.userId)));
    for (const userId of recipients) {
      const mine = grants.filter((g) => g.userId === userId);
      const covered = due.filter((p) => mine.some((g) => grantCovers({ ...g, role: g.role as HrOpsRole }, { legalEntityId: p.homeEntityId })));
      if (!covered.length) continue;
      const inCount = covered.filter((p) => submitted.has(`${p.employeeId}|${day}`)).length;
      messages.push({
        userId, kind: "DIGEST", ruleKey: "eod-summary", occurrence: day, entityType: "HrEodSummary", entityId: day,
        title: `HR end-of-day reports, ${dayLabel(day)}: ${inCount} of ${covered.length} in`, link: `/hr-ops/eod?day=${day}`, priority: "LOW",
      });
    }
  }
  return messages;
}
