import "server-only";
import { callOutcomeLabel } from "@/lib/crm/call-outcome";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { leadStatusLabel } from "@/lib/crm/lead-status-label";
import { dropLoggedCopies, newestFirst, talkTime, viaWords, visitEvents, withoutRecorded, type TimelineEvent } from "@/lib/crm/lead-timeline";
import { OWN_SHOW_AROUND } from "@/lib/crm/visit-task";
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

const LOGGED: Record<string, string> = { EMAIL: "Email", SMS: "SMS", CALL: "Call", MEETING: "Meeting", NOTE: "Note" };

/** The caller's name on a call the phone system sent. */
function calledBy(metadata: unknown): string | null {
  const name = (metadata as { agentName?: unknown } | null)?.agentName;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

/**
 * Everything that happened on a lead. Read only. The caller checks access.
 * Calls and messages are kept per person, so a contact with two enquiries sees
 * a message that names no lead on both.
 */
export async function loadLeadTimeline(leadId: string, may: { quotes: boolean }): Promise<TimelineEvent[] | null> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, contactId: true, createdAt: true, createdById: true, attribution: { select: { leadId: true } } },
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
      select: { id: true, status: true, scheduledAt: true, createdAt: true, confirmedAt: true, completedAt: true, updatedAt: true, assignedToId: true, venue: { select: { name: true } } },
    }),
    prisma.task.findMany({
      where: { leadId, ...OWN_SHOW_AROUND },
      take: TAKE,
      select: { id: true, status: true, dueDate: true, createdAt: true, completedAt: true, creatorId: true },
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

  const visitLog = visits.length
    ? await prisma.activityLog.findMany({
        where: { entityType: "site_visit", entityId: { in: visits.map((v) => v.id) } },
        orderBy: { createdAt: "asc" },
        select: { id: true, entityId: true, action: true, changes: true, createdAt: true, userId: true },
      })
    : [];
  // A lead that came in by itself is saved under an admin's name, who did not enter it.
  const enteredBy = lead.attribution ? null : lead.createdById;

  const ids = new Set<string>();
  for (const id of [
    enteredBy,
    ...notes.map((n) => n.authorId),
    ...logs.flatMap((l) => [l.createdById, l.callLog?.agentId]),
    ...visits.map((v) => v.assignedToId),
    ...visitLog.map((l) => l.userId),
    ...tasks.map((t) => t.creatorId),
    ...quotes.flatMap((q) => [q.createdById, q.sentById]),
    ...old.map((o) => o.userId),
  ]) if (id) ids.add(id);
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, email: true, role: true } });
  const names = new Map(users.map((u) => [u.id, u.name ?? u.email]));
  const admins = new Set(users.filter((u) => u.role === "ADMIN" || u.role === "SUPER_ADMIN").map((u) => u.id));
  const who = (id: string | null | undefined) => (id ? (names.get(id) ?? null) : null);

  const about = logs.filter((l) => {
    const stamped = (l.metadata as { leadId?: unknown } | null)?.leadId;
    return typeof stamped !== "string" || stamped === leadId;
  });

  const events: TimelineEvent[] = [
    { id: "created", kind: "created", at: lead.createdAt, title: lead.attribution ? "Enquiry came in" : "Lead created", who: who(enteredBy) },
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
      // A caller the app did not recognise is saved under an admin: show the phone system's name.
      who: (admins.has(l.callLog!.agentId) ? calledBy(l.metadata) : null) ?? who(l.callLog!.agentId),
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
      messages.map((m) => ({ at: m.sentAt, direction: m.direction })),
    ).map((l): TimelineEvent => ({ id: l.id, kind: "whatsapp", at: l.at, title: l.direction === "INBOUND" ? "Customer wrote on WhatsApp" : "WhatsApp message", detail: l.content, who: l.direction === "INBOUND" ? null : who(l.createdById) })),
    ...about.filter((l) => l.type !== "WHATSAPP" && !l.callLog).map((l): TimelineEvent => {
      const what = LOGGED[l.type] ?? "Message";
      const inbound = l.direction === "INBOUND" && l.type !== "NOTE";
      return {
        id: l.id,
        kind: l.type === "EMAIL" ? "email" : l.type === "CALL" ? "call" : l.type === "NOTE" ? "note" : "other",
        at: l.createdAt,
        title: inbound ? `${what} from the customer` : what,
        // An email's body is long and may be HTML, so its subject stands for it.
        detail: l.type === "EMAIL" ? l.subject || l.content : [l.subject, l.content].filter(Boolean).join(": "),
        who: inbound ? null : who(l.createdById),
      };
    }),
    ...visits.flatMap((v) => {
      const log = visitLog.filter((l) => l.entityId === v.id);
      const host = who(v.assignedToId);
      return visitEvents(
        v,
        [`For ${formatFollowUp(v.scheduledAt)}`, v.venue?.name, host && `Host: ${host}`].filter(Boolean).join(" · "),
        who(log.find((l) => l.action === "CREATE")?.userId),
        log.flatMap((l) => {
          const status = (l.changes as { status?: unknown } | null)?.status;
          return typeof status === "string" ? [{ id: l.id, at: l.createdAt, status, who: who(l.userId) }] : [];
        }),
      );
    }),
    ...tasks.flatMap((t): TimelineEvent[] => [
      { id: t.id, kind: "visit", at: t.createdAt, title: "Show-around planned", detail: t.dueDate ? `For ${formatFollowUp(t.dueDate)}` : null, who: who(t.creatorId) },
      ...(t.status === "DONE" && t.completedAt ? [{ id: `${t.id}-done`, kind: "visit" as const, at: t.completedAt, title: "Show-around done", who: null }] : []),
    ]),
    ...quotes.flatMap((q): TimelineEvent[] => [
      { id: q.id, kind: "quote", at: q.createdAt, title: `Quotation ${q.quoteNumber} made`, who: who(q.createdById) },
      ...(q.sentAt ? [{ id: `${q.id}-sent`, kind: "quote" as const, at: q.sentAt, title: `Quotation ${q.quoteNumber} sent`, who: who(q.sentById) }] : []),
    ]),
  ];
  return newestFirst(events);
}
