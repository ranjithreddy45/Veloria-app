import "server-only";
import { prisma } from "@/lib/prisma";
import { leadsWithPayment } from "@/lib/fix-list/checks/lead-payments.server";
import { salesAccountabilityOn } from "./access.server";
import { checkUnpaid, unpaidReasonHolds, type UnpaidAnswer } from "./rules";

// ============================================================
// Two things a lead must have, wherever its status is changed from:
//   Proposal sent / Negotiation: an expected value. Taken from its quotation
//   when there is one, so nobody types it twice.
//   Won: a payment, or the reason there is none yet.
// Does nothing while the `sales_accountability` switch is off.
// ============================================================

const NEEDS_VALUE = new Set(["PROPOSAL_SENT", "NEGOTIATION"]);
export const VALUE_NEEDED = "This lead has no expected value. Open the lead, choose Edit and fill in Estimated value first.";
export const UNPAID_ONE_BY_ONE = "Won needs a payment or a reason why there is none yet. Mark those leads Won one at a time.";

/** What the lead's newest live quotation comes to. */
async function quotedValues(leadIds: string[]): Promise<Map<string, number>> {
  const quotes = await prisma.salesQuotation.findMany({
    where: { leadId: { in: leadIds }, supersededById: null, status: { in: ["APPROVED", "SENT", "CONVERTED"] }, grandTotal: { gt: 0 } },
    orderBy: { createdAt: "asc" },
    select: { leadId: true, grandTotal: true },
  });
  return new Map(quotes.map((q) => [q.leadId!, Number(q.grandTotal)]));
}

/** Fill in the expected value from the quotation, only where it is empty. Returns how many were filled. */
export async function fillValuesFromQuotes(leadIds: string[]): Promise<number> {
  const quoted = await quotedValues(leadIds);
  let n = 0;
  for (const [id, value] of quoted) {
    const r = await prisma.lead.updateMany({ where: { id, OR: [{ estimatedValue: null }, { estimatedValue: 0 }] }, data: { estimatedValue: value } });
    n += r.count;
  }
  return n;
}

/** After a quotation is approved or booked. Best effort: never stops the quotation. */
export async function fillLeadValue(leadId: string | null | undefined): Promise<void> {
  if (!leadId) return;
  try {
    if (await salesAccountabilityOn()) await fillValuesFromQuotes([leadId]);
  } catch (e) {
    console.error("[SALES_VALUE_FROM_QUOTE]", e);
  }
}

/** Does this lead still need a reason before it can be Won? (Asked by the Won dialog when it opens.) */
export async function wonNeedsReason(leadId: string, now = new Date()): Promise<boolean> {
  if (!(await salesAccountabilityOn())) return false;
  if ((await leadsWithPayment()).has(leadId)) return false;
  return !unpaidReasonHolds(await prisma.leadWonUnpaid.findUnique({ where: { leadId } }), now);
}

/** For a Won lead's own page: nothing to show, or whether it still needs a reason and the one given. */
export async function unpaidOnLead(leadId: string, status: string, now = new Date()): Promise<{ needed: boolean; reason: string | null; note: string | null; expectedAt: Date | null; byName: string | null } | null> {
  if (status !== "WON" || !(await salesAccountabilityOn()) || (await leadsWithPayment()).has(leadId)) return null;
  const r = await prisma.leadWonUnpaid.findUnique({ where: { leadId } });
  return { needed: !unpaidReasonHolds(r, now), reason: r?.reason ?? null, note: r?.note ?? null, expectedAt: r?.expectedAt ?? null, byName: r?.byName ?? null };
}

export async function saveUnpaidReason(leadId: string, answer: UnpaidAnswer | null | undefined, by: { id: string; name?: string | null }, now = new Date()): Promise<string | null> {
  const r = checkUnpaid(answer, now);
  if (!r.ok) return r.error;
  const data = { reason: r.reason, note: r.note, expectedAt: r.expectedAt, byId: by.id, byName: by.name ?? null };
  await prisma.leadWonUnpaid.upsert({ where: { leadId }, create: { leadId, ...data }, update: data });
  return null;
}

/**
 * May these leads take this status? Maps each refused lead to the reason.
 * Leads that already have the status are never refused.
 */
export async function salesStatusProblems(leadIds: string[], status: string, unpaid?: UnpaidAnswer | null, now = new Date()): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (leadIds.length === 0 || (status !== "WON" && !NEEDS_VALUE.has(status)) || !(await salesAccountabilityOn())) return out;
  const leads = await prisma.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, status: true, estimatedValue: true } });
  const moving = leads.filter((l) => l.status !== status);

  if (NEEDS_VALUE.has(status)) {
    const empty = moving.filter((l) => !(Number(l.estimatedValue ?? 0) > 0)).map((l) => l.id);
    if (empty.length === 0) return out;
    const quoted = await quotedValues(empty);
    for (const id of empty) if (!quoted.has(id)) out.set(id, VALUE_NEEDED);
    await fillValuesFromQuotes([...quoted.keys()]);
    return out;
  }

  if (moving.length === 0) return out;
  const [paid, saved] = await Promise.all([leadsWithPayment(), prisma.leadWonUnpaid.findMany({ where: { leadId: { in: moving.map((l) => l.id) } } })]);
  for (const l of moving) {
    if (paid.has(l.id) || unpaidReasonHolds(saved.find((s) => s.leadId === l.id), now)) continue;
    const r = checkUnpaid(unpaid, now);
    if (!r.ok) out.set(l.id, r.error);
  }
  return out;
}
