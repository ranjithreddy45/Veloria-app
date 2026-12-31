import { istDayKey } from "@/lib/crm/ist-month";
import type { TargetPlan } from "@/lib/crm/target-plan";

// ============================================================
// The game plan: what to do next to reach the month's target. Pure.
// ------------------------------------------------------------
// Read off the open leads a person holds: quotations waiting for an advance,
// quotations gone quiet, warm leads with no quotation, follow-ups past due and
// leads never contacted. It suggests; it promises nothing: a quotation is
// money only "if it closes", and the plan says so.
// ============================================================

/** A quotation with no call, message or note for this many days has gone quiet. */
export const QUIET_DAYS = 3;
const SOON_DAYS = 90;
const WARM = ["NEGOTIATION", "PROPOSAL_SENT", "QUALIFIED"];
/** The same open statuses the Leads page's "follow-up overdue" and "never contacted" lists use. */
const OPEN = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"];

export interface OpenLead {
  id: string;
  name: string;
  ownerId: string | null;
  /** An open status, or "WON" for a lead marked Won with no payment recorded. */
  status: string;
  eventDate: Date | null;
  followUpDate: Date | null;
  /** The lead's own "last worked" stamp; null = never touched. */
  lastTouchedAt: Date | null;
  /** Last call, message or note. */
  lastContactAt: Date | null;
  /** The quotation waiting for an answer, WITHOUT GST (targets leave GST out). Null = none given. */
  quoteValue: number | null;
}

export interface PlanLead {
  id: string;
  name: string;
  ownerId: string | null;
  value: number | null;
  /** Why this lead, in a few words. */
  note: string;
}

export interface Pipeline {
  /**
   * Marked Won this month with no payment recorded: not closed, not counted
   * (the 7 PM report's "won, unpaid"). Their quotations count as waiting too.
   */
  won: { count: number; value: number; top: PlanLead[] };
  /** Quotation given, advance not in yet. */
  quoted: { count: number; value: number; top: PlanLead[] };
  /** Of those, the ones with no contact for QUIET_DAYS or more. */
  quiet: { count: number; value: number; top: PlanLead[] };
  /** Warm, or the event is near, and no quotation yet. */
  toQuote: { count: number; top: PlanLead[] };
  /** Follow-up date has passed (the Leads page's "follow-up overdue" list). */
  overdue: number;
  /** Never contacted (the Leads page's "never contacted" list). */
  untouched: number;
}

const days = (from: Date, to: Date) => Math.round((Date.parse(istDayKey(to)) - Date.parse(istDayKey(from))) / 86_400_000);
const eventNote = (n: number) => (n === 0 ? "Event is today" : n === 1 ? "Event is tomorrow" : `Event in ${n} days`);

export function pipelineOf(leads: readonly OpenLead[], now: Date, size = 3): Pipeline {
  const won: PlanLead[] = [];
  const quoted: PlanLead[] = [];
  const quiet: PlanLead[] = [];
  const toQuote: (PlanLead & { toEvent: number | null })[] = [];
  let overdue = 0;
  let untouched = 0;

  for (const l of leads) {
    if (l.status === "WON") {
      won.push({ id: l.id, name: l.name, ownerId: l.ownerId, value: l.quoteValue, note: "Marked Won, no payment recorded" });
      continue;
    }
    if (OPEN.includes(l.status)) {
      if (l.followUpDate && l.followUpDate < now) overdue += 1;
      if (!l.lastTouchedAt) untouched += 1;
    }
    const toEvent = l.eventDate ? days(now, l.eventDate) : null;
    if (toEvent !== null && toEvent < 0) continue; // the event has passed: nothing left to close
    const base = { id: l.id, name: l.name, ownerId: l.ownerId };
    if (l.quoteValue !== null) {
      const silent = l.lastContactAt ? days(l.lastContactAt, now) : null;
      quoted.push({ ...base, value: l.quoteValue, note: toEvent !== null && toEvent <= SOON_DAYS ? eventNote(toEvent) : "Quotation given, no advance yet" });
      if (silent === null || silent >= QUIET_DAYS) quiet.push({ ...base, value: l.quoteValue, note: silent === null ? "Never contacted" : `No contact for ${silent} days` });
    } else if ((toEvent !== null && toEvent <= SOON_DAYS) || WARM.includes(l.status)) {
      toQuote.push({ ...base, value: null, note: toEvent !== null ? eventNote(toEvent) : "Warm lead, no event date yet", toEvent });
    }
  }

  const byValue = (a: PlanLead, b: PlanLead) => (b.value ?? 0) - (a.value ?? 0) || a.id.localeCompare(b.id);
  const sum = (xs: PlanLead[]) => xs.reduce((s, x) => s + (x.value ?? 0), 0);
  toQuote.sort((a, b) => (a.toEvent ?? Infinity) - (b.toEvent ?? Infinity) || a.id.localeCompare(b.id));
  return {
    won: { count: won.length, value: sum(won), top: [...won].sort(byValue).slice(0, size) },
    quoted: { count: quoted.length, value: sum(quoted), top: [...quoted].sort(byValue).slice(0, size) },
    quiet: { count: quiet.length, value: sum(quiet), top: [...quiet].sort(byValue).slice(0, size) },
    toQuote: { count: toQuote.length, top: toQuote.slice(0, size).map((x) => ({ id: x.id, name: x.name, ownerId: x.ownerId, value: x.value, note: x.note })) },
    overdue,
    untouched,
  };
}

/** won = this month's Won list, where the leads with no payment are. */
export type PlanList = "overdue" | "untouched" | "won";

export interface Move {
  key: "won" | "advance" | "quiet" | "quote" | "overdue" | "untouched";
  title: string;
  detail: string;
  leads: PlanLead[];
  /** How many leads the move covers (`leads` holds only the first few). */
  count: number;
  /** The Leads page list behind the count, where one exists. */
  list: PlanList | null;
}

export interface GamePlan {
  headline: string;
  /** How much of what is still to do the waiting quotations would cover, 0–100. Null = nothing left to do. */
  cover: number | null;
  moves: Move[];
}

const n = (count: number, one: string, many: string) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;

/**
 * The plan for one person, or for the team as a whole.
 * `each` = this month's average booking, for "about N more quotations"; null = no booking yet to average.
 */
export function gamePlan(input: { plan: TargetPlan; pipeline: Pipeline; each: number | null; team: boolean; money: (n: number) => string }): GamePlan {
  const { plan, pipeline: p, each, team, money } = input;
  const value = plan.unit === "value";
  // Quotations with no advance yet: on open leads, and on leads already marked Won.
  const out = { count: p.quoted.count + p.won.count, value: p.quoted.value + p.won.value };
  const waiting = value ? out.value : out.count;
  const amount = (x: number) => (value ? money(x) : n(Math.ceil(x), "booking", "bookings"));
  /** "4 quotations worth ₹11.2 L are" */
  const quotes = `${n(out.count, "quotation", "quotations")}${value ? ` worth ${money(out.value)}` : ""} ${out.count === 1 ? "is" : "are"}`;
  /** What a gap takes: "is about 23 more bookings at this month's average of ₹1.8 L: that needs new quotations". */
  const takes = (gap: number) => (value && each && each > 0 ? `is about ${n(Math.ceil(gap / each), "more booking", "more bookings")} at this month's average of ${money(each)}: that needs new quotations` : "needs new quotations");

  let headline: string;
  let cover: number | null;
  if (plan.toGo <= 0) {
    cover = null;
    headline = out.count > 0 ? `Target done. ${quotes} still waiting for an advance: every one that closes now is extra.` : "Target done. Keep the follow-ups moving so next month starts with quotations already out.";
  } else if (out.count === 0) {
    cover = 0;
    headline = `No quotation is waiting for an advance. The ${amount(plan.toGo)} still to do ${takes(plan.toGo)}.`;
  } else if (waiting >= plan.toGo) {
    cover = 100;
    headline = `${quotes} waiting for an advance: more than the ${amount(plan.toGo)} still to do. Not every one will close, so collect these first and keep quoting.`;
  } else {
    cover = Math.round((waiting / plan.toGo) * 100);
    headline = `${quotes} waiting for an advance: ${cover}% of the ${amount(plan.toGo)} still to do, if every one closes. The rest (${amount(plan.toGo - waiting)}) ${takes(plan.toGo - waiting)}.`;
  }

  const moves: Move[] = [];
  if (p.won.count > 0) {
    moves.push({
      key: "won",
      title: `Collect the advance on ${n(p.won.count, "lead", "leads")} marked Won`,
      detail: `Marked Won this month, with no payment recorded${value && p.won.value > 0 ? `: ${money(p.won.value)} quoted` : ""}. Nothing counts until the advance is in.`,
      leads: p.won.top,
      count: p.won.count,
      list: "won",
    });
  }
  if (p.quoted.count > 0) {
    moves.push({
      key: "advance",
      title: `Ask for the advance on ${n(p.quoted.count, "quotation", "quotations")}`,
      detail: value ? `${money(p.quoted.value)} is already quoted. An advance today counts today. Start with the biggest.` : "Each advance is a booking on the board. Start with the nearest event.",
      leads: p.quoted.top,
      count: p.quoted.count,
      list: null,
    });
  }
  if (p.quiet.count > 0) {
    moves.push({
      key: "quiet",
      title: `Call back ${n(p.quiet.count, "quotation", "quotations")} gone quiet`,
      detail: `No call, message or note for ${QUIET_DAYS} days or more${value ? `: ${money(p.quiet.value)} going cold` : ""}. One call each ${team ? "from whoever holds the lead" : "today"}.`,
      leads: p.quiet.top,
      count: p.quiet.count,
      list: null,
    });
  }
  if (p.toQuote.count > 0) {
    moves.push({
      key: "quote",
      title: `Give a quotation to ${n(p.toQuote.count, "warm lead", "warm leads")}`,
      detail: "Interested, or the event is within 90 days, and no quotation yet. No quotation means no advance.",
      leads: p.toQuote.top,
      count: p.toQuote.count,
      list: null,
    });
  }
  if (p.overdue > 0) {
    moves.push({ key: "overdue", title: `Clear ${n(p.overdue, "follow-up", "follow-ups")} past due`, detail: "A promised call that did not happen is how a warm lead goes to another hall.", leads: [], count: p.overdue, list: "overdue" });
  }
  if (p.untouched > 0) {
    moves.push({ key: "untouched", title: `Contact ${n(p.untouched, "lead", "leads")} never spoken to`, detail: "These are next month's quotations. A first call today starts them.", leads: [], count: p.untouched, list: "untouched" });
  }
  return { headline, cover, moves };
}

export interface Push {
  id: string;
  name: string;
  line: string;
}

/** A person's strongest lever, read off their open leads: the first of these that applies. */
function leverOf(unit: TargetPlan["unit"], p: Pipeline | undefined, money: (n: number) => string): { key: NextMove["key"]; text: string } {
  if (p && p.won.count > 0) {
    const also = p.quoted.count > 0 ? ` ${n(p.quoted.count, "more quotation", "more quotations")}${unit === "value" ? ` worth ${money(p.quoted.value)}` : ""} waiting.` : "";
    return { key: "won", text: `${n(p.won.count, "lead", "leads")} marked Won with no payment${unit === "value" && p.won.value > 0 ? `, ${money(p.won.value)} quoted` : ""}: collect the advance.${also}` };
  }
  if (p && p.quoted.count > 0) return { key: "advance", text: `${n(p.quoted.count, "quotation", "quotations")}${unit === "value" ? ` worth ${money(p.quoted.value)}` : ""} waiting for an advance${p.quiet.count > 0 ? `, ${p.quiet.count} gone quiet` : ""}.` };
  if (p && p.toQuote.count > 0) return { key: "quote", text: `No quotation out. ${n(p.toQuote.count, "warm lead needs", "warm leads need")} one.` };
  if (p && p.untouched > 0) return { key: "untouched", text: `No quotation out and no warm lead. ${n(p.untouched, "lead", "leads")} never contacted.` };
  return { key: "none", text: "Nothing warm in hand: needs new leads, or a share of someone else's." };
}

/** For a manager: the people furthest from their target, each with their strongest lever. */
export function whoNeedsAPush(people: readonly { id: string; name: string; plan: TargetPlan }[], byOwner: ReadonlyMap<string, Pipeline>, money: (n: number) => string, size = 3): Push[] {
  return people
    .filter((x) => x.plan.toGo > 0)
    .sort((a, b) => a.plan.pct - b.plan.pct || b.plan.toGo - a.plan.toGo || a.name.localeCompare(b.name))
    .slice(0, size)
    .map((x) => {
      const toGo = x.plan.unit === "value" ? money(x.plan.toGo) : n(Math.ceil(x.plan.toGo), "booking", "bookings");
      return { id: x.id, name: x.name, line: `${toGo} to go. ${leverOf(x.plan.unit, byOwner.get(x.id), money).text}` };
    });
}

export interface NextMove {
  /** done = the target is reached; none = nothing warm in hand. */
  key: "won" | "advance" | "quote" | "untouched" | "none" | "done";
  text: string;
  /** How much of what is still to do their waiting quotations would cover, 0–100. Null = nothing left to do. */
  cover: number | null;
}

/**
 * One person's next move, for their lane in the race: the same lever "Who
 * needs a push" names, with how far their waiting quotations would carry them.
 */
export function nextMoveOf(person: { unit: TargetPlan["unit"]; toGo: number }, p: Pipeline | undefined, money: (n: number) => string): NextMove {
  if (person.toGo <= 0) {
    const out = (p?.quoted.count ?? 0) + (p?.won.count ?? 0);
    return { key: "done", text: out > 0 ? `Target done. ${n(out, "quotation", "quotations")} still out: every advance now is extra.` : "Target done. Everything from here is extra.", cover: null };
  }
  const waiting = p ? (person.unit === "value" ? p.quoted.value + p.won.value : p.quoted.count + p.won.count) : 0;
  return { ...leverOf(person.unit, p, money), cover: Math.min(100, Math.round((waiting / person.toGo) * 100)) };
}

/**
 * The Leads page list behind a count: the same filter the count was made with.
 * `month` = the India month's first day and today, for the Won list.
 */
export function planListHref(list: PlanList, owners: "mine" | readonly string[], month?: { from: string; to: string }): string {
  const filter = list === "won" ? `wonFrom=${month?.from ?? ""}&wonTo=${month?.to ?? ""}` : `due=${list}`;
  return owners === "mine" ? `/leads?scope=mine&${filter}` : `/leads?scope=all&${filter}&owner=${owners.map(encodeURIComponent).join(",")}`;
}
