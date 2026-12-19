import "server-only";
import { callOutcomeLabel } from "@/lib/crm/call-outcome";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { leadStatusLabel } from "@/lib/crm/lead-status-label";
import { dropLoggedCopies, newestFirst, talkTime, viaWords, withoutRecorded, type TimelineEvent } from "@/lib/crm/lead-timeline";
import { prisma } from "@/lib/prisma";

const TAKE = 300;

const DISPOSITION: Record<string, string> = {
  COMPLETED: "Connected",
  NO_ANSWER: "No answer",
  BUSY: "Busy",
  VOICEMAIL: "Voicemail",
  WRONG_NUMBER: "Wrong number",
  CALLBACK_REQUESTED: "Asked to call back",
};

const VISIT: Record<string, string> = {
  REQUESTED: "Site visit requested",
  CONFIRMED: "Site visit confirmed",
  COMPLETED: "Site visit done",
  CANCELLED: "Site visit cancelled",
  NO_SHOW: "Site visit: customer did not come",
  RESCHEDULED: "Site visit moved",
};

/**
 * Everything that happened on a lead. Read only. The caller checks access.
 * Calls and messages are kept per person, so a contact with two enquiries sees
 * a message that names no lead on both.
 */
export async function loadLeadTimeline(leadId: string, may: { quotes: boolean }): Promise<TimelineEvent[] | null> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, contactId: true, createdAt: true, createdById: true },
  });
  if (!lead) return null;
  const { contactId } = lead;

  const [history, notes, logs, messages, visits, tasks, quotes, old] = await Promise.all([
    prisma.leadHistory.findMany({ where: { leadId }, orderBy: { createdAt: "desc" }, take: TAKE }),
    prisma.crmNote.findMany({ where: { leadId }, orderBy: { createdAt: "desc" }, take: TAKE }),
    prisma.communication.findMany({
      where: { contactId },
      orderBy: { createdAt: "desc" },
      take: TAKE,
      select: {
        id: true, type: true, direction: true, subject: true, content: true, metadata: true, createdAt: true, createdById: true,
        callLog: { select: { disposition: true, durationSeconds: true, agentId: true } },
      },
    }),
    prisma.whatsAppMessage.findMany({
      where: { contactId },
      orderBy: { sentAt: "desc" },
      take: TAKE,
      select: { id: true, direction: true, content: true, status: true, sentAt: true },
    }),
    prisma.siteVisitBooking.findMany({
      where: { leadId },
      take: TAKE,
      select: { id: true, status: true, scheduledAt: true, createdAt: true, assignedToId: true, venue: { select: { name: true } } },
    }),
    prisma.task.findMany({
      where: { leadId, taskType: "SHOW_AROUND" },
      take: TAKE,
      select: { id: true, status: true, dueDate: true, createdAt: true, creatorId: true },
    }),
    may.quotes
      ? prisma.salesQuotation.findMany({
          where: { leadId },
          take: TAKE,
          select: { id: true, quoteNumber: true, createdAt: true, createdById: true, sentAt: true, sentById: true },
        })
      : [],
    prisma.activityLog.findMany({
      where: { entityId: leadId, entityType: { in: ["Lead", "lead"] }, action: "status_changed" },
      orderBy: { createdAt: "desc" },
      take: TAKE,
      select: { id: true, createdAt: true, userId: true },
    }),
  ]);

  const ids = new Set<string>();
  for (const id of [
    lead.createdById,
    ...notes.map((n) => n.authorId),
    ...logs.flatMap((l) => [l.createdById, l.callLog?.agentId]),
    ...visits.map((v) => v.assignedToId),
    ...tasks.map((t) => t.creatorId),
    ...quotes.flatMap((q) => [q.createdById, q.sentById]),
    ...old.map((o) => o.userId),
  ]) if (id) ids.add(id);
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, email: true } });
  const names = new Map(users.map((u) => [u.id, u.name ?? u.email]));
  const who = (id: string | null | undefined) => (id ? (names.get(id) ?? null) : null);

  const about = logs.filter((l) => {
    const stamped = (l.metadata as { leadId?: unknown } | null)?.leadId;
    return typeof stamped !== "string" || stamped === leadId;
  });

  const events: TimelineEvent[] = [
    { id: "created", kind: "created", at: lead.createdAt, title: "Lead created", who: who(lead.createdById) },
    ...history.map((h): TimelineEvent => {
      const via = viaWords(h.via);
      if (h.field === "OWNER") {
        return {
          id: h.id, kind: "owner", at: h.createdAt, who: h.actorName,
          title: h.toValue ? (h.fromValue ? `Moved from ${h.fromLabel ?? "someone"} to ${h.toLabel ?? "someone"}` : `Assigned to ${h.toLabel ?? "someone"}`) : `Taken off ${h.fromLabel ?? "its owner"}`,
          detail: via,
        };
      }
      return {
        id: h.id, kind: "status", at: h.createdAt, who: h.actorName,
        title: h.fromValue ? `${leadStatusLabel(h.fromValue)} → ${leadStatusLabel(h.toValue ?? "")}` : `Started as ${leadStatusLabel(h.toValue ?? "")}`,
        detail: [h.note, via].filter(Boolean).join(" · ") || null,
      };
    }),
    ...withoutRecorded(
      old.map((o) => ({ id: o.id, at: o.createdAt, userId: o.userId })),
      history.filter((h) => h.field === "STATUS").map((h) => h.createdAt),
    ).map((o): TimelineEvent => ({ id: o.id, kind: "status", at: o.at, title: "Status changed", detail: "From and to were not recorded then", who: who(o.userId) })),
    ...notes.map((n): TimelineEvent => ({
      id: n.id,
      kind: n.kind === "CALL" ? "call" : "note",
      at: n.createdAt,
      title: n.kind === "CALL" ? `Call logged: ${callOutcomeLabel(n.callOutcome) ?? "no outcome"}` : "Note",
      detail: n.body + (n.editedAt ? " (edited)" : ""),
      who: who(n.authorId),
    })),
    ...about.filter((l) => l.callLog).map((l): TimelineEvent => ({
      id: l.id,
      kind: "call",
      at: l.createdAt,
      title: `${l.direction === "INBOUND" ? "Customer called" : "Called the customer"}: ${DISPOSITION[l.callLog!.disposition] ?? l.callLog!.disposition}`,
      detail: talkTime(l.callLog!.durationSeconds),
      who: who(l.callLog!.agentId),
    })),
    ...messages.map((m): TimelineEvent => ({
      id: m.id,
      kind: "whatsapp",
      at: m.sentAt,
      title: m.direction === "INBOUND" ? "Customer wrote on WhatsApp" : m.status === "FAILED" ? "WhatsApp message not delivered" : "WhatsApp message sent",
      detail: m.content,
      who: null,
    })),
    ...dropLoggedCopies(
      about.filter((l) => l.type === "WHATSAPP" && !l.callLog).map((l) => ({ ...l, at: l.createdAt })),
      messages.map((m) => m.sentAt),
    ).map((l): TimelineEvent => ({ id: l.id, kind: "whatsapp", at: l.at, title: l.direction === "INBOUND" ? "Customer wrote on WhatsApp" : "WhatsApp message", detail: l.content, who: l.direction === "INBOUND" ? null : who(l.createdById) })),
    ...about.filter((l) => l.type !== "WHATSAPP" && !l.callLog).map((l): TimelineEvent => {
      const what = l.type === "EMAIL" ? "Email" : l.type === "SMS" ? "SMS" : l.type === "CALL" ? "Call" : l.type === "MEETING" ? "Meeting" : "Message";
      const inbound = l.direction === "INBOUND";
      return {
        id: l.id,
        kind: l.type === "EMAIL" ? "email" : l.type === "CALL" ? "call" : "other",
        at: l.createdAt,
        title: inbound ? `${what} from the customer` : what,
        detail: l.subject || l.content,
        who: inbound ? null : who(l.createdById),
      };
    }),
    ...visits.map((v): TimelineEvent => ({
      id: v.id, kind: "visit", at: v.createdAt, title: VISIT[v.status] ?? "Site visit",
      detail: [`For ${formatFollowUp(v.scheduledAt)}`, v.venue?.name].filter(Boolean).join(" · "), who: who(v.assignedToId),
    })),
    ...tasks.map((t): TimelineEvent => ({
      id: t.id, kind: "visit", at: t.createdAt, title: t.status === "DONE" ? "Show-around done" : "Show-around planned",
      detail: t.dueDate ? `For ${formatFollowUp(t.dueDate)}` : null, who: who(t.creatorId),
    })),
    ...quotes.flatMap((q): TimelineEvent[] => [
      { id: q.id, kind: "quote", at: q.createdAt, title: `Quotation ${q.quoteNumber} made`, who: who(q.createdById) },
      ...(q.sentAt ? [{ id: `${q.id}-sent`, kind: "quote" as const, at: q.sentAt, title: `Quotation ${q.quoteNumber} sent`, who: who(q.sentById) }] : []),
    ]),
  ];
  return newestFirst(events);
}
