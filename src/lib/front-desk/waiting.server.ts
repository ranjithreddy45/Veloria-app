import { prisma } from "@/lib/prisma";
import { notifyAwait } from "@/lib/notify";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { canonicalPhone } from "@/lib/phone";
import { waParam } from "@/lib/crm/lead-assigned-notify";
import { formatIstTime } from "@/lib/crm/follow-up-time";
import { addWorkingMinutes } from "@/lib/crm/working-hours";
import { loadSalesHead } from "@/lib/crm/sales-targets.server";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { INTERNAL_ROLES } from "@/lib/roles";
import { withIngestLocks } from "@/lib/push-api/leads/ingest-lock";
import { customerWaitingMode, type FrontDeskMode } from "./mode";
import { sendPreview } from "./preview.server";

// ============================================================
// "A customer is waiting for a person" (WhatsApp plan, release 1).
//
// The AI agent hands a chat over when the customer asks for a person. Until
// now nobody in the CRM heard about it.
//
//   at once                 the lead's owner: bell (+ phone push) and WhatsApp
//   10 working minutes on   still nobody: the Head of Sales too, once
//
// "Answered" = a call to or with the customer, a note on the lead, a person
// taking the chat over in AiSensy (seen by the chat watch, when it is on), or
// the "I have replied" button on the lead.
//
// Each alert is stamped on the row by a guarded update before it is sent, so
// overlapping runs never send twice.
// ============================================================

export const ESCALATE_AFTER_WORKING_MIN = 10;
/** Asking again within this long is the same wait, not a second alert. */
const SAME_WAIT_MS = 12 * 60 * 60 * 1000;
/** The sweep stops looking at a wait this old. */
export const GIVE_UP_MS = 48 * 60 * 60 * 1000;
/** A new lead gets its owner moments after it is saved; past this, ask the Head of Sales. */
const OWNER_GRACE_MS = 3 * 60 * 1000;

const appUrl = (path: string) =>
  `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://app.theveloriagrand.com"}${path}`;

interface Person {
  id: string;
  name: string | null;
  phone: string | null;
}

async function loadWait(leadId: string) {
  return prisma.lead.findFirst({
    where: { id: leadId, deletedAt: null },
    select: {
      id: true,
      title: true,
      contactId: true,
      contact: { select: { firstName: true, lastName: true } },
      assignedTo: { select: { id: true, name: true, phone: true, isActive: true, role: true } },
    },
  });
}
type WaitLead = NonNullable<Awaited<ReturnType<typeof loadWait>>>;

const customerOf = (l: WaitLead) =>
  maskPhoneName(`${l.contact?.firstName ?? ""} ${l.contact?.lastName ?? ""}`.trim() || l.title);

function ownerOf(l: WaitLead): Person | null {
  const o = l.assignedTo;
  return o?.isActive && (INTERNAL_ROLES as readonly string[]).includes(o.role) ? o : null;
}

async function headOfSales(): Promise<Person | null> {
  const head = await loadSalesHead();
  return head ? prisma.user.findUnique({ where: { id: head.id }, select: { id: true, name: true, phone: true } }) : null;
}

/** Bell and WhatsApp to one person. Never throws; true when at least one got through. */
async function tell(to: Person, lead: WaitLead, wait: { reason: string | null; createdAt: Date }, late: string | null): Promise<boolean> {
  const who = customerOf(lead);
  const since = formatIstTime(wait.createdAt);
  const asked = waParam(wait.reason ?? "To speak to a person", 200);
  const template = process.env.CUSTOMER_WAITING_WHATSAPP_TEMPLATE?.trim();
  const [bell, wa] = await Promise.allSettled([
    notifyAwait({
      userId: to.id,
      type: "SLA_WARNING",
      title: late ? `Still waiting on WhatsApp: ${who}` : `Customer waiting on WhatsApp: ${who}`,
      // Also a lock-screen push: no phone number.
      message: late
        ? `Asked for a person at ${since}. ${late} Please reply or call.`
        : `Asked for a person at ${since}. Reply in AiSensy or call now, then tap "I have replied" on the lead.`,
      actionUrl: `/leads/${lead.id}`,
      metadata: { kind: "CUSTOMER_WAITING", leadId: lead.id },
    }),
    template && to.phone?.trim()
      ? sendWhatsApp({
          to: canonicalPhone(to.phone),
          template,
          language: "en",
          // Positional {{1}}..{{5}}; insertion order is the template's order.
          params: {
            "1": waParam((to.name ?? "").split(/\s+/)[0] || "there", 40),
            "2": waParam(who, 80),
            "3": late ? waParam(`${asked}. ${late}`, 300) : asked,
            "4": since,
            "5": appUrl(`/leads/${lead.id}`),
          },
        })
      : Promise.resolve(null),
  ]);
  const waOk = wa.status === "fulfilled" && wa.value?.success === true;
  console.log("[CUSTOMER_WAITING]", {
    leadId: lead.id,
    to: to.id,
    escalation: !!late,
    bell: bell.status === "fulfilled",
    whatsapp: wa.status === "fulfilled" && wa.value === null ? "skipped" : waOk,
  });
  return bell.status === "fulfilled" || waOk;
}

/** Has anyone answered since they asked? Null = no. */
export async function answeredSince(
  lead: { id: string; contactId: string },
  since: Date,
): Promise<{ at: Date; via: "call" | "note" | "whatsapp" } | null> {
  const [call, note, chat] = await Promise.all([
    prisma.callLog.findFirst({
      where: { contactId: lead.contactId, createdAt: { gte: since }, ...QUALIFYING_CALL },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.crmNote.findFirst({
      where: { leadId: lead.id, createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.whatsAppChatState.findFirst({
      where: { contactId: lead.contactId, handledAt: { gt: since } },
      orderBy: { handledAt: "desc" },
      select: { handledAt: true },
    }),
  ]);
  if (call) return { at: call.createdAt, via: "call" };
  if (note) return { at: note.createdAt, via: "note" };
  return chat?.handledAt ? { at: chat.handledAt, via: "whatsapp" } : null;
}

type Wait = { id: string; leadId: string; reason: string | null; createdAt: Date; alertedAt: Date | null; escalatedAt: Date | null };

/** One wait: tell the owner, or the Head of Sales, or close it. */
async function step(w: Wait, now: Date): Promise<"alerted" | "escalated" | "answered" | "waiting"> {
  const lead = await loadWait(w.leadId);
  if (!lead) return "waiting"; // hidden or merged since: nobody to call about
  const answer = await answeredSince(lead, w.createdAt);
  if (answer) {
    await prisma.chatHandover.updateMany({
      where: { id: w.id, answeredAt: null },
      data: { answeredAt: answer.at, answeredVia: answer.via },
    });
    return "answered";
  }

  if (!w.alertedAt) {
    const owner = ownerOf(lead);
    if (!owner && now.getTime() - w.createdAt.getTime() < OWNER_GRACE_MS) return "waiting";
    const to = owner ?? (await headOfSales());
    if (!to) return "waiting";
    const claimed = await prisma.chatHandover.updateMany({
      where: { id: w.id, alertedAt: null, answeredAt: null },
      data: { alertedAt: now, alertedToId: to.id },
    });
    if (claimed.count === 0) return "waiting";
    if (await tell(to, lead, w, null)) return "alerted";
    // Neither channel worked: give the claim back so the next run tries again.
    await prisma.chatHandover.updateMany({ where: { id: w.id, alertedAt: now }, data: { alertedAt: null, alertedToId: null } });
    return "waiting";
  }

  // Counted from when the owner was told, so a late alert still gives them their 10 minutes.
  if (w.escalatedAt || now < addWorkingMinutes(w.alertedAt, ESCALATE_AFTER_WORKING_MIN)) return "waiting";
  const head = await headOfSales();
  const owner = ownerOf(lead);
  if (!head || head.id === owner?.id) return "waiting";
  const claimed = await prisma.chatHandover.updateMany({
    where: { id: w.id, escalatedAt: null, answeredAt: null },
    data: { escalatedAt: now },
  });
  if (claimed.count === 0) return "waiting";
  if (await tell(head, lead, w, owner?.name ? `${owner.name} has not replied yet.` : "Nobody owns this lead yet.")) return "escalated";
  await prisma.chatHandover.updateMany({ where: { id: w.id, escalatedAt: now }, data: { escalatedAt: null } });
  return "waiting";
}

const WAIT_SELECT = { id: true, leadId: true, reason: true, createdAt: true, alertedAt: true, escalatedAt: true } as const;

/** The AI agent handed this lead's chat over. Never throws: the lead itself is already saved. */
export async function customerAskedForPerson(
  leadId: string,
  reason: string | undefined,
  now: Date = new Date(),
  mode: FrontDeskMode = customerWaitingMode(),
): Promise<void> {
  if (mode === "off") return;
  try {
    if (mode === "preview") {
      const lead = await loadWait(leadId);
      if (!lead) return;
      const head = await headOfSales();
      await sendPreview(`Customer waiting on WhatsApp: ${customerOf(lead)}`, [
        ["Customer", customerOf(lead)],
        ["Asked for", reason ?? "To speak to a person"],
        ["Told at once", ownerOf(lead)?.name ?? "The Head of Sales (nobody owns the lead)"],
        [`Told after ${ESCALATE_AFTER_WORKING_MIN} working minutes`, head?.name ?? "Nobody (no Head of Sales is set)"],
        ["Lead", appUrl(`/leads/${leadId}`)],
      ]);
      return;
    }
    // The agent may send the same request twice; one wait, one alert.
    const wait = await withIngestLocks([`handover:${leadId}`], async () => {
      const open = await prisma.chatHandover.findFirst({
        where: { leadId, answeredAt: null, createdAt: { gte: new Date(now.getTime() - SAME_WAIT_MS) } },
        select: { id: true },
      });
      return open ? null : prisma.chatHandover.create({ data: { leadId, reason: reason ?? null, createdAt: now }, select: WAIT_SELECT });
    });
    if (wait) await step(wait, now);
  } catch (e) {
    console.error("[CUSTOMER_WAITING] failed", leadId, e);
  }
}

/**
 * The chat watch saw someone waiting in AiSensy. Opens a wait and sends the
 * first alert, unless this same wait is already known or already answered.
 */
export async function openWatchedWait(
  w: { leadId: string; contactId: string; reason: string; since: Date },
  now: Date = new Date(),
): Promise<boolean> {
  if (customerWaitingMode() !== "on" || now.getTime() - w.since.getTime() > GIVE_UP_MS) return false;
  try {
    if (await answeredSince({ id: w.leadId, contactId: w.contactId }, w.since)) return false;
    const wait = await withIngestLocks([`handover:${w.leadId}`], async () => {
      const known = await prisma.chatHandover.findFirst({
        where: {
          leadId: w.leadId,
          OR: [
            { answeredAt: null, createdAt: { gte: new Date(now.getTime() - GIVE_UP_MS) } },
            { createdAt: { gte: w.since } },
            { answeredAt: { gte: w.since } },
          ],
        },
        select: { id: true },
      });
      return known ? null : prisma.chatHandover.create({ data: { leadId: w.leadId, reason: w.reason, createdAt: w.since }, select: WAIT_SELECT });
    });
    return wait ? (await step(wait, now)) === "alerted" : false;
  } catch (e) {
    console.error("[CUSTOMER_WAITING] watched wait failed", w.leadId, e);
    return false;
  }
}

export interface WaitingSweepResult {
  skipped?: string;
  open: number;
  alerted: number;
  escalated: number;
  answered: number;
}

/** Every few minutes: close answered waits, alert late ones. */
export async function sweepWaitingCustomers(now: Date = new Date()): Promise<WaitingSweepResult> {
  const r: WaitingSweepResult = { open: 0, alerted: 0, escalated: 0, answered: 0 };
  if (customerWaitingMode() !== "on") return { skipped: "CUSTOMER_WAITING_MODE is not on", ...r };
  const waits = await prisma.chatHandover.findMany({
    where: { answeredAt: null, createdAt: { gte: new Date(now.getTime() - GIVE_UP_MS) } },
    orderBy: { createdAt: "asc" },
    select: WAIT_SELECT,
    take: 200,
  });
  r.open = waits.length;
  for (const w of waits) {
    // One bad row must not stop the others from being told.
    const did = await step(w, now).catch((e) => {
      console.error("[CUSTOMER_WAITING] sweep failed", w.id, e);
      return "waiting" as const;
    });
    if (did !== "waiting") r[did]++;
  }
  return r;
}

/** The open wait shown on the lead page, or null. Read only. */
export async function openWaitFor(leadId: string, contactId: string, now: Date = new Date()): Promise<{ id: string; since: Date; reason: string | null } | null> {
  if (customerWaitingMode() !== "on") return null;
  const w = await prisma.chatHandover.findFirst({
    where: { leadId, answeredAt: null, createdAt: { gte: new Date(now.getTime() - GIVE_UP_MS) } },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, reason: true },
  });
  if (!w || (await answeredSince({ id: leadId, contactId }, w.createdAt))) return null;
  return { id: w.id, since: w.createdAt, reason: w.reason };
}
