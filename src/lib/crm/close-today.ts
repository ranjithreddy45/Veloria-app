import { istDayKey } from "@/lib/crm/ist-month";

// ============================================================
// "Close today": a salesperson's five best leads to push now. Pure.
// ------------------------------------------------------------
// Only leads that can turn into a booking: a quotation waiting for an answer,
// a warm status, or an event in the next 90 days. A lead already worked today,
// or with a follow-up planned for a later day, is off the list.
// ============================================================

export const CLOSE_LIST_SIZE = 5;
const SOON_DAYS = 90;
const WARM: Record<string, number> = { NEGOTIATION: 20, PROPOSAL_SENT: 15, QUALIFIED: 10 };

export interface CloseInput {
  id: string;
  status: string;
  eventDate: Date | null;
  followUpDate: Date | null;
  /** Last call, message or note. */
  lastContactAt: Date | null;
  /** Total of the quotation waiting for an answer. Null = none given. */
  quoteTotal: number | null;
  quotedAt: Date | null;
}

export interface CloseItem {
  id: string;
  score: number;
  /** What to do next. */
  step: string;
  /** Why this lead, most pressing first. */
  reasons: string[];
}

/** Whole India days from one day to another. */
function daysBetween(from: Date, to: Date): number {
  return Math.round((Date.parse(istDayKey(to)) - Date.parse(istDayKey(from))) / 86_400_000);
}

const ago = (n: number) => (n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`);

function place(l: CloseInput, now: Date): CloseItem | null {
  const toEvent = l.eventDate ? daysBetween(now, l.eventDate) : null;
  if (toEvent !== null && toEvent < 0) return null;
  const soon = toEvent !== null && toEvent <= SOON_DAYS;
  const quoted = l.quoteTotal !== null;
  if (!quoted && !soon && !(l.status in WARM)) return null;

  const reasons: string[] = [];
  if (soon) reasons.push(toEvent === 0 ? "Event is today" : toEvent === 1 ? "Event is tomorrow" : `Event in ${toEvent} days`);
  if (quoted) reasons.push(l.quotedAt ? `Quotation given ${ago(Math.max(0, daysBetween(l.quotedAt, now)))}, no advance yet` : "Quotation given, no advance yet");
  else reasons.push("No quotation yet");
  reasons.push(l.lastContactAt ? `Last contact ${ago(Math.max(0, daysBetween(l.lastContactAt, now)))}` : "Never contacted");

  const score = (quoted ? 40 : 0) + (soon ? 10 + 30 * (1 - toEvent! / SOON_DAYS) : 0) + (WARM[l.status] ?? 0) + Math.min(10, (l.quoteTotal ?? 0) / 50_000);
  return { id: l.id, score, step: quoted ? "Ask for the advance" : "Give a quotation", reasons };
}

export function closeToday(leads: readonly CloseInput[], now: Date, size: number = CLOSE_LIST_SIZE): { items: CloseItem[]; waiting: number; done: number } {
  const today = istDayKey(now);
  const items: CloseItem[] = [];
  let done = 0;
  for (const l of leads) {
    const item = place(l, now);
    if (!item) continue;
    if (l.lastContactAt && istDayKey(l.lastContactAt) === today) done += 1;
    else if (!l.followUpDate || istDayKey(l.followUpDate) <= today) items.push(item);
  }
  items.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { items: items.slice(0, size), waiting: items.length, done };
}
