// ============================================================
// One live quotation per lead.
//
// A rep who could not edit an approved quote used to make a second one, and
// every total then counted both (₹10k + ₹10k = ₹20k for one event). On
// 17 Dec 2026, 40 leads had two or more live quotes.
//
// The rule (owner decision, 17 Dec 2026):
//   - a lead with a live quote gets no second one: open it, edit it (Sales
//     Head / Finance) or ask for a revision (everyone else);
//   - a genuinely separate event for the same lead (engagement + wedding) is
//     allowed, but only by someone who can approve quotes, with a written
//     reason. The reason is kept as the new quote's first transition note,
//     which is also how totals know to count it as its own event;
//   - Good-Better-Best tier options are options of the SAME event, never a
//     duplicate.
// Existing quotes are never changed; totals de-duplicate on read.
// ============================================================

/** Statuses that make a quote "live" for the one-per-lead rule (everything but Rejected). */
export const BLOCKING_QUOTE_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "CONVERTED"] as const;

/** Prefix of the creation note on a quote raised for a separate event. */
export const SEPARATE_EVENT_NOTE_PREFIX = "Separate event:";

/** A separate-event reason must say something. */
export const MIN_SEPARATE_EVENT_REASON = 10;
export const MAX_SEPARATE_EVENT_REASON = 300;

export interface BlockingQuoteRow {
  status: string;
  supersededById?: string | null;
  tierLabel?: string | null;
}

/** Does this quote stop a second quote being raised on its lead? */
export function isBlockingQuote(q: BlockingQuoteRow): boolean {
  return (
    (BLOCKING_QUOTE_STATUSES as readonly string[]).includes(q.status) && !q.supersededById && !q.tierLabel
  );
}

/** The quote a lead already has, or null: a booked one first, then one issued to the customer, then the newest. */
export function findBlockingQuote<Q extends BlockingQuoteRow & { createdAt?: Date | string | null }>(
  quotes: readonly Q[]
): Q | null {
  const ts = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);
  const rank = (s: string) => (s === "CONVERTED" ? 0 : s === "APPROVED" || s === "SENT" ? 1 : 2);
  return (
    [...quotes]
      .filter(isBlockingQuote)
      .sort((a, b) => rank(a.status) - rank(b.status) || ts(b.createdAt) - ts(a.createdAt))[0] ?? null
  );
}

/** Validate a separate-event reason. Returns the trimmed reason, or an error. */
export function checkSeparateEventReason(reason: string | null | undefined): { ok: true; reason: string } | { ok: false; error: string } {
  const r = (reason ?? "").replace(/\s+/g, " ").trim();
  if (r.length < MIN_SEPARATE_EVENT_REASON)
    return { ok: false, error: `Say why this is a separate event (at least ${MIN_SEPARATE_EVENT_REASON} characters).` };
  if (r.length > MAX_SEPARATE_EVENT_REASON)
    return { ok: false, error: `Keep the reason under ${MAX_SEPARATE_EVENT_REASON} characters.` };
  return { ok: true, reason: r };
}

/** The refusal shown when a lead already has a live quote (worded for its status). */
export function duplicateQuoteMessage(quoteNumber: string, canRevise: boolean, status?: string | null): string {
  const has = `This lead already has quotation ${quoteNumber}`;
  if (status === "DRAFT") return `${has} (a draft). Open it and change it instead of creating a second one.`;
  if (status === "PENDING_APPROVAL")
    return `${has}, waiting for approval. Ask the approver to approve it or return it for changes, then change that one.`;
  return canRevise
    ? `${has}. Open it and use "Edit quote" instead of creating a second one.`
    : `${has}. Open it and use "Request revision" so a Sales Head can change it.`;
}

/** Is this transition note the separate-event marker? */
export function isSeparateEventNote(note: string | null | undefined): boolean {
  return !!note && note.startsWith(SEPARATE_EVENT_NOTE_PREFIX);
}

/**
 * Quotes that belong to a separate event. Only the first quote of a separate
 * event carries the marker note; its later versions (supersededById chain) and
 * its Good-Better-Best options (same quoteGroupId) are the same event, so they
 * inherit it here.
 */
export function expandSeparateEvents(
  rows: readonly { id: string; supersededById?: string | null; quoteGroupId?: string | null }[],
  marked: ReadonlySet<string>
): Set<string> {
  const out = new Set(marked);
  if (out.size === 0) return out;
  const groups = new Map<string, string[]>();
  for (const r of rows)
    if (r.quoteGroupId) groups.set(r.quoteGroupId, [...(groups.get(r.quoteGroupId) ?? []), r.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) {
      if (!out.has(r.id)) continue;
      const kin = [r.supersededById, ...(r.quoteGroupId ? groups.get(r.quoteGroupId) ?? [] : [])];
      for (const k of kin)
        if (k && !out.has(k)) {
          out.add(k);
          grew = true;
        }
    }
  }
  return out;
}
