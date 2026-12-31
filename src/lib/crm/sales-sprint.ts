// ============================================================
// Sales sprint (owner's design, 30 Dec 2026): today's short version of the
// month. The level being chased, a "what if we close…" sum over the biggest
// open quotations, and up to three deals worth today's attention.
//
// Nothing is counted afresh: the target is the target board's (target-plan),
// the levels are the mission's (dashboard-game), the deals are the game
// plan's own lists (game-plan). Pure, so the rules can be tested; it only
// shows and suggests.
// ============================================================

import { levelOf } from "./dashboard-game";
import type { Pipeline, PlanLead } from "./game-plan";
import type { TargetPlan } from "./target-plan";

export interface Challenge {
  /** The level being chased, 1 to 4. With `done`, the last one. */
  level: number;
  /** What reaching it takes, in the plan's unit. */
  amount: number;
  toGo: number;
  /** How far along the way to that level, 0 to 100. */
  pct: number;
  /** The month's target is reached: nothing left to chase. */
  done: boolean;
}

/** The next level of the month, as a challenge. */
export function challengeOf(plan: Pick<TargetPlan, "achieved" | "target">): Challenge {
  const { reached, next } = levelOf(plan.achieved, plan.target);
  if (!next) return { level: Math.max(1, reached), amount: plan.target, toGo: 0, pct: 100, done: true };
  return { level: reached + 1, amount: next.amount, toGo: next.toGo, pct: Math.max(0, Math.min(100, Math.floor((plan.achieved / next.amount) * 100))), done: false };
}

/** A deal the calculator can tick: a quotation with a figure on it. */
export interface WhatIfDeal {
  id: string;
  name: string;
  ownerId: string | null;
  /** The quotation without GST, as the target counts it. */
  value: number;
  /** Marked Won already, with no payment recorded. */
  won: boolean;
}

/**
 * The deals the calculator offers: leads marked Won with no payment, then
 * quotations waiting for an advance, biggest first. A lead appears once.
 */
export function whatIfDeals(p: Pick<Pipeline, "won" | "quoted">, size = 6): WhatIfDeal[] {
  const seen = new Set<string>();
  const out: WhatIfDeal[] = [];
  const add = (xs: readonly PlanLead[], won: boolean) => {
    for (const x of xs) {
      if (seen.has(x.id) || !(x.value !== null && x.value > 0)) continue;
      seen.add(x.id);
      out.push({ id: x.id, name: x.name, ownerId: x.ownerId, value: x.value, won });
    }
  };
  add(p.won.top, true);
  add(p.quoted.top, false);
  return out.sort((a, b) => b.value - a.value || a.id.localeCompare(b.id)).slice(0, size);
}

export interface Projection {
  /** What the month would stand at, in the plan's unit. */
  projected: number;
  /** Against the level being chased: above 0 = past it. */
  overLevel: number;
  /** Against the month's target. */
  overTarget: number;
}

/**
 * Where the month would stand if every ticked deal closed. A rupee target adds
 * the quotations; a bookings target adds one for each.
 */
export function projectionOf(plan: Pick<TargetPlan, "achieved" | "target" | "unit">, level: Pick<Challenge, "amount">, deals: readonly WhatIfDeal[], picked: ReadonlySet<string>): Projection {
  const add = deals.filter((d) => picked.has(d.id)).reduce((n, d) => n + (plan.unit === "value" ? d.value : 1), 0);
  const projected = plan.achieved + add;
  return { projected, overLevel: projected - level.amount, overTarget: projected - plan.target };
}

/**
 * The fewest deals that would reach `need` (in the plan's unit), biggest
 * first. When even all of them fall short, all of them.
 */
export function fewestToReach(deals: readonly WhatIfDeal[], need: number, unit: TargetPlan["unit"]): string[] {
  const out: string[] = [];
  let sum = 0;
  for (const d of [...deals].sort((a, b) => b.value - a.value || a.id.localeCompare(b.id))) {
    if (sum >= need) break;
    out.push(d.id);
    sum += unit === "value" ? d.value : 1;
  }
  return out;
}

export type FocusKind = "advance" | "quiet" | "assist" | "quote";

export interface FocusDeal {
  kind: FocusKind;
  lead: PlanLead;
  /** The short label on the card's picture. */
  tag: string;
  title: string;
  why: string;
}

/**
 * Up to three deals worth today's attention, each a different lead:
 * 1. the advance closest to hand (marked Won with no payment, else the
 *    biggest quotation waiting);
 * 2. the biggest quotation gone quiet;
 * 3. the biggest quotation of someone with no booking yet this month (a
 *    manager's view only: `noBookingYet` is empty for a salesperson);
 * and, when one of those has nothing to show, the warm lead with the nearest
 * event that still has no quotation.
 */
export function focusDeals(p: Pipeline, noBookingYet: ReadonlySet<string>, nameOf: (ownerId: string | null) => string | null): FocusDeal[] {
  const out: FocusDeal[] = [];
  const used = new Set<string>();
  const take = (d: FocusDeal | null) => {
    if (!d || used.has(d.lead.id) || out.length >= 3) return;
    used.add(d.lead.id);
    out.push(d);
  };
  const first = (xs: readonly PlanLead[], ok: (x: PlanLead) => boolean = () => true) => xs.find((x) => !used.has(x.id) && ok(x)) ?? null;

  const won = first(p.won.top);
  const waiting = won ? null : first(p.quoted.top);
  take(
    won
      ? { kind: "advance", lead: won, tag: "Won, not paid", title: "Secure the advance", why: "Marked Won, with no payment recorded. Nothing counts until the advance is in." }
      : waiting
        ? { kind: "advance", lead: waiting, tag: "Ready to book", title: "Secure the advance", why: `${waiting.note}. The biggest quotation waiting for an advance.` }
        : null,
  );

  const quiet = first(p.quiet.top);
  // game-plan's note is "No contact for N days", or "Never contacted" when nobody has called at all.
  const never = quiet?.note === "Never contacted";
  take(
    quiet
      ? {
          kind: "quiet",
          lead: quiet,
          tag: never ? "Never contacted" : quiet.note.replace(/^No contact for /, "").replace(/ days$/, " days quiet"),
          title: never ? "Make the first call" : "Revive a quiet quotation",
          why: never ? "A quotation is out and nobody has spoken to the customer yet. Call today." : `${quiet.note}. Find out what is holding the decision.`,
        }
      : null,
  );

  const assist = first(p.quoted.top, (x) => x.ownerId !== null && noBookingYet.has(x.ownerId));
  if (assist) {
    const who = nameOf(assist.ownerId);
    take({ kind: "assist", lead: assist, tag: "Team assist", title: "Help a teammate close", why: `${who ?? "The owner"} has no booking yet this month. This is their biggest open quotation.` });
  }

  const toQuote = first(p.toQuote.top);
  take(toQuote ? { kind: "quote", lead: toQuote, tag: "No quotation yet", title: "Send the quotation", why: `${toQuote.note}. A quotation today gives it time to close.` } : null);

  // Anything still empty: the next biggest quotation waiting.
  while (out.length < 3) {
    const next = first(p.quoted.top);
    if (!next) break;
    take({ kind: "advance", lead: next, tag: "Ready to book", title: "Ask for the advance", why: `${next.note}.` });
  }
  return out;
}
