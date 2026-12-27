import { describe, expect, it } from "vitest";
import { istTime } from "@/lib/hr-ops/calendar";
import { FINANCE_CALENDAR } from "./chase";
import { describeEvent, type SlipRow } from "./accountability";
import { chaseWeight, countDay, countPeople, CUSTOMER, NOBODY, orderDay, taskOnDay, type DatedAct, type DayTask, type Keys, type TaskFact } from "./day-tasks";

// Mon 4 Jan 2027 to Fri 8 Jan 2027 are working days.
const MON = "2027-01-04", TUE = "2027-01-05", WED = "2027-01-06", THU = "2027-01-07";
const at = istTime;
const keys: Keys = { finance: "fin", md: "md", financeIds: new Set(["fin"]) };
const on = (f: TaskFact, day: string, now: Date) => taskOnDay(f, day, now, FINANCE_CALENDAR, keys);

const fact = (over: Partial<TaskFact> = {}): TaskFact => ({
  key: "t", title: "Task", detail: null, amount: null, link: null, importance: "NORMAL", why: "", needs: null, holdsUp: null,
  from: at(MON, "10:00"), due: at(MON, "18:30"), holder: "fin", done: null, ...over,
});
const row = (over: Partial<SlipRow> = {}): SlipRow => ({
  id: "i", rule: "LOW_PAID_15", status: "OPEN", firstSeenAt: at(MON, "10:00"), dueAt: at(MON, "19:00"), mdAt: null, resolvedAt: null, resolvedHow: null,
  promisedDate: null, mdDecision: null, mdDecidedAt: null, waitingForUserId: null, askedAt: null, taskDoneAt: null, ...over,
});
const act = (d: Date, over: Partial<DatedAct> = {}): DatedAct => ({ itemId: "i", at: d, byId: "fin", what: "Called the customer", ...over });
const chased = (r: Partial<SlipRow>, acts: DatedAct[] = [], over: Partial<TaskFact> = {}) =>
  fact({ due: at(MON, "19:00"), chase: { row: row(r), eventDay: "2027-01-20", acts, mdDecidedById: "md" }, ...over });

describe("a plain task on a day", () => {
  it("is to do, then late, then done with who and when", () => {
    expect(on(fact(), MON, at(MON, "12:00"))).toMatchObject({ state: "TODO", late: false });
    expect(on(fact(), MON, at(MON, "18:45"))).toMatchObject({ state: "TODO", late: true });
    const done = fact({ done: { at: at(TUE, "11:00"), byId: "fin", how: "Closed" } });
    expect(on(done, TUE, at(TUE, "12:00"))).toMatchObject({ state: "DONE", late: true, holder: "fin" });
  });

  it("shows a past day as it stood that night, not as it is now", () => {
    const done = fact({ done: { at: at(WED, "11:00"), byId: "fin", how: "Paid" } });
    const now = at(THU, "12:00");
    expect(on(done, MON, now)).toMatchObject({ state: "TODO", late: true });
    expect(on(done, TUE, now)).toMatchObject({ state: "TODO" });
    expect(on(done, WED, now)).toMatchObject({ state: "DONE" });
    expect(on(done, THU, now)).toBeNull(); // finished the day before
  });

  it("is not listed before it exists, nor after a daily task gives way", () => {
    expect(on(fact({ from: at(TUE, "10:00") }), MON, at(TUE, "12:00"))).toBeNull();
    const daily = fact({ until: at(MON, "23:59") });
    expect(on(daily, MON, at(TUE, "12:00"))).toMatchObject({ state: "TODO", late: true });
    expect(on(daily, TUE, at(TUE, "12:00"))).toBeNull();
  });

  it("waits on whoever else holds it, and when it is blocked", () => {
    expect(on(fact({ holder: "md" }), MON, at(MON, "12:00"))).toMatchObject({ state: "WAITING", holder: "md" });
    expect(on(fact({ stuck: true }), MON, at(MON, "12:00"))).toMatchObject({ state: "WAITING", holder: "fin" });
  });
});

describe("an item from the chasing on a day", () => {
  it("counts a call as that day's work, then waits for the customer", () => {
    const f = chased({}, [act(at(MON, "15:00"))]);
    expect(on(f, MON, at(MON, "16:00"))).toMatchObject({ state: "DONE", holder: "fin", late: false, status: expect.stringContaining("Called the customer") });
    expect(on(f, TUE, at(TUE, "12:00"))).toMatchObject({ state: "WAITING", holder: CUSTOMER, late: false });
  });

  it("a call made after the deadline is done, and marked late", () => {
    expect(on(chased({}, [act(at(TUE, "15:00"))]), TUE, at(TUE, "16:00"))).toMatchObject({ state: "DONE", late: true });
  });

  it("an ask sits with the person asked, and comes back when they answer", () => {
    const ask = act(at(MON, "15:00"), { what: "Asked a colleague", askedId: "ops", doneAt: at(TUE, "11:00") });
    const now = at(TUE, "12:00");
    const f = chased({ waitingForUserId: "ops", askedAt: at(MON, "15:00"), taskDoneAt: at(TUE, "11:00") }, [ask]);
    expect(on(f, MON, now)).toMatchObject({ state: "WAITING", holder: "ops" }); // Monday, as it stood
    expect(on(f, TUE, now)).toMatchObject({ state: "TODO", holder: "fin", late: false });
  });

  it("a date given parks it until that day, then it is Finance's again", () => {
    const f = chased({ promisedDate: new Date(`${WED}T00:00:00Z`) }, [act(at(MON, "15:00"), { what: "Gave a date", date: WED })]);
    const now = at(THU, "12:00");
    expect(on(f, MON, now)).toMatchObject({ state: "DONE" });
    expect(on(f, TUE, now)).toMatchObject({ state: "WAITING", holder: CUSTOMER });
    expect(on(f, WED, now)).toMatchObject({ state: "TODO", late: true }); // by that night nothing had happened
    expect(on(f, THU, now)).toMatchObject({ state: "TODO", late: true });
  });

  it("an unpaid event waits on the MD until they decide, and the decision is theirs", () => {
    const open = { rule: "BALANCE_3", mdAt: at(MON, "11:00") };
    const f = (r: Partial<SlipRow>) => ({ ...chased({ ...open, ...r }), chase: { row: row({ ...open, ...r }), eventDay: WED, acts: [], mdDecidedById: "md" } });
    expect(on(f({}), MON, at(MON, "12:00"))).toMatchObject({ state: "WAITING", holder: "md", title: "Event in 2 days, not fully paid" });
    const called = chased({ ...open }, [act(at(MON, "11:30"))], { detail: "Sample" });
    expect(on(called, MON, at(MON, "12:00"))).toMatchObject({ state: "WAITING", holder: "md", detail: "Sample, that day: called the customer" });
    const decided = f({ mdDecision: "ALLOWED", mdDecidedAt: at(TUE, "12:00") });
    expect(on(decided, TUE, at(TUE, "13:00"))).toMatchObject({ state: "DONE", holder: "md", title: "Event in 1 day, not fully paid" });
    expect(on(decided, MON, at(TUE, "13:00"))).toMatchObject({ state: "WAITING", holder: "md" });
    expect(on(decided, WED, at(WED, "13:00"))).toMatchObject({ state: "WAITING", holder: CUSTOMER });
  });

  it("credits nobody when it settles by itself, and never turns a missed close into a done one", () => {
    const r = { status: "RESOLVED", resolvedAt: at(TUE, "11:00") };
    const now = at(TUE, "12:00");
    expect(on(chased({ ...r, resolvedHow: "Paid" }), TUE, now)).toMatchObject({ state: "DONE", holder: CUSTOMER });
    expect(on(chased({ ...r, resolvedHow: "Cleared" }), TUE, now)).toMatchObject({ state: "DONE", holder: NOBODY });
    expect(on(chased({ ...r, resolvedHow: "Moved on" }), TUE, now)).toBeNull();
    expect(on(chased({ ...r, resolvedHow: "Cleared", rule: "CLOSE_MISSING" }), TUE, now)).toBeNull();
    expect(on(chased({ ...r, resolvedHow: "Paid" }), MON, now)).toMatchObject({ state: "TODO" });
  });
});

describe("the day's numbers", () => {
  const t = (over: Partial<DayTask>): DayTask => ({ ...(on(fact(), MON, at(MON, "12:00")) as DayTask), ...over });
  const rows = [
    t({ key: "a", state: "DONE" }), t({ key: "b", importance: "NORMAL" }), t({ key: "c", importance: "URGENT", late: true, lateMinutes: 5 }),
    t({ key: "d", state: "WAITING", holder: "md", late: true }), t({ key: "e", state: "WAITING", holder: CUSTOMER }),
  ];

  it("puts every task in exactly one of done, to do and waiting", () => {
    const c = countDay(rows);
    expect(c).toEqual({ total: 5, done: 1, todo: 2, waiting: 2, late: 2, urgent: 1 });
    expect(c.done + c.todo + c.waiting).toBe(c.total);
  });

  it("counts late against the holder, never the customer, and lists urgent first", () => {
    expect(countPeople(rows)).toEqual([{ holder: "fin", done: 1, open: 2, late: 1 }, { holder: "md", done: 0, open: 1, late: 1 }]);
    expect(orderDay(rows).map((r) => r.key)).toEqual(["c", "b", "d", "e", "a"]);
  });

  it("a vendor payment due tomorrow is urgent, one due later is important", () => {
    const x = { eventDay: null, today: MON, detail: null };
    expect(chaseWeight("BILL_DUE_SOON", { ...x, dueDay: TUE }).importance).toBe("URGENT");
    expect(chaseWeight("BILL_DUE_SOON", { ...x, dueDay: THU }).importance).toBe("IMPORTANT");
  });
});

describe("amounts changed by hand are in the history", () => {
  it("says what changed, from what to what, and why", () => {
    const changes = { reason: "Client paid", paidBefore: 90000, paidAfter: 40000, totalBefore: 90000, totalAfter: 90000 };
    const e = { entityType: "Invoice", action: "invoice_amounts_adjusted", oldValue: null, newValue: JSON.stringify(changes), reason: "Client paid" };
    expect(describeEvent(e, () => "x")).toEqual({ group: "receipts", what: "Changed an invoice by hand: paid amount from ₹90,000 to ₹40,000", note: "Client paid" });
  });
});
