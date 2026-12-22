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
    take: 3000,
  });
  const quoteIds = [...new Set(pays.map((p) => p.invoice.salesQuotationId).filter((x): x is string => !!x))];
  const quotes = quoteIds.length ? await db.salesQuotation.findMany({ where: { id: { in: quoteIds } }, select: { id: true, occasion: true, customVenueName: true, venue: { select: { name: true } }, lead: { select: { assignedToId: true } } } }) : [];
  const qBy = new Map(quotes.map((q) => [q.id, q]));
  return pays
    .map((p) => {
      const q = p.invoice.salesQuotationId ? qBy.get(p.invoice.salesQuotationId) : undefined;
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

/** Money in the bank (credits) not yet matched or set aside. */
export async function loadOpenBankLines(db: Db = prisma): Promise<BankLineRow[]> {
  const [lines, matched] = await Promise.all([
    db.finBankTxn.findMany({ where: { status: "UNMATCHED", credit: { gt: 0 } }, orderBy: [{ date: "asc" }, { createdAt: "asc" }], take: 2000 }),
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

/** Link one receipt to one bank line. False when either was taken in the meantime. */
export async function linkReceipt(paymentId: string, bankTxnId: string | null, how: string, byId: string | null, note?: string | null): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      if (bankTxnId) {
        const entry = await tx.finJournalEntry.findFirst({ where: { sourceModule: "RECEIVABLE", sourceRefId: paymentId, status: "POSTED", reversalOfId: null }, select: { id: true } });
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
  const [receipts, lines, done] = await Promise.all([loadReceipts(shiftDayKey(since, -MATCH_LOOKBACK_DAYS)), loadOpenBankLines(), prisma.finReceiptMatch.findMany({ select: { paymentId: true } })]);
  const matchedIds = new Set(done.map((d) => d.paymentId));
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
  const [receipts, allLines, matches, closed, explanations, accounts, lastTxn] = await Promise.all([
    loadReceipts(shiftDayKey(since, -MATCH_LOOKBACK_DAYS)),
    loadOpenBankLines(),
    prisma.finReceiptMatch.findMany({ select: { paymentId: true } }),
    prisma.finDailyClose.findUnique({ where: { dayKey: day } }),
    prisma.finReceiptExplanation.findMany({ where: { dayKey: day } }),
    prisma.finBankAccount.findMany({ where: { isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    prisma.finBankTxn.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const matchedIds = new Set(matches.map((m) => m.paymentId));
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
