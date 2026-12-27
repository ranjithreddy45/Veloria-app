// ============================================================
// Finance's tasks for one day: what was done, what is left, how much each one
// matters, and what it is waiting on. Pure: facts and `now` come in.
//
// Every task has one named holder and is in exactly one state:
//   DONE     finished, or acted on that day (called, asked and answered, dated)
//   TODO     Finance has to do something
//   WAITING  someone else has to: the MD, Event Operations, a colleague, or
//            the customer after Finance has called (spec §3, fairness)
// A past day is worked out as it stood at midnight, never as it stands now.
// ============================================================

import { istDayKey, istTime, shiftDayKey, workingMinutesBetween, type WorkCalendar } from "@/lib/hr-ops/calendar";
import { holderOf, workingTime, type Act, type SlipRow } from "./accountability";
import { dayLabel, daysBetween } from "./chase";

export type Importance = "URGENT" | "IMPORTANT" | "NORMAL";
export const IMPORTANCE_WORD: Record<Importance, string> = { URGENT: "Urgent", IMPORTANT: "Important", NORMAL: "Normal" };
const RANK: Record<Importance, number> = { URGENT: 0, IMPORTANT: 1, NORMAL: 2 };

/** Nobody in the company: the customer has to pay. */
export const CUSTOMER = "customer";
/** It settled by itself: nobody's work. */
export const NOBODY = "nobody";

export interface TaskFact {
  key: string;
  title: string;
  detail: string | null;
  amount: number | null;
  link: string | null;
  importance: Importance;
  /** Why it matters, in one short sentence. */
  why: string;
  /** What has to happen first. */
  needs: string | null;
  /** What cannot move until this is done. */
  holdsUp: string | null;
  from: Date;
  due: Date | null;
  /** Not listed after this moment (a daily task gives way to the next day's). */
  until?: Date;
  /** User id, or a team key when several people could do it. */
  holder: string;
  /** Someone other than the holder is stopping it (a blocked task). */
  stuck?: boolean;
  done: { at: Date; byId: string | null; how: string } | null;
  /** An item from the chasing: its state is worked out from what was done about it. */
  chase?: { row: SlipRow; eventDay: string | null; acts: DatedAct[]; mdDecidedById: string | null };
}

export interface DatedAct extends Act {
  /** "Called the customer". */
  what: string;
  /** For a date given or moved. */
  date?: string | null;
}

export type DayState = "DONE" | "TODO" | "WAITING";

export interface DayTask extends Omit<TaskFact, "chase" | "done" | "from" | "due" | "until" | "stuck"> {
  state: DayState;
  /** "Called the customer, 3:10 PM", "Due 6:30 PM", "2 working days late". */
  status: string;
  late: boolean;
  lateMinutes: number;
  at: number;
}

export interface Keys {
  finance: string;
  md: string;
  /** Everyone who works in Finance. */
  financeIds: ReadonlySet<string>;
}

const clock = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The chase items that simply went away: not work anyone did or missed. */
const LEFT_OUT = new Set(["Moved on", "Booking cancelled"]);

const SETTLED: Record<string, string> = { Paid: "The customer paid", Cleared: "Cleared without anyone acting" };

/** The item as it stood at `asOf`, from what had been done by then. */
function rowAt(c: NonNullable<TaskFact["chase"]>, acts: DatedAct[], asOf: Date): SlipRow {
  const r = c.row;
  const ask = acts.filter((a) => a.askedId).at(-1);
  const dated = acts.filter((a) => a.date).at(-1);
  const decided = r.mdDecidedAt && r.mdDecidedAt <= asOf;
  const answered = ask?.doneAt && ask.doneAt <= asOf ? ask.doneAt : null;
  return {
    ...r,
    status: "OPEN",
    resolvedAt: null,
    waitingForUserId: ask?.askedId ?? null,
    askedAt: ask?.at ?? null,
    taskDoneAt: answered,
    promisedDate: dated?.date ? new Date(`${dated.date}T00:00:00Z`) : decided && r.mdDecision === "PAY_BY" ? r.promisedDate : null,
    mdDecision: decided ? r.mdDecision : null,
    mdDecidedAt: decided ? r.mdDecidedAt : null,
  };
}

/** This task on this day, or null when it was not on the list. */
export function taskOnDay(f: TaskFact, day: string, now: Date, cal: WorkCalendar, keys: Keys): DayTask | null {
  const start = istTime(day, "00:00");
  const end = new Date(istTime(shiftDayKey(day, 1), "00:00").getTime() - 1);
  const asOf = now < end ? now : end;
  if (f.from > asOf || (f.until && f.until < start)) return null;
  const { chase, done, from, due, until: _until, stuck, ...base } = f;
  void _until;
  const inDay = (d: Date) => d >= start && d <= asOf;

  const finished = (at: Date, byId: string | null, how: string, deadline: Date | null): DayTask => {
    const lateMinutes = deadline && at > deadline ? Math.max(1, workingMinutesBetween(cal, deadline, at)) : 0;
    return { ...base, needs: null, holdsUp: null, holder: byId ?? f.holder, state: "DONE", status: `${how}, ${clock(at)}`, late: lateMinutes > 0, lateMinutes, at: at.getTime() };
  };
  const open = (holder: string, since: Date, deadline: Date | null, over: Partial<DayTask> = {}): DayTask => {
    const lateMinutes = deadline && asOf > deadline ? Math.max(1, workingMinutesBetween(cal, deadline, asOf)) : 0;
    const waited = workingMinutesBetween(cal, since, asOf);
    const dueDay = deadline ? istDayKey(deadline) : null;
    const status = lateMinutes ? `${workingTime(lateMinutes, cal)} late` : deadline ? (dueDay === day ? `Due by ${clock(deadline)}` : `Due ${dayLabel(dueDay!)}`) : waited < 1 ? "New" : `Waiting ${workingTime(waited, cal)}`;
    return { ...base, holder, state: keys.financeIds.has(holder) || holder === keys.finance ? "TODO" : "WAITING", status, late: lateMinutes > 0, lateMinutes, at: since.getTime(), ...over };
  };

  if (!chase) {
    if (done && done.at < start) return null;
    if (done && done.at <= asOf) return finished(done.at, done.byId, done.how, due);
    return stuck ? open(f.holder, from, due, { state: "WAITING" }) : open(f.holder, from, due);
  }

  const { row } = chase;
  if (row.rule === "BALANCE_3" && chase.eventDay) {
    const n = daysBetween(day, chase.eventDay);
    if (n >= 0) base.title = n === 0 ? "Event today, not fully paid" : `Event in ${n} ${n === 1 ? "day" : "days"}, not fully paid`;
  }
  const acts = chase.acts.filter((a) => a.at <= asOf).sort((a, b) => a.at.getTime() - b.at.getTime());
  const lastAct = acts.at(-1);
  const today = lastAct && inDay(lastAct.at) ? lastAct : null;
  const resolved = row.status !== "OPEN" && row.resolvedAt && row.resolvedAt <= asOf ? row.resolvedAt : null;
  // Judged on the first thing done about it, as on the month's figures.
  const actDone = (a: DatedAct) => finished(a.at, a.byId, a.what, acts[0] === a ? due : null);
  if (resolved) {
    if (resolved < start) return null;
    if (today) return actDone(today);
    // A close that was never sent stays "not done" on its own day; it does not become done by passing.
    if (LEFT_OUT.has(row.resolvedHow ?? "") || row.rule === "CLOSE_MISSING") return null;
    return { ...finished(resolved, null, SETTLED[row.resolvedHow ?? ""] ?? "Settled", null), holder: row.resolvedHow === "Paid" ? CUSTOMER : NOBODY };
  }
  // Now: the item as it is. An earlier day: as it stood that night.
  const at = asOf === now ? row : rowAt(chase, acts, asOf);
  const decidedToday = at.mdDecision && at.mdDecidedAt && inDay(at.mdDecidedAt) && (!today || at.mdDecidedAt > today.at);
  const h = holderOf(at, acts, asOf, cal);
  if (h.side === "PERSON") return open(h.userId!, h.since, h.due, today ? { status: today.what } : {});
  if (h.side === "MD") return open(keys.md, h.since, h.due, {
    needs: "The MD to set a pay-by date or allow it",
    // Finance's work that day still shows, though the decision is the MD's.
    ...(today ? { detail: [base.detail, `that day: ${today.what.charAt(0).toLowerCase()}${today.what.slice(1)}`].filter(Boolean).join(", ") } : {}),
  });
  if (decidedToday) return finished(at.mdDecidedAt!, chase.mdDecidedById, at.mdDecision === "ALLOWED" ? "Allowed unpaid" : "Set a pay-by date", null);
  const answeredSince = at.taskDoneAt && (!lastAct || at.taskDoneAt > lastAct.at);
  if (today && !answeredSince) return actDone(today);
  if (at.mdDecision === "ALLOWED") return open(CUSTOMER, h.since, null, { status: "The MD allowed it unpaid" });
  if (!h.due) return open(CUSTOMER, lastAct?.at ?? h.since, null, { status: `${lastAct?.what ?? "Acted on"}, not settled yet`, needs: "The customer to pay" });
  const promised = at.promisedDate?.toISOString().slice(0, 10);
  if (promised && !answeredSince && promised > day) return open(CUSTOMER, h.since, null, { status: `Date given: ${dayLabel(promised)}`, needs: "The date given" });
  return open(keys.finance, h.since, h.due, answeredSince ? { needs: null } : {});
}

/** Late and urgent first; what is done, newest first. */
export function orderDay(rows: DayTask[]): DayTask[] {
  const group: Record<DayState, number> = { TODO: 0, WAITING: 1, DONE: 2 };
  return [...rows].sort((a, b) =>
    group[a.state] - group[b.state] ||
    (a.state === "DONE" ? b.at - a.at : RANK[a.importance] - RANK[b.importance] || b.lateMinutes - a.lateMinutes || (b.amount ?? 0) - (a.amount ?? 0)),
  );
}

export interface DayCount {
  total: number;
  done: number;
  todo: number;
  waiting: number;
  /** Open and past the deadline, whoever holds it. */
  late: number;
  urgent: number;
}

export function countDay(rows: readonly DayTask[]): DayCount {
  const n = (f: (r: DayTask) => boolean) => rows.filter(f).length;
  return {
    total: rows.length,
    done: n((r) => r.state === "DONE"),
    todo: n((r) => r.state === "TODO"),
    waiting: n((r) => r.state === "WAITING"),
    late: n((r) => r.state !== "DONE" && r.late),
    urgent: n((r) => r.state !== "DONE" && r.importance === "URGENT"),
  };
}

/** Per person: what they finished that day and what is with them. The customer is not a person here. */
export function countPeople(rows: readonly DayTask[]): { holder: string; done: number; open: number; late: number }[] {
  const by = new Map<string, { holder: string; done: number; open: number; late: number }>();
  for (const r of rows) {
    if (r.holder === CUSTOMER || r.holder === NOBODY) continue;
    const p = by.get(r.holder) ?? { holder: r.holder, done: 0, open: 0, late: 0 };
    if (r.state === "DONE") p.done++;
    else {
      p.open++;
      if (r.late) p.late++;
    }
    by.set(r.holder, p);
  }
  return [...by.values()].sort((a, b) => b.open - a.open || b.done - a.done);
}

// ------------------------------------------------------------
// How much a chased item matters, and what it holds up
// ------------------------------------------------------------

export function chaseWeight(rule: string, x: { eventDay: string | null; dueDay?: string | null; today: string; detail: string | null }): Pick<TaskFact, "importance" | "why" | "needs" | "holdsUp"> {
  const w = (importance: Importance, why: string, holdsUp: string | null = null, needs: string | null = null) => ({ importance, why, holdsUp, needs });
  switch (rule) {
    case "BALANCE_3":
      return w("URGENT", "Money is due before the event starts.", x.eventDay ? `The event on ${dayLabel(x.eventDay)}` : "The event");
    case "CASH_NOT_DEPOSITED":
      return w("URGENT", "Cash was taken and is not in the bank.");
    case "EVENT_OVER":
      return w("IMPORTANT", "The event is over and money is still owed.");
    case "CREDIT_OVERDUE":
      return w("IMPORTANT", "The agreed credit date has passed.");
    case "LOW_PAID_15":
      return w("IMPORTANT", "The part payment before the event is overdue.");
    case "RECEIPT_UNMATCHED":
      return w("IMPORTANT", "A receipt was given but the money is not seen in the bank.", "Daily close", "The bank statement, or an explanation");
    case "BANK_UNMATCHED":
      return w("IMPORTANT", "Money came in and nobody has a receipt for it.", "Daily close");
    case "CLOSE_MISSING":
      return w("IMPORTANT", "That day's money was never confirmed.");
    case "BILL_DUE_SOON":
      return w(x.dueDay && daysBetween(x.today, x.dueDay) <= 1 ? "URGENT" : "IMPORTANT", "The vendor's payment date is close or has passed.", "Paying the vendor");
    case "BILL_NO_PROOF":
      return w("IMPORTANT", "It can't be paid until the proof is complete.", "Paying the vendor", x.detail);
    case "DUPLICATE_BILL":
      return w("IMPORTANT", "The same bill could be paid twice.");
    default:
      return w("NORMAL", "Open item.");
  }
}
