import { describe, expect, it } from "vitest";
import type { WorkCalendar } from "@/lib/hr-ops/calendar";
import { asksOf, describeEvent, holderOf, mdWaitOf, monthRange, outcomeOf, pickMonth, workingTime, type Act, type SlipRow } from "./accountability";

const cal: WorkCalendar = { workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] };
const at = (s: string) => new Date(`${s}:00+05:30`);
// Monday 4 January 2027.
const item = (more: Partial<SlipRow> = {}): SlipRow => ({
  id: "i1", rule: "LOW_PAID_15", status: "OPEN", firstSeenAt: at("2027-01-04T10:00"), dueAt: at("2027-01-04T19:00"), mdAt: at("2027-01-07T19:00"), resolvedAt: null, resolvedHow: null,
  promisedDate: null, mdDecision: null, mdDecidedAt: null, waitingForUserId: null, askedAt: null, taskDoneAt: null, ...more,
});
const act = (when: string, askedId?: string, doneAt?: string): Act => ({ itemId: "i1", at: at(when), byId: "fin", askedId, doneAt: doneAt ? at(doneAt) : null });

describe("outcomeOf", () => {
  const now = at("2027-01-06T12:00");
  it("judges the first action, not when the customer pays", () => {
    expect(outcomeOf(item(), [act("2027-01-04T15:00"), act("2027-01-06T11:00")], now, cal)).toBe("ON_TIME");
    expect(outcomeOf(item(), [act("2027-01-05T11:00")], now, cal)).toBe("LATE");
  });
  it("an untouched item is open until its deadline, then overdue", () => {
    expect(outcomeOf(item(), [], at("2027-01-04T18:59"), cal)).toBe("OPEN");
    expect(outcomeOf(item(), [], now, cal)).toBe("OVERDUE");
  });
  it("an item first shown after its deadline gets one working day, not a late mark", () => {
    const old = item({ dueAt: at("2026-12-22T19:00"), firstSeenAt: at("2027-01-05T18:00") });
    expect(outcomeOf(old, [], now, cal)).toBe("OPEN");
    expect(holderOf(old, [], now, cal).due).toEqual(at("2027-01-06T18:00"));
    expect(outcomeOf(old, [act("2027-01-06T17:00")], now, cal)).toBe("ON_TIME");
    expect(outcomeOf(old, [], at("2027-01-06T18:01"), cal)).toBe("OVERDUE");
  });
  it("a missed Daily close is late from 18:30, with no extra day", () => {
    const close = item({ rule: "CLOSE_MISSING", dueAt: at("2027-01-04T18:30"), firstSeenAt: at("2027-01-04T18:31") });
    expect(outcomeOf(close, [act("2027-01-05T11:00")], now, cal)).toBe("LATE");
    expect(outcomeOf(close, [], now, cal)).toBe("OVERDUE");
  });
  it("cleared by itself: in time counts, late counts as late, a cancelled booking is left out", () => {
    const done = (when: string, how: string) => outcomeOf(item({ status: "RESOLVED", resolvedAt: at(when), resolvedHow: how }), [], now, cal);
    expect(done("2027-01-04T16:00", "Paid")).toBe("ON_TIME");
    expect(done("2027-01-05T16:00", "Paid")).toBe("LATE");
    expect(done("2027-01-05T16:00", "Booking cancelled")).toBe("LEFT_OUT");
    expect(done("2027-01-04T16:00", "Moved on")).toBe("LEFT_OUT");
  });
});

describe("holderOf", () => {
  const now = at("2027-01-06T12:00");
  it("is the person asked, until their task is done; then Finance again", () => {
    const asked = { waitingForUserId: "ops", askedAt: at("2027-01-05T10:00") };
    expect(holderOf(item(asked), [], now, cal)).toMatchObject({ side: "PERSON", userId: "ops", since: asked.askedAt });
    const back = holderOf(item({ ...asked, taskDoneAt: at("2027-01-05T16:00") }), [], now, cal);
    expect(back).toMatchObject({ side: "FINANCE", since: at("2027-01-05T16:00"), due: at("2027-01-06T16:00") });
    // Once Finance acts on the answer, it is the customer's turn again.
    expect(holderOf(item({ ...asked, taskDoneAt: at("2027-01-05T16:00") }), [act("2027-01-05T17:00")], now, cal).due).toBeNull();
  });
  it("is the MD once an unpaid event reaches them, until they decide", () => {
    const b = { rule: "BALANCE_3", mdAt: at("2027-01-05T10:00") };
    expect(holderOf(item(b), [], now, cal).side).toBe("MD");
    expect(holderOf(item({ ...b, mdDecision: "ALLOWED" }), [], now, cal).side).toBe("FINANCE");
    // Other items only tell the MD; Finance still holds them.
    expect(holderOf(item({ mdAt: at("2027-01-05T10:00") }), [], now, cal).side).toBe("FINANCE");
  });
  it("the MD's clock starts when the item was shown, not before", () => {
    const old = item({ rule: "BALANCE_3", mdAt: at("2027-01-05T10:00"), firstSeenAt: at("2027-01-05T19:15") });
    const evening = at("2027-01-05T19:30");
    expect(holderOf(old, [], evening, cal).side).toBe("MD");
    expect(holderOf(old, [], evening, cal).since).toEqual(old.firstSeenAt);
    expect(holderOf(old, [], evening, cal).due!.getTime()).toBeGreaterThan(at("2027-01-06T12:00").getTime());
    expect(mdWaitOf(old, evening, cal)!.minutes).toBe(0);
    expect(mdWaitOf(old, at("2027-01-06T12:00"), cal)!.minutes).toBe(120);
  });
  it("is not late for Finance after a call, and follows a promised date", () => {
    expect(holderOf(item(), [act("2027-01-04T15:00")], now, cal).due).toBeNull();
    expect(holderOf(item({ promisedDate: new Date("2027-01-08T00:00:00Z") }), [act("2027-01-04T15:00")], now, cal).due).toEqual(at("2027-01-08T19:00"));
  });
});

describe("waiting time", () => {
  it("runs in working hours, ends when the task is done, and a second ask ends the first", () => {
    const acts = [act("2027-01-04T17:00", "ops"), act("2027-01-05T12:00", "sales", "2027-01-05T15:00")];
    const w = asksOf(item(), acts, at("2027-01-08T12:00"), cal);
    expect(w.map((x) => [x.userId, x.minutes, x.over])).toEqual([["ops", 240, true], ["sales", 180, true]]);
  });
  it("keeps running while nobody answers", () => {
    expect(asksOf(item(), [act("2027-01-04T10:00", "ops")], at("2027-01-05T11:00"), cal)[0]).toMatchObject({ minutes: 600, over: false });
  });
  it("counts the MD's time only on an unpaid event", () => {
    const now = at("2027-01-06T12:00");
    expect(mdWaitOf(item({ rule: "BALANCE_3", mdAt: at("2027-01-05T10:00"), mdDecidedAt: at("2027-01-05T13:00") }), now, cal)).toMatchObject({ minutes: 180, over: true });
    expect(mdWaitOf(item({ mdAt: at("2027-01-05T10:00") }), now, cal)).toBeNull();
    expect(mdWaitOf(item({ rule: "BALANCE_3", mdAt: at("2027-01-07T10:00") }), now, cal)).toBeNull();
  });
  it("in words", () => {
    expect([20, 60, 300, 540, 1200].map((m) => workingTime(m, cal))).toEqual(["under an hour", "1 hour", "5 hours", "1 working day", "2 working days"]);
  });
});

describe("months", () => {
  it("runs from the 1st to the 1st in India time, and never shows a future month", () => {
    expect(monthRange("2026-12")).toEqual({ start: at("2026-12-01T00:00"), end: at("2027-01-01T00:00") });
    expect(pickMonth("2027-03", at("2027-01-04T10:00"))).toBe("2027-01");
    expect(pickMonth("2026-12", at("2027-01-04T10:00"))).toBe("2026-12");
    expect(pickMonth("nonsense", at("2027-01-04T10:00"))).toBe("2027-01");
  });
});

describe("describeEvent", () => {
  const nameOf = (id: string) => (id === "u1" ? "Asha" : "Someone");
  const ev = (entityType: string, action: string, more: Partial<{ oldValue: string; newValue: string; reason: string }> = {}) =>
    describeEvent({ entityType, action, oldValue: null, newValue: null, reason: null, ...more }, nameOf);
  it("says who was asked, what was explained and which date moved", () => {
    expect(ev("FinChaseItem", "ASKED", { newValue: "u1", reason: "Send the bill" })).toEqual({ group: "chasing", what: "Asked Asha", note: "Send the bill" });
    expect(ev("Payment", "EXPLAINED_DEPOSITED", { newValue: "S-12" })?.what).toBe("Explained a receipt: cash deposited, slip S-12");
    expect(ev("FinChaseItem", "DATE_MOVED", { oldValue: "2027-01-05", newValue: "2027-01-08" })?.what).toBe("Moved the date from 5 Jan to 8 Jan");
  });
  it("shows what the system stopped, and leaves out HR events", () => {
    expect(ev("Payment", "FIN_REFUSED", { newValue: "A receipt cannot be back-dated." })).toEqual({ group: "blocked", what: "Was stopped", note: "A receipt cannot be back-dated." });
    expect(ev("HrOpsRoleGrant", "ROLE_GRANTED", { newValue: JSON.stringify({ userId: "u1", role: "FINANCE" }) })?.what).toBe("Gave Asha the Finance role");
    expect(ev("HrOpsRoleGrant", "ROLE_GRANTED", { newValue: JSON.stringify({ userId: "u1", role: "RECRUITER" }) })).toBeNull();
    expect(ev("HrTask", "CREATED")).toBeNull();
  });
});
