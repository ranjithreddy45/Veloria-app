import "server-only";
import type { Prisma } from "@prisma/client";
import { NOT_MARKED_NON_CUSTOMER } from "@/lib/crm/caller-type";
import { hiddenToKeep } from "@/lib/crm/hidden-leads";
import { safeName } from "@/lib/fix-list/checks/rules";
import { prisma } from "@/lib/prisma";
import { mayErase } from "./rules";

// ============================================================
// Deleted leads: the reason, the review, and the hold on erasing them.
// ============================================================

type Tx = Prisma.TransactionClient;
type By = { id: string; name?: string | null };

/** Move leads to Trash and write down why, together. Returns the leads that were really deleted. */
export async function trashLeads(ids: string[], why: { reason: string; note: string | null }, by: By): Promise<string[]> {
  if (ids.length === 0) return [];
  const at = new Date();
  return prisma.$transaction(async (tx: Tx) => {
    const live = await tx.lead.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } });
    // The where again: a lead someone else deleted in between keeps their reason.
    for (const l of live) await tx.lead.updateMany({ where: { id: l.id, deletedAt: null }, data: { deletedAt: at } });
    const mine = await tx.lead.findMany({ where: { id: { in: live.map((l) => l.id) }, deletedAt: at }, select: { id: true } });
    await tx.leadDeletion.createMany({
      data: mine.map((l) => ({ leadId: l.id, reason: why.reason, note: why.note, deletedById: by.id, deletedByName: by.name ?? null, deletedAt: at })),
    });
    return mine.map((l) => l.id);
  }, { timeout: 30_000 });
}

/** Write down why for leads some other screen has just deleted (test leads, a replacing import), found by their exact deletion time. */
export async function recordDeletion(tx: Tx, at: Date, why: { reason: string; note: string | null }, by: By): Promise<void> {
  const leads = await tx.lead.findMany({ where: { deletedAt: at }, select: { id: true } });
  await tx.leadDeletion.createMany({
    data: leads.map((l) => ({ leadId: l.id, ...why, deletedById: by.id, deletedByName: by.name ?? null, deletedAt: at })),
  });
}

/** Leads that must not go to Trash in bulk: a deal, or money received. */
export async function protectedFromDelete(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const [deals, quotes] = await Promise.all([
    prisma.deal.findMany({ where: { leadId: { in: ids } }, select: { leadId: true } }),
    prisma.salesQuotation.findMany({ where: { leadId: { in: ids } }, select: { id: true, leadId: true, invoiceId: true } }),
  ]);
  const paid = quotes.length
    ? await prisma.invoice.findMany({
        where: {
          OR: [{ id: { in: quotes.flatMap((q) => q.invoiceId ?? []) } }, { salesQuotationId: { in: quotes.map((q) => q.id) } }],
          payments: { some: { status: "COMPLETED", amount: { gt: 0 } } },
        },
        select: { id: true, salesQuotationId: true },
      })
    : [];
  const out = new Set(deals.map((d) => d.leadId));
  for (const q of quotes) if (q.leadId && paid.some((i) => i.id === q.invoiceId || i.salesQuotationId === q.id)) out.add(q.leadId);
  return out;
}

/** Of these deleted leads, the ones nobody has agreed to yet (or agreed less than 30 days ago). */
export async function heldForReview(leads: readonly { id: string; deletedAt: Date | null }[], now: Date): Promise<Set<string>> {
  if (leads.length === 0) return new Set();
  const rows = await prisma.leadDeletion.findMany({
    where: { leadId: { in: leads.map((l) => l.id) }, decision: "AGREED" },
    select: { leadId: true, decision: true, deletedAt: true, decidedAt: true },
  });
  return new Set(leads.filter((l) => !l.deletedAt || !mayErase(l.deletedAt, rows.filter((r) => r.leadId === l.id), now)).map((l) => l.id));
}

export interface DeletedLead {
  id: string;
  title: string;
  customer: string;
  phone: string | null;
  source: string;
  ownerName: string | null;
  eventDate: Date | null;
  deletedAt: Date;
  deletedById: string | null;
  deletedByName: string | null;
  reason: string | null;
  note: string | null;
  /** Seconds of the longest call with this customer. */
  longestCall: number;
  /** The customer still has another lead that is not deleted. */
  hasOther: boolean;
}

/**
 * Every deleted lead nobody has agreed to, the ones most likely to be real
 * customers first. Left out: leads marked "not a customer" (they have their own
 * page with Undo) and the ones the owner had hidden for good.
 */
export async function deletedToReview(): Promise<DeletedLead[]> {
  const leads = await prisma.lead.findMany({
    where: { deletedAt: { not: null }, ...NOT_MARKED_NON_CUSTOMER },
    select: {
      id: true, title: true, source: true, eventDate: true, deletedAt: true, contactId: true,
      contact: { select: { firstName: true, lastName: true, company: true, phone: true } },
      assignedTo: { select: { name: true } },
    },
  });
  if (leads.length === 0) return [];
  const ids = leads.map((l) => l.id);
  const contacts = [...new Set(leads.map((l) => l.contactId))];
  const [hidden, rows, log, calls, others] = await Promise.all([
    hiddenToKeep(ids),
    prisma.leadDeletion.findMany({ where: { leadId: { in: ids } } }),
    // Deleted before reasons were asked for: the activity log still says who.
    prisma.activityLog.findMany({
      where: { entityId: { in: ids }, action: { in: ["BULK_DELETE", "deleted"] }, entityType: { in: ["lead", "Lead"] } },
      orderBy: { createdAt: "asc" },
      select: { entityId: true, userId: true, user: { select: { name: true } } },
    }),
    prisma.callLog.groupBy({ by: ["contactId"], where: { contactId: { in: contacts } }, _max: { durationSeconds: true } }),
    prisma.lead.findMany({ where: { contactId: { in: contacts }, deletedAt: null }, distinct: ["contactId"], select: { contactId: true } }),
  ]);
  const longest = new Map(calls.map((c) => [c.contactId, c._max.durationSeconds ?? 0]));
  const live = new Set(others.map((o) => o.contactId));
  const lastBy = new Map(log.map((a) => [a.entityId, { id: a.userId, name: a.user?.name ?? null }]));
  return leads
    .flatMap((l): DeletedLead[] => {
      const deletedAt = l.deletedAt!;
      const row = rows.find((r) => r.leadId === l.id && r.deletedAt.getTime() === deletedAt.getTime());
      if (hidden.has(l.id) || row?.decision) return [];
      const by = row ? { id: row.deletedById, name: row.deletedByName } : (lastBy.get(l.id) ?? { id: null, name: null });
      return [{
        id: l.id,
        title: l.title,
        customer: safeName(l.contact, l.title),
        phone: l.contact.phone,
        source: l.source,
        ownerName: l.assignedTo?.name ?? null,
        eventDate: l.eventDate,
        deletedAt,
        deletedById: by.id,
        deletedByName: by.name,
        reason: row?.reason ?? null,
        note: row?.note ?? null,
        longestCall: longest.get(l.contactId) ?? 0,
        hasOther: live.has(l.contactId),
      }];
    })
    .sort((a, b) => Number(a.hasOther) - Number(b.hasOther) || b.longestCall - a.longestCall || b.deletedAt.getTime() - a.deletedAt.getTime());
}

/** Agree to deletions, or bring the leads back. Nobody decides on their own deletions. */
export async function decideDeletions(ids: string[], decision: "AGREED" | "RESTORED", by: By): Promise<{ done: number; own: number }> {
  const wanted = new Set(ids);
  const open = (await deletedToReview()).filter((d) => wanted.has(d.id));
  const own = decision === "AGREED" ? open.filter((d) => d.deletedById === by.id) : [];
  const skip = new Set(own.map((d) => d.id));
  const now = new Date();
  let done = 0;
  for (const d of open) {
    if (skip.has(d.id)) continue;
    // One lead that cannot come back (its customer already has the same open lead) must not stop the rest.
    const ok = await prisma.$transaction(async (tx) => {
      // Still deleted, and the same deletion that was on screen.
      const n = decision === "RESTORED"
        ? await tx.lead.updateMany({ where: { id: d.id, deletedAt: d.deletedAt }, data: { deletedAt: null } })
        : { count: await tx.lead.count({ where: { id: d.id, deletedAt: d.deletedAt } }) };
      if (n.count === 0) return false;
      const set = { decision, decidedById: by.id, decidedByName: by.name ?? null, decidedAt: now };
      const had = await tx.leadDeletion.updateMany({ where: { leadId: d.id, deletedAt: d.deletedAt, decision: null }, data: set });
      if (had.count === 0) {
        await tx.leadDeletion.create({ data: { leadId: d.id, deletedAt: d.deletedAt, deletedById: d.deletedById, deletedByName: d.deletedByName, ...set } });
      }
      return true;
    }).catch((e) => {
      console.error("[DECIDE_DELETION]", d.id, e);
      return false;
    });
    if (ok) done++;
  }
  return { done, own: own.length };
}
