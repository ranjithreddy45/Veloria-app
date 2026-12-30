import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istDayKey } from "@/lib/crm/ist-month";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { SLA_WATCHED_STATUSES } from "@/lib/crm/sla-statuses";
import { ATTENTION_CAP, type AttentionRow } from "@/lib/home/needs-attention";

// ============================================================
// The follow-ups and approvals behind the dashboard's "Needs attention".
// Reads only. Whoever calls this checks the permission first (leads:read for
// follow-ups, quotes:approve for quotations).
// ============================================================

const OPEN: Prisma.EnumLeadStatusFilter["in"] = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"];

/** Past the first-reply deadline: the Leads page's ?due=late list. */
const lateWhere = (now: Date): Prisma.LeadWhereInput => ({ deletedAt: null, status: { in: SLA_WATCHED_STATUSES }, firstRespondedAt: null, firstContactDue: { not: null, lt: now } });
/** Follow-up date passed: the Leads page's ?due=overdue list. */
const overdueWhere = (now: Date): Prisma.LeadWhereInput => ({ deletedAt: null, status: { in: OPEN }, followUpDate: { not: null, lt: now } });

const select = {
  id: true,
  title: true,
  eventType: true,
  followUpDate: true,
  firstContactDue: true,
  contact: { select: { firstName: true, lastName: true } },
  assignedTo: { select: { id: true, name: true, email: true } },
} satisfies Prisma.LeadSelect;

type Row = Prisma.LeadGetPayload<{ select: typeof select }>;

const row = (l: Row, late: boolean): AttentionRow => ({
  id: `lead-${l.id}`,
  kind: "followup",
  name: maskPhoneName(`${l.contact?.firstName ?? ""} ${l.contact?.lastName ?? ""}`.trim() || l.title),
  what: [l.eventType?.trim(), late ? "no first reply yet" : "follow-up due"].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase()),
  ownerId: l.assignedTo?.id ?? null,
  ownerName: l.assignedTo ? (l.assignedTo.name ?? l.assignedTo.email) : null,
  dueKey: istDayKey((late ? l.firstContactDue : l.followUpDate)!),
  amount: null,
  href: `/leads/${l.id}`,
});

export interface FollowUps {
  /** Open leads waiting on someone: no first reply in time, or a follow-up date that has passed. Each lead once. */
  total: number;
  rows: AttentionRow[];
}

/** `ownerId` null = everyone. Unanswered enquiries first, then the follow-ups that fell due most recently. */
export async function loadFollowUps(ownerId: string | null, now: Date = new Date()): Promise<FollowUps> {
  const owner: Prisma.LeadWhereInput = ownerId ? { assignedToId: ownerId } : {};
  const [total, late, overdue] = await Promise.all([
    prisma.lead.count({ where: { AND: [owner, { OR: [lateWhere(now), overdueWhere(now)] }] } }),
    prisma.lead.findMany({ where: { AND: [owner, lateWhere(now)] }, orderBy: [{ firstContactDue: "desc" }, { id: "asc" }], take: ATTENTION_CAP, select }),
    prisma.lead.findMany({ where: { AND: [owner, overdueWhere(now)] }, orderBy: [{ followUpDate: "desc" }, { id: "asc" }], take: ATTENTION_CAP * 2, select }),
  ]);
  const seen = new Set(late.map((l) => l.id));
  const rows = [...late.map((l) => row(l, true)), ...overdue.filter((l) => !seen.has(l.id)).map((l) => row(l, false))];
  return { total, rows: rows.slice(0, ATTENTION_CAP) };
}

/** Who holds leads that are waiting, most first, for the person picker. */
export async function loadFollowUpHolders(now: Date = new Date()): Promise<{ id: string; name: string; count: number }[]> {
  const groups = await prisma.lead.groupBy({ by: ["assignedToId"], where: { OR: [lateWhere(now), overdueWhere(now)] }, _count: { _all: true } });
  const ids = groups.flatMap((g) => g.assignedToId ?? []);
  if (ids.length === 0) return [];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  const countOf = new Map(groups.map((g) => [g.assignedToId, g._count._all]));
  return users
    .map((u) => ({ id: u.id, name: u.name ?? u.email ?? "Unnamed", count: countOf.get(u.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Quotations waiting for approval, longest waiting first. */
export async function loadWaitingApprovals(): Promise<{ total: number; rows: AttentionRow[] }> {
  const where: Prisma.SalesQuotationWhereInput = { status: "PENDING_APPROVAL" };
  const [total, quotes] = await Promise.all([
    prisma.salesQuotation.count({ where }),
    prisma.salesQuotation.findMany({
      where,
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      take: ATTENTION_CAP,
      select: { id: true, quoteNumber: true, clientName: true, grandTotal: true, submittedBy: { select: { id: true, name: true } } },
    }),
  ]);
  return {
    total,
    rows: quotes.map((q) => ({
      id: `quote-${q.id}`,
      kind: "approval" as const,
      name: maskPhoneName(q.clientName || q.quoteNumber),
      what: "Quotation to approve",
      ownerId: q.submittedBy?.id ?? null,
      ownerName: q.submittedBy?.name ?? null,
      dueKey: null,
      amount: Number(q.grandTotal),
      href: "/approvals",
    })),
  };
}
