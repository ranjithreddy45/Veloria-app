import { describe, expect, it } from "vitest";

import { gamePlan, nextMoveOf, pipelineOf, planListHref, whoNeedsAPush, type OpenLead, type Pipeline } from "./game-plan";
import type { TargetPlan } from "./target-plan";

const NOW = new Date("2026-12-30T06:00:00Z"); // 11:30 in India
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const money = (n: number) => `₹${n}`;

const lead = (id: string, over: Partial<OpenLead> = {}): OpenLead => ({
  id, name: `Lead ${id}`, ownerId: "u1", status: "CONTACTED", eventDate: null, followUpDate: null, lastTouchedAt: day(-1), lastContactAt: day(-1), quoteValue: null, ...over,
});
const plan = (over: Partial<TargetPlan> = {}): TargetPlan => ({ unit: "value", target: 1000, achieved: 400, toGo: 600, pct: 40, expected: 900, expectedPct: 90, behind: 500, daysLeft: 2, perDay: 300, ...over });

describe("pipelineOf", () => {
  const leads = [
    lead("a", { quoteValue: 300, lastContactAt: day(-5) }),
    lead("b", { quoteValue: 500, eventDate: day(20) }),
    lead("c", { quoteValue: 100, lastContactAt: null, lastTouchedAt: null, status: "NEW" }),
    lead("d", { status: "QUALIFIED" }),
    lead("e", { eventDate: day(10), followUpDate: day(-2) }),
    lead("f", { eventDate: day(200) }), // far off and not warm: no move
    lead("g", { quoteValue: 900, eventDate: day(-3) }), // the event has passed
    lead("h", { status: "ON_HOLD", followUpDate: day(-9), lastTouchedAt: null }), // not an open status: in neither list
  ];
  const p = pipelineOf(leads, NOW);

  it("adds up the quotations waiting for an advance, biggest first", () => {
    expect(p.quoted).toEqual({
      count: 3,
      value: 900,
      top: [
        { id: "b", name: "Lead b", ownerId: "u1", value: 500, note: "Event in 20 days" },
        { id: "a", name: "Lead a", ownerId: "u1", value: 300, note: "Quotation given, no advance yet" },
        { id: "c", name: "Lead c", ownerId: "u1", value: 100, note: "Quotation given, no advance yet" },
      ],
    });
  });
  it("calls a quotation quiet after three days without contact", () => {
    expect(p.quiet.count).toBe(2);
    expect(p.quiet.value).toBe(400);
    expect(p.quiet.top.map((l) => [l.id, l.note])).toEqual([["a", "No contact for 5 days"], ["c", "Never contacted"]]);
  });
  it("lists warm or near-event leads with no quotation, nearest event first", () => {
    expect(p.toQuote.count).toBe(2);
    expect(p.toQuote.top.map((l) => [l.id, l.note])).toEqual([["e", "Event in 10 days"], ["d", "Warm lead, no event date yet"]]);
  });
  it("counts follow-ups past due and leads never contacted the way the Leads page does", () => {
    expect(p.overdue).toBe(1);
    expect(p.untouched).toBe(1);
  });
  it("is empty for nobody", () => {
    expect(pipelineOf([], NOW)).toEqual({ won: { count: 0, value: 0, top: [] }, quoted: { count: 0, value: 0, top: [] }, quiet: { count: 0, value: 0, top: [] }, toQuote: { count: 0, top: [] }, overdue: 0, untouched: 0 });
  });
});

const pipe = (over: Partial<Pipeline> = {}): Pipeline => ({ won: { count: 0, value: 0, top: [] }, quoted: { count: 0, value: 0, top: [] }, quiet: { count: 0, value: 0, top: [] }, toQuote: { count: 0, top: [] }, overdue: 0, untouched: 0, ...over });

describe("gamePlan", () => {
  it("says how far the waiting quotations go, and what the rest needs", () => {
    const g = gamePlan({ plan: plan(), pipeline: pipe({ quoted: { count: 2, value: 300, top: [] } }), each: 100, team: false, money });
    expect(g.cover).toBe(50);
    expect(g.headline).toBe("2 quotations worth ₹300 are waiting for an advance: 50% of the ₹600 still to do, if every one closes. The rest (₹300) is about 3 more bookings at this month's average of ₹100: that needs new quotations.");
  });
  it("does not promise a target the quotations merely cover", () => {
    const g = gamePlan({ plan: plan(), pipeline: pipe({ quoted: { count: 1, value: 700, top: [] } }), each: 100, team: true, money });
    expect(g.cover).toBe(100);
    expect(g.headline).toBe("1 quotation worth ₹700 is waiting for an advance: more than the ₹600 still to do. Not every one will close, so collect these first and keep quoting.");
  });
  it("says plainly when nothing is quoted", () => {
    const g = gamePlan({ plan: plan(), pipeline: pipe(), each: null, team: false, money });
    expect(g.cover).toBe(0);
    expect(g.headline).toBe("No quotation is waiting for an advance. The ₹600 still to do needs new quotations.");
    expect(g.moves).toEqual([]);
  });
  it("keeps going after the target is done", () => {
    const done = plan({ achieved: 1100, toGo: 0, pct: 110, behind: 0 });
    expect(gamePlan({ plan: done, pipeline: pipe({ quoted: { count: 2, value: 300, top: [] } }), each: 100, team: false, money })).toMatchObject({ cover: null, headline: "Target done. 2 quotations worth ₹300 are still waiting for an advance: every one that closes now is extra." });
    expect(gamePlan({ plan: done, pipeline: pipe(), each: 100, team: false, money }).headline).toBe("Target done. Keep the follow-ups moving so next month starts with quotations already out.");
  });
  it("counts in bookings when the target is in bookings", () => {
    const g = gamePlan({ plan: plan({ unit: "bookings", target: 10, achieved: 4, toGo: 6 }), pipeline: pipe({ quoted: { count: 2, value: 300, top: [] } }), each: null, team: false, money });
    expect(g.headline).toBe("2 quotations are waiting for an advance: 33% of the 6 bookings still to do, if every one closes. The rest (4 bookings) needs new quotations.");
  });
  it("orders the moves by what brings money soonest, and links only the counts that have a list", () => {
    const g = gamePlan({
      plan: plan(),
      pipeline: pipe({ quoted: { count: 2, value: 300, top: [] }, quiet: { count: 1, value: 100, top: [] }, toQuote: { count: 4, top: [] }, overdue: 3, untouched: 1 }),
      each: 100,
      team: false,
      money,
    });
    expect(g.moves.map((m) => [m.key, m.title, m.list])).toEqual([
      ["advance", "Ask for the advance on 2 quotations", null],
      ["quiet", "Call back 1 quotation gone quiet", null],
      ["quote", "Give a quotation to 4 warm leads", null],
      ["overdue", "Clear 3 follow-ups past due", "overdue"],
      ["untouched", "Contact 1 lead never spoken to", "untouched"],
    ]);
  });
});

describe("whoNeedsAPush", () => {
  const people = [
    { id: "a", name: "Asha", plan: plan({ pct: 110, toGo: 0 }) },
    { id: "b", name: "Bela", plan: plan({ pct: 0, toGo: 2000 }) },
    { id: "c", name: "Chitra", plan: plan({ pct: 25, toGo: 750 }) },
    { id: "d", name: "Deepa", plan: plan({ pct: 53, toGo: 700 }) },
    { id: "e", name: "Esha", plan: plan({ pct: 60, toGo: 400 }) },
  ];
  const by = new Map<string, Pipeline>([
    ["b", pipe({ quoted: { count: 2, value: 500, top: [] }, quiet: { count: 1, value: 200, top: [] } })],
    ["c", pipe({ toQuote: { count: 3, top: [] } })],
    ["d", pipe()],
  ]);
  it("names the people furthest behind, each with their strongest lever, and nobody who is done", () => {
    expect(whoNeedsAPush(people, by, money)).toEqual([
      { id: "b", name: "Bela", line: "₹2000 to go. 2 quotations worth ₹500 waiting for an advance, 1 gone quiet." },
      { id: "c", name: "Chitra", line: "₹750 to go. No quotation out. 3 warm leads need one." },
      { id: "d", name: "Deepa", line: "₹700 to go. Nothing warm in hand: needs new leads, or a share of someone else's." },
    ]);
  });
});

describe("planListHref", () => {
  it("opens the list the count was made from", () => {
    expect(planListHref("overdue", "mine")).toBe("/leads?scope=mine&due=overdue");
    expect(planListHref("untouched", ["a", "b"])).toBe("/leads?scope=all&due=untouched&owner=a,b");
  });
});

describe("nextMoveOf", () => {
  it("names the waiting quotations and how far they would carry the person", () => {
    expect(nextMoveOf({ unit: "value", toGo: 1000 }, pipe({ quoted: { count: 2, value: 690, top: [] }, quiet: { count: 1, value: 200, top: [] } }), money)).toEqual({
      key: "advance",
      text: "2 quotations worth ₹690 waiting for an advance, 1 gone quiet.",
      cover: 69,
    });
  });

  it("never shows more than 100% cover", () => {
    expect(nextMoveOf({ unit: "value", toGo: 100 }, pipe({ quoted: { count: 1, value: 900, top: [] } }), money).cover).toBe(100);
  });

  it("counts quotations, not rupees, against a bookings target", () => {
    expect(nextMoveOf({ unit: "bookings", toGo: 4 }, pipe({ quoted: { count: 1, value: 900, top: [] } }), money)).toEqual({ key: "advance", text: "1 quotation waiting for an advance.", cover: 25 });
  });

  it("falls back to warm leads, then untouched leads, then nothing in hand", () => {
    expect(nextMoveOf({ unit: "value", toGo: 500 }, pipe({ toQuote: { count: 1, top: [] }, untouched: 4 }), money)).toEqual({ key: "quote", text: "No quotation out. 1 warm lead needs one.", cover: 0 });
    expect(nextMoveOf({ unit: "value", toGo: 500 }, pipe({ untouched: 4 }), money).key).toBe("untouched");
    expect(nextMoveOf({ unit: "value", toGo: 500 }, undefined, money)).toEqual({ key: "none", text: "Nothing warm in hand: needs new leads, or a share of someone else's.", cover: 0 });
  });

  it("says the target is done, and that anything still out is extra", () => {
    expect(nextMoveOf({ unit: "value", toGo: 0 }, pipe({ quoted: { count: 3, value: 900, top: [] } }), money)).toEqual({ key: "done", text: "Target done. 3 quotations still out: every advance now is extra.", cover: null });
    expect(nextMoveOf({ unit: "value", toGo: 0 }, pipe(), money).text).toBe("Target done. Everything from here is extra.");
  });
});

describe("leads marked Won with no payment", () => {
  const leads = [
    lead("w1", { status: "WON", quoteValue: 400, followUpDate: day(-9), lastTouchedAt: null }),
    lead("w2", { status: "WON", quoteValue: null, eventDate: day(-2) }),
    lead("q1", { quoteValue: 300 }),
  ];
  const p = pipelineOf(leads, NOW);

  it("keeps them in their own bucket, out of every open-lead count", () => {
    expect(p.won).toEqual({
      count: 2,
      value: 400,
      top: [
        { id: "w1", name: "Lead w1", ownerId: "u1", value: 400, note: "Marked Won, no payment recorded" },
        { id: "w2", name: "Lead w2", ownerId: "u1", value: null, note: "Marked Won, no payment recorded" },
      ],
    });
    expect(p.quoted.count).toBe(1);
    expect(p.overdue).toBe(0);
    expect(p.untouched).toBe(0);
  });

  it("makes collecting them the first move, and counts their quotations as waiting", () => {
    const g = gamePlan({ plan: plan({ toGo: 1000 }), pipeline: p, each: 100, team: false, money });
    expect(g.moves[0]).toMatchObject({ key: "won", title: "Collect the advance on 2 leads marked Won", list: "won" });
    expect(g.moves[0]!.detail).toBe("Marked Won this month, with no payment recorded: ₹400 quoted. Nothing counts until the advance is in.");
    expect(g.moves[1]!.key).toBe("advance");
    expect(g.cover).toBe(70);
    expect(g.headline).toContain("3 quotations worth ₹700 are waiting for an advance");
  });

  it("is the lever named for that person", () => {
    expect(nextMoveOf({ unit: "value", toGo: 1000 }, p, money)).toEqual({
      key: "won",
      text: "2 leads marked Won with no payment, ₹400 quoted: collect the advance. 1 more quotation worth ₹300 waiting.",
      cover: 70,
    });
    expect(nextMoveOf({ unit: "value", toGo: 1000 }, pipe({ won: { count: 1, value: 0, top: [] } }), money).text).toBe("1 lead marked Won with no payment: collect the advance.");
  });

  it("opens this month's Won list", () => {
    expect(planListHref("won", "mine", { from: "2026-12-01", to: "2026-12-30" })).toBe("/leads?scope=mine&wonFrom=2026-12-01&wonTo=2026-12-30");
    expect(planListHref("won", ["a", "b"], { from: "2026-12-01", to: "2026-12-30" })).toBe("/leads?scope=all&wonFrom=2026-12-01&wonTo=2026-12-30&owner=a,b");
  });
});
