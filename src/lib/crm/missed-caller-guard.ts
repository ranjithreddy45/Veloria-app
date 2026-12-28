import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MISSED_DISPOSITIONS } from "@/lib/front-desk/missed-call-rules";
import { CALLER_UNKNOWN_WHERE, phoneKey } from "./caller-type";
import { QUALIFYING_CALL } from "./lead-worklist";

// ============================================================
// A missed caller can't be deleted until we call back or say who it was
// (owner, 28 Dec 2026: 13 callers we never rang back were deleted in five days).
//
// Only a call lead nobody has identified: a website or ad lead was not made by
// the call, and one with a deal or a quotation is plainly being worked. Lost
// counts too, or "mark lost, then delete" would walk around the rule.
// Marking Vendor / Staff / Other removes the lead by itself, so a wrong number
// never needs Delete. Leads already in Trash are not touched.
// ============================================================

const UNIDENTIFIED: Prisma.LeadWhereInput = {
  source: CALLER_UNKNOWN_WHERE.source,
  callerType: null,
  status: { in: [...CALLER_UNKNOWN_WHERE.status.in, "LOST"] },
  deal: { is: null },
  quotes: { none: {} },
  salesQuotations: { none: {} },
};

/** Which of these leads must stay: we missed their call and nobody has rung back. */
export async function missedCallersToKeep(leadIds: readonly string[]): Promise<Set<string>> {
  if (leadIds.length === 0) return new Set();
  const leads = await prisma.lead.findMany({
    where: { AND: [{ id: { in: [...leadIds] }, deletedAt: null }, UNIDENTIFIED] },
    select: { id: true, contactId: true, contact: { select: { phone: true } } },
  });
  if (leads.length === 0) return new Set();
  const contactIds = [...new Set(leads.map((l) => l.contactId))];
  const keys = [...new Set(leads.map((l) => phoneKey(l.contact.phone)).filter(Boolean))];

  const [missed, answered, others, marked] = await Promise.all([
    prisma.callLog.groupBy({
      by: ["contactId"],
      where: {
        contactId: { in: contactIds },
        disposition: { in: [...MISSED_DISPOSITIONS] },
        communication: { direction: "INBOUND" },
      },
      _max: { createdAt: true },
    }),
    prisma.callLog.groupBy({
      by: ["contactId"],
      where: { contactId: { in: contactIds }, ...QUALIFYING_CALL },
      _max: { createdAt: true },
    }),
    // Another open lead for the same person keeps the caller in front of us.
    prisma.lead.findMany({
      where: { contactId: { in: contactIds }, id: { notIn: [...leadIds] }, deletedAt: null, status: { not: "LOST" } },
      select: { contactId: true },
    }),
    prisma.nonCustomerNumber.findMany({ where: { phoneKey: { in: keys } }, select: { phoneKey: true } }),
  ]);

  const missedAt = new Map(missed.map((m) => [m.contactId, m._max.createdAt]));
  const spokeAt = new Map(answered.map((a) => [a.contactId, a._max.createdAt]));
  const stillOpen = new Set(others.map((o) => o.contactId));
  const known = new Set(marked.map((m) => m.phoneKey));
  return new Set(
    leads
      .filter((l) => {
        const at = missedAt.get(l.contactId);
        if (!at || stillOpen.has(l.contactId) || known.has(phoneKey(l.contact.phone))) return false;
        const spoke = spokeAt.get(l.contactId);
        return !spoke || spoke <= at;
      })
      .map((l) => l.id),
  );
}

const HOW =
  'Call them back, or answer "Who was this call?" (Vendor, Staff or Other removes it for you). If the lead is Lost, reopen it first.';

export const MISSED_CALLER_KEPT = `We missed this caller and nobody has called back yet, so the lead can't be deleted. ${HOW}`;

export function missedCallersKeptText(n: number): string {
  return `${n === 1 ? "1 lead was" : `${n} leads were`} kept: we missed their call and nobody has called back yet. ${HOW}`;
}
