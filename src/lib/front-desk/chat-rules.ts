// ============================================================
// Who is waiting on WhatsApp? Pure rules over what AiSensy tells us about a
// chat: when the customer last wrote, when anyone last wrote, when they asked
// for a person, whether a person has taken the chat over. No message text.
//
//   asked   they asked for a person and nobody has taken the chat over. The AI
//           agent may still be talking to them; that is not an answer.
//   quiet   the last message is theirs: neither the agent nor a person replied.
// ============================================================

export type WaitKind = "asked" | "quiet";

export interface ChatFacts {
  lastCustomerAt: Date | null;
  lastMessageAt: Date | null;
  askedAt: Date | null;
  takenOver: boolean;
  closed: boolean;
}

export interface ChatWait {
  waitKind: WaitKind | null;
  waitingSince: Date | null;
}

export interface PreviousChat extends ChatWait {
  askedAt: Date | null;
  handledAt: Date | null;
}

/** AiSensy sends some times as milliseconds and some as ISO text. */
export function readTime(v: unknown): Date | null {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v));
  return Number.isFinite(n) && n > 0 ? new Date(n) : null;
}

/** AiSensy's contact record as facts. `is_requesting` is a TIME (the docs say true/false). */
export function readChat(raw: Record<string, unknown>): ChatFacts {
  const lastCustomerAt = readTime(raw.last_active);
  return {
    lastCustomerAt,
    lastMessageAt: readTime(raw.last_message),
    askedAt: readTime(raw.is_requesting) ?? (raw.is_requesting === true ? lastCustomerAt : null),
    takenOver: raw.is_intervened === true,
    closed: raw.is_closed === true,
  };
}

/** The two times are written separately, so the customer's own message can look a moment newer than itself. */
const SAME_MESSAGE_MS = 1500;

export function customerSpokeLast(c: Pick<ChatFacts, "lastCustomerAt" | "lastMessageAt">): boolean {
  if (!c.lastCustomerAt) return false;
  return !c.lastMessageAt || c.lastMessageAt.getTime() - c.lastCustomerAt.getTime() < SAME_MESSAGE_MS;
}

export function waitOf(c: ChatFacts, prev: ChatWait | null): ChatWait {
  if (c.closed) return { waitKind: null, waitingSince: null };
  if (c.askedAt && !c.takenOver) return { waitKind: "asked", waitingSince: c.askedAt };
  if (customerSpokeLast(c)) {
    // "Hello?" ten minutes later does not restart the clock.
    const since = prev?.waitKind === "quiet" && prev.waitingSince ? prev.waitingSince : c.lastCustomerAt;
    return { waitKind: "quiet", waitingSince: since };
  }
  return { waitKind: null, waitingSince: null };
}

/** When a person last dealt with the chat in AiSensy, as far as we can tell. */
export function handledAt(c: ChatFacts, prev: PreviousChat | null, now: Date): Date | null {
  if (c.takenOver && !customerSpokeLast(c) && c.lastMessageAt) return c.lastMessageAt;
  // Taken over and finished between two checks: the request is simply gone.
  if (prev?.askedAt && !c.askedAt) return now;
  return prev?.handledAt ?? null;
}
