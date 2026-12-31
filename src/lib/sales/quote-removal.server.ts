import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { formatINR } from "@/lib/utils";
import { pickLiveQuote } from "./lead-journey";
import type { QuoteRemovalCheck } from "./quote-removal";

// ============================================================
// Taking a wrong quotation off, and putting it back.
// ------------------------------------------------------------
// The row leaves SalesQuotation (so every total, list and check stops seeing it
// without knowing about removals) and is kept whole in RemovedQuotation.
// Never removed: a quotation with money received, a blocked slot or a vendor
// bill. An unpaid invoice is cancelled first, by the invoice's own cancel action.
// ============================================================

type Db = Prisma.TransactionClient | typeof prisma;
type By = { id: string; name?: string | null };
export type RemovalResult<T> = { ok: true; data: T } | { ok: false; error: string };

const PENDING_INVOICE = "__pending__";
const PENDING_MS = 5 * 60 * 1000;
const KEPT_WITH_QUOTE = { transitions: true, revisions: true, lineCosts: true } as const;

type FullQuote = Prisma.SalesQuotationGetPayload<{ include: typeof KEPT_WITH_QUOTE }>;
type QuoteRef = { id: string; invoiceId: string | null; bookingId: string | null; updatedAt: Date };

/** Every invoice raised from this quotation, through either link. */
function invoicesOf(db: Db, q: QuoteRef) {
  return db.invoice.findMany({
    where: { OR: [{ salesQuotationId: q.id }, ...(q.invoiceId && q.invoiceId !== PENDING_INVOICE ? [{ id: q.invoiceId }] : [])] },
    select: {
      id: true, invoiceNumber: true, status: true, totalAmount: true, paidAmount: true,
      payments: { where: { status: { in: ["COMPLETED", "PROCESSING", "REFUNDED"] } }, select: { id: true }, take: 1 },
    },
  });
}

async function look(db: Db, q: QuoteRef): Promise<{ blockers: string[]; unpaid: { id: string; invoiceNumber: string; total: number }[] }> {
  const [booking, bills, invoices] = await Promise.all([
    q.bookingId ? db.booking.findUnique({ where: { id: q.bookingId }, select: { status: true } }) : null,
    db.vendorBill.findMany({ where: { quotationId: q.id, status: { not: "CANCELLED" } }, select: { billNumber: true } }),
    invoicesOf(db, q),
  ]);
  const blockers: string[] = [];
  const unpaid: { id: string; invoiceNumber: string; total: number }[] = [];
  if (booking && booking.status !== "CANCELLED") blockers.push("It has a blocked slot. Cancel the booking first.");
  if (bills.length > 0) blockers.push(`Vendor bill ${bills.map((b) => b.billNumber).join(", ")} was raised from it. Cancel the bill first.`);
  if (q.invoiceId === PENDING_INVOICE && q.updatedAt.getTime() > Date.now() - PENDING_MS) blockers.push("Its invoice is being raised right now. Try again in a few minutes.");
  for (const i of invoices) {
    const paid = Number(i.paidAmount);
    if (paid > 0) blockers.push(`${formatINR(paid)} was received on invoice ${i.invoiceNumber}. Use Edit quote to correct it instead.`);
    else if (i.payments.length > 0) blockers.push(`Invoice ${i.invoiceNumber} has a payment on record. Use Edit quote to correct it instead.`);
    else if (i.status !== "CANCELLED" && i.status !== "REFUNDED") unpaid.push({ id: i.id, invoiceNumber: i.invoiceNumber, total: Number(i.totalAmount) });
  }
  return { blockers, unpaid };
}

const QUOTE_REF = { id: true, quoteNumber: true, leadId: true, invoiceId: true, bookingId: true, updatedAt: true, supersededById: true } as const;

export async function checkRemoval(id: string): Promise<(QuoteRemovalCheck & { unpaid: { id: string; invoiceNumber: string }[] }) | null> {
  const q = await prisma.salesQuotation.findUnique({ where: { id }, select: QUOTE_REF });
  if (!q) return null;
  const [{ blockers, unpaid }, onLead] = await Promise.all([
    look(prisma, q),
    q.leadId
      ? prisma.salesQuotation.findMany({
          where: { leadId: q.leadId },
          select: { id: true, quoteNumber: true, status: true, createdAt: true, supersededById: true, invoiceId: true, bookingId: true, tierLabel: true },
        })
      : [],
  ]);
  // The lead as it will be: this one gone, and whatever it replaced handed on.
  const after = onLead.filter((o) => o.id !== id).map((o) => (o.supersededById === id ? { ...o, supersededById: q.supersededById } : o));
  return {
    quoteNumber: q.quoteNumber,
    blockers,
    invoices: unpaid.map((i) => ({ invoiceNumber: i.invoiceNumber, total: i.total })),
    unpaid,
    isLive: pickLiveQuote(onLead)?.id === id,
    nextLive: pickLiveQuote(after)?.quoteNumber ?? null,
  };
}

interface Snapshot {
  quote: Record<string, unknown>;
  transitions: Record<string, unknown>[];
  revisions: Record<string, unknown>[];
  lineCosts: Record<string, unknown>[];
  /** Older versions this one had replaced. */
  replaced: string[];
  /** Options of customer links that showed this quotation; kept for the record, not put back. */
  tiers: Record<string, unknown>[];
}

const plain = <T>(v: unknown): T => JSON.parse(JSON.stringify(v)) as T;

/** Take the quotation off. Its unpaid invoice must already be cancelled. */
export async function removeQuotation(
  id: string,
  why: { reason: string; note: string | null; cancelledInvoice: string | null },
  by: By,
): Promise<RemovalResult<{ quoteNumber: string; leadId: string | null }>> {
  return prisma.$transaction(async (tx): Promise<RemovalResult<{ quoteNumber: string; leadId: string | null }>> => {
    // Held until we are done, so an invoice, a booking or an edit can't slip in.
    await tx.$queryRaw`SELECT "id" FROM "SalesQuotation" WHERE "id" = ${id} FOR UPDATE`;
    const row: FullQuote | null = await tx.salesQuotation.findUnique({ where: { id }, include: KEPT_WITH_QUOTE });
    if (!row) return { ok: false, error: "Quotation not found" };
    const now = await look(tx, row);
    if (now.blockers.length > 0) return { ok: false, error: now.blockers[0] };
    if (now.unpaid.length > 0) return { ok: false, error: `Invoice ${now.unpaid[0].invoiceNumber} is still open. Refresh and try again.` };

    const [replaced, tiers] = await Promise.all([
      tx.salesQuotation.findMany({ where: { supersededById: id }, select: { id: true, status: true } }),
      tx.quoteTier.findMany({ where: { quotationId: id } }),
    ]);
    const { transitions, revisions, lineCosts, ...quote } = row;
    await tx.removedQuotation.create({
      data: {
        quotationId: id,
        quoteNumber: row.quoteNumber,
        leadId: row.leadId,
        clientName: row.clientName,
        grandTotal: row.grandTotal,
        status: row.status,
        reason: why.reason,
        note: why.note,
        cancelledInvoice: why.cancelledInvoice,
        snapshot: plain<Prisma.InputJsonObject>({ quote, transitions, revisions, lineCosts, replaced: replaced.map((r) => r.id), tiers } satisfies Record<keyof Snapshot, unknown>),
        removedById: by.id,
        removedByName: by.name ?? null,
      },
    });
    // The versions it replaced go back to what replaced IT; usually nothing, so they are current again.
    await tx.salesQuotation.updateMany({ where: { supersededById: id }, data: { supersededById: row.supersededById, supersededAt: row.supersededAt } });
    if (!row.supersededById && replaced.length > 0) {
      await tx.salesQuotationTransition.createMany({
        data: replaced.map((r) => ({ quotationId: r.id, fromStatus: r.status, toStatus: r.status, actorId: by.id, note: `${row.quoteNumber} was removed; this is the current version again` })),
      });
    }
    // The customer must not open or pay a quotation that is gone.
    await tx.quoteShareLink.updateMany({ where: { primaryQuotationId: id, status: "ACTIVE" }, data: { status: "REVOKED" } });
    await tx.quoteTier.deleteMany({ where: { quotationId: id } });
    await tx.salesQuotation.delete({ where: { id } }); // history, edits and line costs go with it (cascade), all in the snapshot
    return { ok: true, data: { quoteNumber: row.quoteNumber, leadId: row.leadId } };
  }, { timeout: 30_000 });
}

/** The version that stands in for `id` today, following versions that were removed since. */
async function stillThere(tx: Prisma.TransactionClient, id: string | null): Promise<string | null> {
  for (let hop = 0; id && hop < 20; hop++) {
    if (await tx.salesQuotation.findUnique({ where: { id }, select: { id: true } })) return id;
    const gone = await tx.removedQuotation.findFirst({ where: { quotationId: id }, orderBy: { removedAt: "desc" }, select: { snapshot: true } });
    id = ((gone?.snapshot as unknown as Snapshot | undefined)?.quote.supersededById as string | null | undefined) ?? null;
  }
  return null;
}

/** Put a removed quotation back as it was. A cancelled invoice and a stopped customer link stay as they are. */
export async function restoreQuotation(removedId: string, by: By): Promise<RemovalResult<{ id: string; quoteNumber: string; leadId: string | null }>> {
  return prisma.$transaction(async (tx): Promise<RemovalResult<{ id: string; quoteNumber: string; leadId: string | null }>> => {
    // Two people pressing Restore: only one gets it.
    const claim = await tx.removedQuotation.updateMany({ where: { id: removedId, restoredAt: null }, data: { restoredAt: new Date(), restoredById: by.id, restoredByName: by.name ?? null } });
    if (claim.count === 0) return { ok: false, error: "This quotation was already put back." };
    const gone = await tx.removedQuotation.findUniqueOrThrow({ where: { id: removedId } });
    const s = gone.snapshot as unknown as Snapshot;
    const quote = s.quote as unknown as Omit<FullQuote, keyof typeof KEPT_WITH_QUOTE>;
    // Any of these may have been merged or deleted since.
    const [lead, contact, venue, slab, booking, supersededById] = await Promise.all([
      quote.leadId ? tx.lead.findUnique({ where: { id: quote.leadId }, select: { id: true } }) : null,
      quote.contactId ? tx.contact.findUnique({ where: { id: quote.contactId }, select: { id: true } }) : null,
      quote.venueId ? tx.venue.findUnique({ where: { id: quote.venueId }, select: { id: true } }) : null,
      quote.taxSlabId ? tx.venueTaxSlab.findUnique({ where: { id: quote.taxSlabId }, select: { id: true } }) : null,
      quote.bookingId ? tx.booking.findUnique({ where: { id: quote.bookingId }, select: { status: true } }) : null,
      stillThere(tx, quote.supersededById),
    ]);
    const bookingLives = !!booking && booking.status !== "CANCELLED";
    await tx.salesQuotation.create({
      data: {
        ...quote,
        inputsJson: quote.inputsJson as Prisma.InputJsonValue,
        outputsJson: quote.outputsJson === null ? Prisma.DbNull : (quote.outputsJson as Prisma.InputJsonValue),
        leadId: lead?.id ?? null,
        contactId: contact?.id ?? null,
        venueId: venue?.id ?? null,
        taxSlabId: slab?.id ?? null,
        bookingId: bookingLives ? quote.bookingId : null,
        slotBlockedAt: bookingLives ? quote.slotBlockedAt : null,
        invoiceId: null,
        shareLinkToken: null,
        supersededById,
        supersededAt: supersededById ? quote.supersededAt : null,
      },
    });
    await tx.salesQuotationTransition.createMany({ data: s.transitions as unknown as Prisma.SalesQuotationTransitionCreateManyInput[] });
    await tx.salesQuotationRevision.createMany({ data: s.revisions as unknown as Prisma.SalesQuotationRevisionCreateManyInput[] });
    await tx.salesQuoteLineCost.createMany({ data: s.lineCosts as unknown as Prisma.SalesQuoteLineCostCreateManyInput[] });
    await tx.salesQuotationTransition.create({ data: { quotationId: quote.id, fromStatus: quote.status, toStatus: quote.status, actorId: by.id, note: "Put back from Removed quotations" } });
    // The versions it had replaced step back again, unless a newer one has replaced them since.
    if (s.replaced.length > 0) {
      await tx.salesQuotation.updateMany({
        where: { id: { in: s.replaced }, supersededById },
        data: { supersededById: quote.id, supersededAt: new Date() },
      });
    }
    return { ok: true, data: { id: quote.id, quoteNumber: gone.quoteNumber, leadId: lead?.id ?? null } };
  }, { timeout: 30_000 });
}
