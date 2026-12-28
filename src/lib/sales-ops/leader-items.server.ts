import "server-only";
import { prisma } from "@/lib/prisma";
import { HANDLED_LEAD_MIN } from "@/lib/crm/follow-up-missed";
import { effectiveDue } from "@/lib/crm/follow-up-time";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { salesAccountabilityOn } from "./access.server";
import { EVENT_SOON_MS, RAISE_AFTER_MS, RAISE_LOOKBACK_MS, shouldRaise } from "./rules";

// ============================================================
// Keeps the Head of Sales' list of missed follow-ups. Runs in the 5-minute
// lane. It only writes to its own table, never to a lead, and sends nothing.
// ============================================================

const CLOSED = ["WON", "LOST"] as ("WON" | "LOST")[];
const DAY = 24 * 60 * 60 * 1000;

/** When each lead's customer was last called or its last note written, since `from`. */
async function lastContact(leads: { id: string; contactId: string }[], from: Date): Promise<Map<string, Date>> {
  if (leads.length === 0) return new Map();
  const [calls, notes] = await Promise.all([
    prisma.callLog.groupBy({ by: ["contactId"], where: { contactId: { in: [...new Set(leads.map((l) => l.contactId))] }, createdAt: { gte: from }, ...QUALIFYING_CALL }, _max: { createdAt: true } }),
    prisma.crmNote.groupBy({ by: ["leadId"], where: { leadId: { in: leads.map((l) => l.id) }, createdAt: { gte: from } }, _max: { createdAt: true } }),
  ]);
  const call = new Map(calls.map((c) => [c.contactId, c._max.createdAt]));
  const note = new Map(notes.map((n) => [n.leadId, n._max.createdAt]));
  const out = new Map<string, Date>();
  for (const l of leads) {
    const at = Math.max(call.get(l.contactId)?.getTime() ?? 0, note.get(l.id)?.getTime() ?? 0);
    if (at) out.set(l.id, new Date(at));
  }
  return out;
}

const countsFrom = (dueAt: Date) => dueAt.getTime() - HANDLED_LEAD_MIN * 60_000;

export async function refreshLeaderItems(now: Date = new Date()): Promise<{ raised: number; cleared: number } | { skipped: string }> {
  if (!(await salesAccountabilityOn())) return { skipped: "Sales accountability is off" };

  // ---- Clear what no longer waits ----
  const open = await prisma.salesLeaderItem.findMany({ where: { clearedAt: null }, select: { id: true, leadId: true, followUpAt: true, dueAt: true } });
  let cleared = 0;
  if (open.length) {
    const leads = await prisma.lead.findMany({ where: { id: { in: open.map((o) => o.leadId) } }, select: { id: true, contactId: true, status: true, deletedAt: true, followUpDate: true } });
    const byId = new Map(leads.map((l) => [l.id, l]));
    const contact = await lastContact(leads, new Date(Math.min(...open.map((o) => countsFrom(o.dueAt)))));
    for (const o of open) {
      const l = byId.get(o.leadId);
      const at = contact.get(o.leadId);
      const how =
        at && at.getTime() >= countsFrom(o.dueAt) ? "CONTACTED"
        : !l || l.deletedAt ? "DELETED"
        : (CLOSED as string[]).includes(l.status) ? "CLOSED"
        : l.followUpDate?.getTime() !== o.followUpAt.getTime() ? "MOVED"
        : null;
      if (!how) continue;
      cleared += (await prisma.salesLeaderItem.updateMany({ where: { id: o.id, clearedAt: null }, data: { clearedAt: now, clearedHow: how } })).count;
    }
  }

  // ---- Raise new ones ----
  // A date with no time falls due 18 h after its stored midnight, so nothing due is missed by reading the stored time.
  const late = await prisma.lead.findMany({
    where: {
      deletedAt: null,
      status: { notIn: CLOSED },
      followUpDate: { lte: new Date(now.getTime() - RAISE_AFTER_MS) },
      OR: [
        { followUpDate: { gte: new Date(now.getTime() - RAISE_LOOKBACK_MS - DAY) } },
        { eventDate: { gt: new Date(now.getTime() - DAY), lte: new Date(now.getTime() + EVENT_SOON_MS) } },
      ],
    },
    select: { id: true, contactId: true, followUpDate: true, eventDate: true, assignedToId: true },
  });
  const due = late.map((l) => ({ ...l, dueAt: effectiveDue(l.followUpDate!) })).filter((l) => shouldRaise(l, now));
  if (due.length === 0) return { raised: 0, cleared };
  const contact = await lastContact(due, new Date(Math.min(...due.map((d) => countsFrom(d.dueAt)))));
  const rows = due
    .filter((d) => (contact.get(d.id)?.getTime() ?? 0) < countsFrom(d.dueAt))
    .map((d) => ({ leadId: d.id, followUpAt: d.followUpDate!, dueAt: d.dueAt, ownerId: d.assignedToId, raisedAt: now }));
  const made = await prisma.salesLeaderItem.createMany({ data: rows, skipDuplicates: true });
  return { raised: made.count, cleared };
}
