// ============================================================
// finance-ops step 3: receipts against the bank, and the Daily close (screen 2).
// Matching is automatic only when certain (matching.ts); uncertain matches are
// suggestions Finance confirms. A receipt is matched once (FinReceiptMatch is
// unique on the receipt) and no payment record is ever created here.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { dayLabel } from "@/lib/finance-ops/chase";
import { matchReceipts, gatewayMatched, refsIn, type BankLineFact, type ReceiptFact } from "@/lib/finance-ops/matching";
import { quoteIdsForInvoices } from "./invoice-quote";
import { chaseSince } from "./receivables";

type Db = Prisma.TransactionClient | typeof prisma;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

export interface ReceiptRow extends ReceiptFact {
  label: string;
  invoiceId: string;
  invoiceNumber: string;
  ownerUserId: string | null;
  /** A Razorpay receipt with its gateway payment id: matched to the gateway entry. */
  gateway: boolean;
}

/** Completed receipts recorded since the chase began, with what they are for. */
export async function loadReceipts(since: string, db: Db = prisma): Promise<ReceiptRow[]> {
  const from = new Date(Date.parse(`${since}T00:00:00+05:30`) - 86_400_000);
  const pays = await db.payment.findMany({
    where: { status: "COMPLETED", OR: [{ paidAt: { gte: from } }, { paidAt: null, createdAt: { gte: from } }] },
    select: {
      id: true, amount: true, method: true, paidAt: true, createdAt: true, transactionId: true, receiptNumber: true, notes: true,
      invoice: { select: { id: true, invoiceNumber: true, createdById: true, booking: { select: { eventName: true, venue: { select: { name: true } } } }, salesQuotationId: true } },
    },
    // No cap: every receipt since chasing began is looked at (a cap silently dropped the rest).
    orderBy: { createdAt: "asc" },
  });
  const quoteOf = await quoteIdsForInvoices([...new Map(pays.map((p) => [p.invoice.id, p.invoice])).values()], db);
  const quoteIds = [...new Set(quoteOf.values())];
  const quotes = quoteIds.length ? await db.salesQuotation.findMany({ where: { id: { in: quoteIds } }, select: { id: true, occasion: true, customVenueName: true, venue: { select: { name: true } }, lead: { select: { assignedToId: true } } } }) : [];
  const qBy = new Map(quotes.map((q) => [q.id, q]));
  return pays
    .map((p) => {
      const quoteId = quoteOf.get(p.invoice.id);
      const q = quoteId ? qBy.get(quoteId) : undefined;
      const place = p.invoice.booking?.venue?.name || q?.venue?.name || q?.customVenueName || null;
      const kind = p.invoice.booking?.eventName || q?.occasion || "Receipt";
      return {
        id: p.id,
        amount: num(p.amount),
        day: istDayKey(p.paidAt ?? p.createdAt),
        method: p.method,
        refs: [p.transactionId, p.receiptNumber, ...refsIn(p.notes)].filter((x): x is string => !!x),
        label: `${p.method === "CASH" ? "Cash" : p.method === "UPI" ? "UPI" : p.method === "RAZORPAY" ? "Online" : p.method === "CHEQUE" ? "Cheque" : "Bank transfer"}, ${place ? `${kind} at ${place}` : kind} (${p.invoice.invoiceNumber})`,
        invoiceId: p.invoice.id,
        invoiceNumber: p.invoice.invoiceNumber,
        ownerUserId: q?.lead?.assignedToId ?? p.invoice.createdById ?? null,
        gateway: gatewayMatched({ method: p.method, transactionId: p.transactionId }),
      };
    })
    .filter((r) => r.day >= since);
}

export interface BankLineRow extends BankLineFact {
  bankAccountId: string;
  importedAt: Date;
  status: string;
}

/**
 * Money in the bank (credits) not yet matched or set aside, imported from
 * `importedSince` (YYYY-MM-DD, IST) on. No row cap: the old cap of 2,000 kept
 * the OLDEST lines, so once the bank module's history passed it, new lines
 * were never seen.
 */
export async function loadOpenBankLines(db: Db = prisma, importedSince?: string): Promise<BankLineRow[]> {
  const [lines, matched] = await Promise.all([
    db.finBankTxn.findMany({
      where: { status: "UNMATCHED", credit: { gt: 0 }, ...(importedSince ? { createdAt: { gte: new Date(Date.parse(`${importedSince}T00:00:00+05:30`)) } } : {}) },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    }),
    db.finReceiptMatch.findMany({ where: { bankTxnId: { not: null } }, select: { bankTxnId: true } }),
  ]);
  const used = new Set(matched.map((m) => m.bankTxnId));
  return lines
    .filter((l) => !used.has(l.id))
    .map((l) => ({ id: l.id, day: l.date.toISOString().slice(0, 10), credit: num(l.credit), reference: l.reference, description: l.description, bankAccountId: l.bankAccountId, importedAt: l.createdAt, status: l.status }));
}

/** Cash receipts Finance recorded as deposited (Daily close: "Deposited, add slip"). */
async function depositedCash(ids: string[], db: Db): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.finReceiptExplanation.findMany({ where: { kind: "CASH_NOT_BANKED", answer: "DEPOSITED", refId: { in: ids } }, select: { refId: true } });
  return new Set(rows.map((r) => r.refId));
}

const BANK_MATCHED: ("MATCHED" | "RECONCILED")[] = ["MATCHED", "RECONCILED"];

/** The receipt's own ledger entry (receipt posted to the GL), if any. */
async function receiptEntryIds(db: Db, paymentIds: string[]): Promise<Map<string, string>> {
  if (!paymentIds.length) return new Map();
  const rows = await db.finJournalEntry.findMany({
    where: { sourceModule: "RECEIVABLE", sourceRefId: { in: paymentIds }, status: "POSTED", reversalOfId: null },
    select: { id: true, sourceRefId: true },
  });
  return new Map(rows.filter((r) => r.sourceRefId).map((r) => [r.id, r.sourceRefId!]));
}

/**
 * Receipts already matched to the bank: in the Daily close (FinReceiptMatch),
 * or on the bank page (a MATCHED or RECONCILED bank line points to the
 * receipt's ledger entry). Either way the receipt is matched and cannot take
 * a second line.
 */
export async function matchedReceiptIds(paymentIds: string[], db: Db = prisma): Promise<Set<string>> {
  if (!paymentIds.length) return new Set();
  const [ours, entries] = await Promise.all([
    db.finReceiptMatch.findMany({ where: { paymentId: { in: paymentIds } }, select: { paymentId: true } }),
    receiptEntryIds(db, paymentIds),
  ]);
  const out = new Set(ours.map((m) => m.paymentId));
  if (entries.size) {
    const lines = await db.finBankTxn.findMany({ where: { matchedEntryId: { in: [...entries.keys()] }, status: { in: BANK_MATCHED } }, select: { matchedEntryId: true } });
    for (const l of lines) out.add(entries.get(l.matchedEntryId!)!);
  }
  return out;
}

/**
 * A matched receipt was cancelled or refunded: forget the match and free its
 * bank line, inside the caller's transaction, so the corrected receipt can be
 * matched to that money. Lines a person reconciled by hand (RECONCILED) are
 * left alone. Call only while the finance_ops switch is on.
 */
export async function unmatchReceiptWithinTx(tx: Prisma.TransactionClient, paymentId: string): Promise<void> {
  const m = await tx.finReceiptMatch.findUnique({ where: { paymentId } });
  if (m) {
    await tx.finReceiptMatch.delete({ where: { id: m.id } });
    // Not when the line was matched to another receipt's entry on the bank page meanwhile.
    const own = (await tx.finJournalEntry.findMany({ where: { sourceModule: "RECEIVABLE", sourceRefId: paymentId }, select: { id: true } })).map((e) => e.id);
    if (m.bankTxnId) await tx.finBankTxn.updateMany({ where: { id: m.bankTxnId, status: "MATCHED", OR: [{ matchedEntryId: null }, { matchedEntryId: { in: own } }] }, data: { status: "UNMATCHED", matchedEntryId: null } });
  }
  // Matched on the bank page to this receipt's ledger entry: free that line too.
  const entries = await receiptEntryIds(tx, [paymentId]);
  if (entries.size) await tx.finBankTxn.updateMany({ where: { matchedEntryId: { in: [...entries.keys()] }, status: "MATCHED" }, data: { status: "UNMATCHED", matchedEntryId: null } });
}

/**
 * Receipts cancelled or refunded while the finance_ops switch was off keep
 * their match (with the switch off nothing here runs). Called when the switch
 * goes on: forget those matches and free their bank lines, so the corrected
 * receipts can take them. Lines reconciled by hand are left alone.
 */
export async function releaseEndedReceiptMatches(tx: Prisma.TransactionClient): Promise<number> {
  const [ours, lines] = await Promise.all([
    tx.finReceiptMatch.findMany({ select: { id: true, paymentId: true, bankTxnId: true } }),
    tx.finBankTxn.findMany({ where: { status: "MATCHED", matchedEntryId: { not: null } }, select: { id: true, matchedEntryId: true } }),
  ]);
  // The receipt's entry may be reversed by now, so its status is not asked for.
  const entries = lines.length
    ? await tx.finJournalEntry.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.matchedEntryId!))] }, sourceModule: "RECEIVABLE", sourceRefId: { not: null } }, select: { id: true, sourceRefId: true } })
    : [];
  const receiptOf = new Map(entries.map((e) => [e.id, e.sourceRefId!]));
  const candidates = [...new Set([...ours.map((m) => m.paymentId), ...receiptOf.values()])];
  if (!candidates.length) return 0;
  const ended = new Set((await tx.payment.findMany({ where: { id: { in: candidates }, status: { in: ["CANCELLED", "REFUNDED", "FAILED"] } }, select: { id: true } })).map((p) => p.id));
  if (!ended.size) return 0;
  const gone = ours.filter((m) => ended.has(m.paymentId));
  await tx.finReceiptMatch.deleteMany({ where: { id: { in: gone.map((m) => m.id) } } });
  // A line matched to another entry since then keeps that match.
  const elsewhere = new Set(lines.filter((l) => !ended.has(receiptOf.get(l.matchedEntryId!) ?? "")).map((l) => l.id));
  const free = [...gone.flatMap((m) => (m.bankTxnId && !elsewhere.has(m.bankTxnId) ? [m.bankTxnId] : [])), ...lines.filter((l) => ended.has(receiptOf.get(l.matchedEntryId!) ?? "")).map((l) => l.id)];
  if (free.length) await tx.finBankTxn.updateMany({ where: { id: { in: free }, status: "MATCHED" }, data: { status: "UNMATCHED", matchedEntryId: null } });
  return ended.size;
}

/** Link one receipt to one bank line. False when either was taken in the meantime. */
export async function linkReceipt(paymentId: string, bankTxnId: string | null, how: string, byId: string | null, note?: string | null): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      if (bankTxnId) {
        const entry = await tx.finJournalEntry.findFirst({ where: { sourceModule: "RECEIVABLE", sourceRefId: paymentId, status: "POSTED", reversalOfId: null }, select: { id: true } });
        // Matched on the bank page already (a line points to its entry): never a second line.
        if (entry && (await tx.finBankTxn.count({ where: { matchedEntryId: entry.id, status: { in: BANK_MATCHED }, id: { not: bankTxnId } } }))) throw new Taken();
        const flip = await tx.finBankTxn.updateMany({ where: { id: bankTxnId, status: "UNMATCHED", credit: { gt: 0 } }, data: { status: "MATCHED", matchedEntryId: entry?.id ?? null } });
        if (flip.count !== 1) throw new Taken();
      }
      await tx.finReceiptMatch.create({ data: { paymentId, bankTxnId, how, matchedById: byId, note: note ?? null } });
      return true;
    });
  } catch (e) {
    if (e instanceof Taken) return false;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false; // the receipt is already matched
    throw e;
  }
}
class Taken extends Error {}

/**
 * A bank line imported after chasing started can be for a receipt made a few
 * days before it (a statement covers earlier days). Those receipts are used to
 * match, never counted or chased.
 */
const MATCH_LOOKBACK_DAYS = 7;

/**
 * Match what is certain, now: gateway receipts to the gateway, then reference,
 * then a unique amount and date. Returns how many were matched.
 */
export async function autoMatchReceipts(now: Date): Promise<{ matched: number }> {
  const since = await chaseSince(now);
  const [receipts, lines] = await Promise.all([loadReceipts(shiftDayKey(since, -MATCH_LOOKBACK_DAYS)), loadOpenBankLines(prisma, shiftDayKey(since, -MATCH_LOOKBACK_DAYS))]);
  const matchedIds = await matchedReceiptIds(receipts.map((r) => r.id));
  const open = receipts.filter((r) => !matchedIds.has(r.id));
  let matched = 0;
  for (const r of open) {
    if (r.gateway && r.day >= since && (await linkReceipt(r.id, null, "GATEWAY", null))) matched++;
  }
  const outcome = matchReceipts(open.filter((r) => !r.gateway), lines);
  for (const m of outcome.auto) if (await linkReceipt(m.paymentId, m.bankTxnId, m.how, null)) matched++;
  return { matched };
}

// ------------------------------------------------------------
// Screen 2: the Daily close
// ------------------------------------------------------------

export type ExplainKind = "BANK_NO_RECEIPT" | "CASH_NOT_BANKED" | "RECEIPT_NO_MONEY";

export interface CloseRow {
  kind: ExplainKind;
  refId: string;
  title: string;
  detail: string;
  amount: number;
  /** A possible match to confirm with "Yes, match it". */
  suggestion: { paymentId: string; bankTxnId: string; why: string; label: string } | null;
  /** Default person to ask (the receipt's salesperson). */
  askUserId: string | null;
  answered: { answer: string; note: string | null; by: string | null } | null;
}

export interface CloseView {
  day: string;
  closed: { at: string; by: string } | null;
  receipts: number;
  matched: number;
  rows: CloseRow[];
  left: number;
  bankAccounts: { id: string; name: string }[];
  lastImport: string | null;
}

export async function closeView(now: Date): Promise<CloseView> {
  const day = istDayKey(now);
  const since = await chaseSince(now);
  const [receipts, allLines, closed, explanations, accounts, lastTxn] = await Promise.all([
    loadReceipts(shiftDayKey(since, -MATCH_LOOKBACK_DAYS)),
    loadOpenBankLines(prisma, since),
    prisma.finDailyClose.findUnique({ where: { dayKey: day } }),
    prisma.finReceiptExplanation.findMany({ where: { dayKey: day } }),
    prisma.finBankAccount.findMany({ where: { isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    prisma.finBankTxn.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const matchedIds = await matchedReceiptIds(receipts.map((r) => r.id));
  // Only what came in since chasing started needs an answer (as in the chasing):
  // older unmatched lines are the bank module's history, not today's close.
  const lines = allLines.filter((l) => istDayKey(l.importedAt) >= since);
  const inScope = receipts.filter((r) => r.day >= since && r.day <= day);
  const cash = inScope.filter((r) => r.method === "CASH");
  const deposited = await depositedCash(cash.map((c) => c.id), prisma);
  const openForMatch = receipts.filter((r) => r.day <= day && r.method !== "CASH" && !r.gateway && !matchedIds.has(r.id));
  const nonCashOpen = openForMatch.filter((r) => r.day >= since);
  const outcome = matchReceipts(openForMatch, lines);
  const sugByPay = new Map(outcome.suggestions.map((s) => [s.paymentId, s]));
  const sugByLine = new Map(outcome.suggestions.map((s) => [s.bankTxnId, s]));
  const rById = new Map(receipts.map((r) => [r.id, r]));
  const lById = new Map(lines.map((l) => [l.id, l]));
  const exp = new Map(explanations.map((e) => [`${e.kind}|${e.refId}`, e]));
  const who = await names(explanations.map((e) => e.byId).concat(closed ? [closed.closedById] : []));
  const answered = (kind: ExplainKind, id: string) => {
    const e = exp.get(`${kind}|${id}`);
    return e ? { answer: e.answer, note: e.note, by: who.get(e.byId) ?? null } : null;
  };
  const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

  const rows: CloseRow[] = [];
  for (const l of lines) {
    const s = sugByLine.get(l.id);
    const r = s ? rById.get(s.paymentId) : undefined;
    rows.push({
      kind: "BANK_NO_RECEIPT", refId: l.id, title: "In the bank, no receipt",
      detail: `${l.description}${l.reference ? ` · ref ${l.reference}` : ""} · ${dayLabel(l.day)}${r ? `. Looks like ${r.label}` : ""}`,
      amount: l.credit, suggestion: s && r ? { ...s, label: r.label } : null, askUserId: r?.ownerUserId ?? null, answered: answered("BANK_NO_RECEIPT", l.id),
    });
  }
  for (const c of cash.filter((c) => !deposited.has(c.id))) {
    rows.push({
      kind: "CASH_NOT_BANKED", refId: c.id, title: "Cash not in the bank", detail: `${c.label}, received ${c.day === day ? "today" : dayLabel(c.day)}`,
      amount: c.amount, suggestion: null, askUserId: c.ownerUserId, answered: answered("CASH_NOT_BANKED", c.id),
    });
  }
  // A receipt made today may reach the bank tomorrow: only earlier days need an answer.
  for (const r of nonCashOpen.filter((r) => r.day < day)) {
    const s = sugByPay.get(r.id);
    const l = s ? lById.get(s.bankTxnId) : undefined;
    if (s && rows.some((x) => x.suggestion?.paymentId === r.id)) continue; // shown on its bank line
    rows.push({
      kind: "RECEIPT_NO_MONEY", refId: r.id, title: "Receipt, but no money", detail: `${r.label}, made ${dayLabel(r.day)}${l ? `. The bank has ${rupee(l.credit)} on ${dayLabel(l.day)}` : ""}`,
      amount: r.amount, suggestion: s && l ? { ...s, label: `${l.description} · ${dayLabel(l.day)}` } : null, askUserId: r.ownerUserId, answered: answered("RECEIPT_NO_MONEY", r.id),
    });
  }
  const matchedCount = inScope.filter((r) => matchedIds.has(r.id) || (r.method === "CASH" && deposited.has(r.id))).length;
  return {
    day,
    closed: closed ? { at: closed.closedAt.toISOString(), by: who.get(closed.closedById) ?? "Finance" } : null,
    receipts: inScope.length,
    matched: matchedCount,
    rows,
    left: rows.filter((r) => !r.answered).length,
    bankAccounts: accounts,
    lastImport: lastTxn?.createdAt.toISOString() ?? null,
  };
}

async function names(ids: string[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name ?? "Someone"]));
}
