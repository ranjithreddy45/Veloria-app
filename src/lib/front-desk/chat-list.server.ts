import { prisma } from "@/lib/prisma";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { istDayWindow } from "@/lib/home/ist";
import type { ReportChatsPerson } from "@/lib/crm/daily-sales-report";
import { chatWatchMode } from "./mode";
import type { WaitKind } from "./chat-rules";
import { addWorkingMinutes } from "@/lib/crm/working-hours";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { ESCALATE_AFTER_WORKING_MIN } from "./waiting.server";

// ============================================================
// The list behind /whatsapp/chats and the 7 PM report: who wrote on WhatsApp
// and who is still waiting. A call or a note since counts as an answer, the
// same as for the alerts. Read-only. Deleted (hidden) leads never appear.
// ============================================================

const DAY = 86_400_000;
/** Waits older than this are listed apart: they need a decision, not a quick reply. */
export const RECENT_DAYS = 14;

export type ChatStatus = "waiting" | "old" | "just-now" | "person" | "closed" | "replied";

export interface ChatRow {
  leadId: string;
  customer: string;
  owner: { id: string; name: string | null } | null;
  status: ChatStatus;
  waitKind: WaitKind | null;
  waitingSince: Date | null;
  lastCustomerAt: Date | null;
}

export async function loadChats(now: Date, ownerId?: string): Promise<{ rows: ChatRow[]; checkedAt: Date | null }> {
  const recent = new Date(now.getTime() - RECENT_DAYS * DAY);
  const [states, last] = await Promise.all([
    prisma.whatsAppChatState.findMany({ where: { OR: [{ waitKind: { not: null } }, { lastCustomerAt: { gte: recent } }] } }),
    prisma.whatsAppChatState.aggregate({ _max: { checkedAt: true } }),
  ]);
  const leads = await prisma.lead.findMany({
    where: { id: { in: states.map((s) => s.leadId) }, deletedAt: null, ...(ownerId ? { assignedToId: ownerId } : {}) },
    select: {
      id: true,
      title: true,
      status: true,
      contact: { select: { firstName: true, lastName: true } },
      assignedTo: { select: { id: true, name: true } },
    },
  });
  const leadOf = new Map(leads.map((l) => [l.id, l]));
  const shown = states.filter((s) => leadOf.has(s.leadId));

  // Calls and notes since the wait began.
  const waits = shown.filter((s) => s.waitingSince);
  const first = new Date(Math.min(now.getTime(), ...waits.map((s) => s.waitingSince!.getTime())));
  const [calls, notes] = await Promise.all([
    prisma.callLog.groupBy({
      by: ["contactId"],
      where: { contactId: { in: waits.map((s) => s.contactId) }, createdAt: { gte: first }, ...QUALIFYING_CALL },
      _max: { createdAt: true },
    }),
    prisma.crmNote.groupBy({
      by: ["leadId"],
      where: { leadId: { in: waits.map((s) => s.leadId) }, createdAt: { gte: first } },
      _max: { createdAt: true },
    }),
  ]);
  const lastCall = new Map(calls.map((c) => [c.contactId, c._max.createdAt]));
  const lastNote = new Map(notes.map((n) => [n.leadId, n._max.createdAt]));

  const rows: ChatRow[] = [];
  for (const s of shown) {
    const lead = leadOf.get(s.leadId)!;
    const since = s.waitingSince;
    const answered =
      !since || [lastCall.get(s.contactId), lastNote.get(s.leadId), s.handledAt].some((at) => at && at.getTime() >= since.getTime());
    const isRecent = !!s.lastCustomerAt && s.lastCustomerAt >= recent;
    let status: ChatStatus;
    if (since && !answered) {
      if (since < recent) {
        if (lead.status === "WON" || lead.status === "LOST") continue;
        status = "old";
      } else {
        status = s.waitKind === "quiet" && now < addWorkingMinutes(since, ESCALATE_AFTER_WORKING_MIN) ? "just-now" : "waiting";
      }
    } else if (!isRecent) continue;
    else status = s.closed ? "closed" : s.takenOver ? "person" : "replied";
    const name = `${lead.contact?.firstName ?? ""} ${lead.contact?.lastName ?? ""}`.trim() || lead.title || "Customer";
    rows.push({
      leadId: s.leadId,
      customer: maskPhoneName(name),
      owner: lead.assignedTo,
      status,
      waitKind: s.waitKind as WaitKind | null,
      waitingSince: since && !answered ? since : null,
      lastCustomerAt: s.lastCustomerAt,
    });
  }
  return { rows, checkedAt: last._max.checkedAt };
}

/** "12 min", "3 h", "5 days". */
export function waitText(since: Date, now: Date): string {
  const min = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} days`;
}

/** The 7 PM report's rows, one per lead owner. Undefined while the watch is not on. */
export async function chatsForReport(now: Date): Promise<ReportChatsPerson[] | undefined> {
  if (chatWatchMode() !== "on") return undefined;
  const { rows } = await loadChats(now);
  const dayStart = istDayWindow(now).start;
  const people = new Map<string | null, ReportChatsPerson & { oldest: Date | null }>();
  for (const r of rows) {
    const wrote = !!r.lastCustomerAt && r.lastCustomerAt >= dayStart;
    const waits = r.status === "waiting";
    if (!wrote && !waits) continue;
    const id = r.owner?.id ?? null;
    const p = people.get(id) ?? { userId: id, name: r.owner?.name ?? null, wroteToday: 0, waiting: 0, longest: null, oldest: null };
    if (wrote) p.wroteToday++;
    if (waits) {
      p.waiting++;
      if (!p.oldest || r.waitingSince! < p.oldest) p.oldest = r.waitingSince;
    }
    people.set(id, p);
  }
  return [...people.values()].map(({ oldest, ...p }) => ({ ...p, longest: oldest && waitText(oldest, now) }));
}
