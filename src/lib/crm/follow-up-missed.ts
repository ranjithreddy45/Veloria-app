import { prisma } from "@/lib/prisma";
import { notifyAwait } from "@/lib/notify";
import { sendEmail, isEmailConfigured } from "@/lib/email";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { canonicalPhone } from "@/lib/phone";
import { waParam } from "@/lib/crm/lead-assigned-notify";
import { effectiveDue, formatFollowUp } from "@/lib/crm/follow-up-time";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { INTERNAL_ROLES } from "@/lib/roles";
import { loadSalesHead } from "@/lib/crm/sales-targets.server";
import { salesAccountabilityOn } from "@/lib/sales-ops/access.server";

// ============================================================
// Missed follow-up alert.
// ------------------------------------------------------------
// Owner report, 16 Dec 2026: a client was to be called at 5 PM, nobody called
// and nobody noticed. The only reminder was one in-app notice at 9 am.
//
// Now, every 5 minutes (fast cron lane):
//   1. 30 minutes after a follow-up falls due, if nobody has called the client
//      or written a note on the lead since an hour before it was due, the
//      lead's owner gets an in-app notice + phone push, an email, and a
//      WhatsApp (once a template is approved, see FOLLOW_UP_MISSED_WHATSAPP_TEMPLATE).
//   2. 3 hours after it fell due, if still nothing, every active Sales Head
//      (except the owner) gets ONE in-app notice + email per run listing the
//      leads that just crossed that line.
// Each alert is sent once per lead per follow-up time; moving the follow-up to
// a new time starts afresh, which is also the way a rep "snoozes" it.
//
// What it does NOT do:
//   - It never writes to a lead. It only reads, and records "sent" markers in
//     CronLaneLease (insert-if-absent, the same trick as the 9 am digest).
//   - It never alerts the old backlog: only follow-ups due after this went
//     live (ALERTS_START) and within the last 24 hours.
//   - It does not message anyone at night: alerts wait for 9 am–9 pm India time.
// ============================================================

export const ALERT_GRACE_MIN = 30;
export const ESCALATE_AFTER_MIN = 180;
export const LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** Contact this long BEFORE the due time also counts (a rep who called early). */
export const HANDLED_LEAD_MIN = 60;
/** Follow-ups due before this are never alerted (17 Dec 2026, 00:00 IST). */
export const ALERTS_START = new Date("2026-12-16T18:30:00.000Z");
export const SEND_FROM_HOUR_IST = 9;
export const SEND_UNTIL_HOUR_IST = 21;

const MIN = 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * MIN;
const MARKER_TTL_MS = 7 * 24 * 60 * MIN;
const OPEN = { notIn: ["WON", "LOST"] as ("WON" | "LOST")[] };

export type MissedStage = "none" | "rep" | "escalate";

/** India-time hour, 0–23. */
function istHourOf(now: Date): number {
  return new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
}

/** Messages go out only between 9 am and 9 pm India time. */
export function inSendingHours(now: Date): boolean {
  const h = istHourOf(now);
  return h >= SEND_FROM_HOUR_IST && h < SEND_UNTIL_HOUR_IST;
}

/**
 * Which alert a follow-up has earned by `now`.
 * `due` is the effective due time; `handledAt` the latest call/note on the
 * lead (or null).
 */
export function missedStage(due: Date, now: Date, handledAt: Date | null): MissedStage {
  if (due.getTime() < ALERTS_START.getTime()) return "none";
  if (now.getTime() - due.getTime() > LOOKBACK_MS) return "none";
  if (handledAt && handledAt.getTime() >= due.getTime() - HANDLED_LEAD_MIN * MIN) return "none";
  const late = now.getTime() - due.getTime();
  if (late >= ESCALATE_AFTER_MIN * MIN) return "escalate";
  if (late >= ALERT_GRACE_MIN * MIN) return "rep";
  return "none";
}

/**
 * A name that is really a phone number (missed-call leads are saved with the
 * caller's number as the name) must not reach a lock-screen push or WhatsApp
 * preview. Emails keep the full name.
 */
export function pushName(name: string): string {
  const digits = name.replace(/\D/g, "");
  return digits.length >= 6 ? `Phone enquiry …${digits.slice(-2)}` : name;
}

/**
 * CallVibe calls arrive by an hourly pull. Hold a rep alert until the last
 * pull has covered the grace window, so a rep who rang on time is not told
 * "no call logged" — but never longer than MAX_SYNC_WAIT_MIN, so a broken
 * sync cannot silence alerts.
 */
export const MAX_SYNC_WAIT_MIN = 90;
export function waitForCallSync(due: Date, now: Date, lastSyncAt: Date | null | undefined): boolean {
  if (lastSyncAt === undefined) return false; // CallVibe not in use
  if (now.getTime() - due.getTime() >= MAX_SYNC_WAIT_MIN * MIN) return false;
  return (lastSyncAt?.getTime() ?? 0) < due.getTime() + (ALERT_GRACE_MIN + 15) * MIN;
}

/** Sales Heads hear about a lead only this long after its rep was told. */
export const ESCALATE_AFTER_REP_MIN = ESCALATE_AFTER_MIN - ALERT_GRACE_MIN;

export function repMarker(leadId: string, followUp: Date): string {
  return `fu-missed:${leadId}:${followUp.getTime()}`;
}
export function escalationMarker(leadId: string, followUp: Date): string {
  return `fu-escalated:${leadId}:${followUp.getTime()}`;
}

function appUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://app.theveloriagrand.com";
  return `${base}${path}`;
}

function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Insert-if-absent: true only for the one run that claims this marker. */
async function claim(marker: string, now: Date): Promise<boolean> {
  const { count } = await prisma.cronLaneLease.createMany({
    data: [{ lane: marker, leaseUntil: new Date(now.getTime() + MARKER_TTL_MS) }],
    skipDuplicates: true,
  });
  return count === 1;
}

interface MissedLead {
  id: string;
  name: string;
  followUp: Date;
  due: Date;
  eventType: string | null;
  owner: { id: string; name: string | null; email: string | null; phone: string | null };
}

export interface MissedFollowUpResult {
  skipped?: string;
  checked: number;
  repAlerts: number;
  escalated: number;
  headsNotified: number;
}

export function repEmailHtml(ownerName: string, leads: MissedLead[]): string {
  const first = ownerName.split(/\s+/)[0] || "there";
  const rows = leads
    .map(
      (l) => `<li style="margin:4px 0"><a href="${esc(appUrl(`/leads/${l.id}`))}" style="color:#006742;font-weight:600;text-decoration:none">${esc(l.name)}</a>${
        l.eventType ? ` (${esc(l.eventType)})` : ""
      }: was due ${esc(formatFollowUp(l.followUp))}</li>`
    )
    .join("");
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;color:#111">
  <p>Hi ${esc(first)},</p>
  <p>${leads.length === 1 ? "This client was" : "These clients were"} due a call back, and no call or note has been logged since:</p>
  <ul style="padding-left:18px">${rows}</ul>
  <p>Please call now, then log the outcome and the next follow-up on the lead.</p>
  <p style="color:#666;font-size:12px">If a client asked to be called later, move the follow-up to the new time. If nothing is logged within 3 hours of the due time, the Sales Head is told.</p>
</div>`;
}

export function headEmailHtml(leads: MissedLead[]): string {
  const rows = leads
    .map(
      (l) => `<tr>
  <td style="padding:6px 12px 6px 0;border-bottom:1px solid #eee"><a href="${esc(appUrl(`/leads/${l.id}`))}" style="color:#006742;text-decoration:none;font-weight:600">${esc(l.name)}</a></td>
  <td style="padding:6px 12px 6px 0;border-bottom:1px solid #eee">${esc(l.owner.name ?? "—")}</td>
  <td style="padding:6px 0;border-bottom:1px solid #eee">${esc(formatFollowUp(l.followUp))}</td>
</tr>`
    )
    .join("");
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:640px;color:#111">
  <p>${leads.length === 1 ? "This follow-up is" : `These ${leads.length} follow-ups are`} more than 3 hours overdue, with no call or note logged:</p>
  <table style="border-collapse:collapse;width:100%;font-size:14px">
    <tr><th align="left" style="padding:6px 12px 6px 0">Client</th><th align="left" style="padding:6px 12px 6px 0">Owner</th><th align="left">Was due</th></tr>
    ${rows}
  </table>
</div>`;
}

/** One sweep. Safe to run every few minutes: each alert is claimed once. */
export async function sendMissedFollowUpAlerts(now: Date = new Date()): Promise<MissedFollowUpResult> {
  const empty = { checked: 0, repAlerts: 0, escalated: 0, headsNotified: 0 };
  if (process.env.FOLLOW_UP_MISSED_ALERTS === "off") return { skipped: "Turned off", ...empty };
  if (!inSendingHours(now)) return { skipped: "Outside 9 am–9 pm India time", ...empty };

  // A date-only follow-up falls due 18h after its stored midnight, so look that
  // much further back; the exact rule is applied per lead below.
  const rows = await prisma.lead.findMany({
    where: {
      deletedAt: null,
      status: OPEN,
      followUpDate: {
        gte: new Date(Math.max(now.getTime() - LOOKBACK_MS, ALERTS_START.getTime()) - 18 * 60 * MIN),
        lte: new Date(now.getTime() - ALERT_GRACE_MIN * MIN),
      },
      // Staff only (allowlist): never alert a venue owner, client or vendor.
      assignedTo: { isActive: true, role: { in: [...INTERNAL_ROLES] } },
    },
    select: {
      id: true,
      title: true,
      eventType: true,
      followUpDate: true,
      contactId: true,
      contact: { select: { firstName: true, lastName: true } },
      assignedTo: { select: { id: true, name: true, email: true, phone: true } },
    },
    orderBy: { followUpDate: "desc" },
    take: 500,
  });
  if (rows.length === 0) return { ...empty };

  // undefined = CallVibe not configured/syncing; then logged calls are live.
  const callVibe = await prisma.callVibeConfig.findFirst({
    where: { isActive: true, syncEnabled: true },
    orderBy: { updatedAt: "desc" },
    select: { lastSyncAt: true },
  });
  const lastSyncAt = callVibe ? callVibe.lastSyncAt : undefined;

  // Latest qualifying call per contact (one we placed, or one that connected;
  // an unanswered inbound ring is the client waiting on us) and latest note
  // per lead, in two queries.
  const earliest = new Date(Math.min(...rows.map((r) => effectiveDue(r.followUpDate!).getTime())) - HANDLED_LEAD_MIN * MIN);
  const [calls, notes] = await Promise.all([
    prisma.callLog.groupBy({
      by: ["contactId"],
      where: { contactId: { in: [...new Set(rows.map((r) => r.contactId))] }, createdAt: { gte: earliest }, ...QUALIFYING_CALL },
      _max: { createdAt: true },
    }),
    prisma.crmNote.groupBy({
      by: ["leadId"],
      where: { leadId: { in: rows.map((r) => r.id) }, createdAt: { gte: earliest } },
      _max: { createdAt: true },
    }),
  ]);
  const lastCall = new Map(calls.map((c) => [c.contactId, c._max.createdAt]));
  const lastNote = new Map(notes.map((n) => [n.leadId, n._max.createdAt]));

  const repTemplate = process.env.FOLLOW_UP_MISSED_WHATSAPP_TEMPLATE?.trim();
  const emailOn = isEmailConfigured();
  const toRep = new Map<string, MissedLead[]>();
  const toEscalate: MissedLead[] = [];

  for (const r of rows) {
    if (!r.assignedTo || !r.followUpDate) continue;
    const due = effectiveDue(r.followUpDate);
    const a = lastCall.get(r.contactId) ?? null;
    const b = lastNote.get(r.id) ?? null;
    const handledAt = a && b ? (a > b ? a : b) : (a ?? b);
    const stage = missedStage(due, now, handledAt);
    if (stage === "none") continue;

    const lead: MissedLead = {
      id: r.id,
      name: `${r.contact?.firstName ?? ""} ${r.contact?.lastName ?? ""}`.trim() || r.title,
      followUp: r.followUpDate,
      due,
      eventType: r.eventType,
      owner: r.assignedTo,
    };

    // The rep is always told first, and the Sales Heads only once the rep
    // has had ESCALATE_AFTER_REP_MIN to act — even when the first run that
    // sees the lead is already past 3 h (due late evening, cron outage).
    const repLane = repMarker(r.id, r.followUpDate);
    const repTold = await prisma.cronLaneLease.findUnique({ where: { lane: repLane }, select: { leaseUntil: true } });
    if (!repTold) {
      if (waitForCallSync(due, now, lastSyncAt)) continue;
      if (await claim(repLane, now)) {
        toRep.set(lead.owner.id, [...(toRep.get(lead.owner.id) ?? []), lead]);
      }
      continue;
    }
    const toldAt = repTold.leaseUntil.getTime() - MARKER_TTL_MS;
    if (
      stage === "escalate" &&
      now.getTime() - toldAt >= ESCALATE_AFTER_REP_MIN * MIN &&
      (await claim(escalationMarker(r.id, r.followUpDate), now))
    ) {
      toEscalate.push(lead);
    }
  }

  // One message per rep per run, however many leads it covers: automatic
  // follow-ups all fall due at 9 am, so a rep can miss several at once.
  let repAlerts = 0;
  for (const leads of toRep.values()) {
    repAlerts += leads.length;
    await alertRep(leads, { emailOn, template: repTemplate });
  }

  let headsNotified = 0;
  if (toEscalate.length && process.env.FOLLOW_UP_ESCALATION !== "off") {
    // Its own switch, so the heads' WhatsApp can be on or off without touching
    // the rep's. The same three values in the same order, so one approved
    // template can serve both.
    const headTemplate = process.env.FOLLOW_UP_ESCALATED_WHATSAPP_TEMPLATE?.trim();
    headsNotified = await alertHeads(toEscalate, emailOn, headTemplate);
  }
  return { checked: rows.length, repAlerts, escalated: toEscalate.length, headsNotified };
}

async function alertRep(leads: MissedLead[], opts: { emailOn: boolean; template?: string }): Promise<void> {
  const owner = leads[0].owner;
  const one = leads.length === 1 ? leads[0] : null;
  const title = one ? `Missed follow-up: ${pushName(one.name)}` : `${leads.length} missed follow-ups`;
  const list = leads
    .slice(0, 5)
    .map((l) => `${pushName(l.name)} (due ${formatFollowUp(l.followUp)})`)
    .join(" · ") + (leads.length > 5 ? ` and ${leads.length - 5} more` : "");
  const link = one ? appUrl(`/leads/${one.id}`) : appUrl("/leads/followups");
  const results = await Promise.allSettled([
    notifyAwait({
      userId: owner.id,
      type: "TASK_OVERDUE",
      title,
      // No customer phone number: this also shows as a lock-screen push.
      message: one
        ? `Due ${formatFollowUp(one.followUp)}. No call or note logged yet. Call now, or move the follow-up to a new time.`
        : `No call or note logged yet: ${list}.`,
      actionUrl: one ? `/leads/${one.id}` : "/leads/followups",
      metadata: { kind: "FOLLOW_UP_MISSED", leadIds: leads.map((l) => l.id) },
    }),
    opts.emailOn && owner.email
      ? sendEmail({
          to: owner.email,
          subject: one ? `Missed follow-up: ${one.name}` : title,
          html: repEmailHtml(owner.name ?? "", leads),
        })
      : Promise.resolve(null),
    opts.template && owner.phone?.trim()
      ? sendWhatsApp({
          to: canonicalPhone(owner.phone),
          template: opts.template,
          language: process.env.FOLLOW_UP_MISSED_WHATSAPP_LANG?.trim() || "en",
          // Positional {{1}}..{{3}}: first name, the leads, the link.
          params: {
            "1": waParam((owner.name ?? "").split(/\s+/)[0] || "there", 40),
            "2": waParam(list, 400),
            "3": link,
          },
        })
      : Promise.resolve(null),
  ]);
  console.log("[FOLLOW_UP_MISSED]", {
    ownerId: owner.id,
    leads: leads.length,
    channels: results.map(outcome),
  });
}

/** "ok" | "skipped" | "failed" for one channel of a send. */
function outcome(r: PromiseSettledResult<unknown>): string {
  if (r.status === "rejected") return "failed";
  if (r.value === null) return "skipped";
  const v = r.value as { success?: boolean } | undefined;
  return v && v.success === false ? "failed" : "ok";
}

async function alertHeads(leads: MissedLead[], emailOn: boolean, template?: string): Promise<number> {
  // Sales accountability: to the Head of Sales, not to everyone with the role.
  const head = (await salesAccountabilityOn()) ? await loadSalesHead() : null;
  const heads = await prisma.user.findMany({
    where: head ? { id: head.id } : { isActive: true, role: "SALES_HEAD" },
    select: { id: true, email: true, name: true, phone: true },
  });
  let n = 0;
  for (const h of heads) {
    const mine = leads.filter((l) => l.owner.id !== h.id);
    if (!mine.length) continue;
    n++;
    const list = mine
      .slice(0, 5)
      .map((l) => `${pushName(l.name)} (${l.owner.name ?? "no owner"}, due ${formatFollowUp(l.followUp)})`)
      .join(" · ") + (mine.length > 5 ? ` and ${mine.length - 5} more` : "");
    const results = await Promise.allSettled([
      notifyAwait({
        userId: h.id,
        type: "TASK_OVERDUE",
        title: mine.length === 1 ? `Follow-up 3h overdue: ${pushName(mine[0].name)}` : `${mine.length} follow-ups 3h overdue`,
        message: list,
        actionUrl: mine.length === 1 ? `/leads/${mine[0].id}` : "/leads/followups",
        metadata: { kind: "FOLLOW_UP_ESCALATED", leadIds: mine.map((l) => l.id) },
      }),
      emailOn && h.email
        ? sendEmail({
            to: h.email,
            subject: mine.length === 1 ? `Follow-up 3h overdue: ${mine[0].name}` : `${mine.length} follow-ups 3h overdue`,
            html: headEmailHtml(mine),
          })
        : Promise.resolve(null),
      template && h.phone?.trim()
        ? sendWhatsApp({
            to: canonicalPhone(h.phone),
            template,
            language: process.env.FOLLOW_UP_MISSED_WHATSAPP_LANG?.trim() || "en",
            // Positional {{1}}..{{3}}, as for the rep: first name, the leads
            // (here with each owner's name), the link.
            params: {
              "1": waParam((h.name ?? "").split(/\s+/)[0] || "there", 40),
              "2": waParam(list, 400),
              "3": mine.length === 1 ? appUrl(`/leads/${mine[0].id}`) : appUrl("/leads/followups"),
            },
          })
        : Promise.resolve(null),
    ]);
    console.log("[FOLLOW_UP_ESCALATED]", { headId: h.id, leads: mine.length, channels: results.map(outcome) });
  }
  return n;
}
