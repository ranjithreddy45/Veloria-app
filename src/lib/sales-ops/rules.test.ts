import { describe, expect, it } from "vitest";
import { checkLeaderAction, checkReason, checkUnpaid, dayCount, DELETE_REASONS, lateAt, mayErase, shouldRaise, unpaidReasonHolds, waitingAt, type ItemTimes } from "./rules";

const H = 3_600_000;
const D = 24 * H;
const now = new Date("2026-12-28T06:30:00Z"); // 12:00 in India
const ago = (ms: number) => new Date(now.getTime() - ms);
const item = (p: Partial<ItemTimes>): ItemTimes => ({ raisedAt: ago(2 * H), clearedAt: null, clearedHow: null, acted: [], ...p });

describe("reasons", () => {
  it("needs a reason from the list, and a note with Other", () => {
    expect(checkReason(DELETE_REASONS, {}, "Pick one.")).toEqual({ ok: false, error: "Pick one." });
    expect(checkReason(DELETE_REASONS, { reason: "MADE_UP" }, "Pick one.").ok).toBe(false);
    expect(checkReason(DELETE_REASONS, { reason: "OTHER", note: " " }, "").ok).toBe(false);
    expect(checkReason(DELETE_REASONS, { reason: "DUPLICATE", note: " same person " }, "")).toEqual({ ok: true, reason: "DUPLICATE", note: "same person" });
  });
  it("the Head of Sales always writes a note", () => {
    expect(checkLeaderAction({ kind: "SPOKE", note: "" }).ok).toBe(false);
    expect(checkLeaderAction({ kind: "SPOKE", note: "Will call by 4 PM" }).ok).toBe(true);
  });
  it("a payment promise needs a date that has not passed", () => {
    expect(checkUnpaid({ reason: "PAYING_ON_DATE" }, now).ok).toBe(false);
    expect(checkUnpaid({ reason: "PAYING_ON_DATE", expectedOn: "2026-12-27" }, now).ok).toBe(false);
    expect(checkUnpaid({ reason: "PAYING_ON_DATE", expectedOn: "2026-12-28" }, now).ok).toBe(true);
    expect(checkUnpaid({ reason: "PAYING_ON_DATE", expectedOn: "2036-12-28" }, now).ok).toBe(false);
  });
  it("a reason holds until its date, or a week without one", () => {
    expect(unpaidReasonHolds(null, now)).toBe(false);
    expect(unpaidReasonHolds({ expectedAt: ago(1), updatedAt: now }, now)).toBe(false);
    expect(unpaidReasonHolds({ expectedAt: null, updatedAt: ago(6 * D) }, now)).toBe(true);
    expect(unpaidReasonHolds({ expectedAt: null, updatedAt: ago(8 * D) }, now)).toBe(false);
  });
});

describe("which missed follow-ups go to the Head of Sales", () => {
  it("3 hours late, up to a week; older only with an event soon", () => {
    expect(shouldRaise({ dueAt: ago(2 * H), eventDate: null }, now)).toBe(false);
    expect(shouldRaise({ dueAt: ago(3 * H), eventDate: null }, now)).toBe(true);
    expect(shouldRaise({ dueAt: ago(8 * D), eventDate: null }, now)).toBe(false);
    expect(shouldRaise({ dueAt: ago(8 * D), eventDate: ago(-59 * D) }, now)).toBe(true);
    expect(shouldRaise({ dueAt: ago(8 * D), eventDate: ago(-61 * D) }, now)).toBe(false);
    expect(shouldRaise({ dueAt: ago(8 * D), eventDate: ago(3 * D) }, now)).toBe(false);
  });
});

describe("waiting, late and the day's count", () => {
  it("an action takes it off the list for two days", () => {
    expect(waitingAt(item({}), now)).toBe(true);
    expect(waitingAt(item({ acted: [ago(H)] }), now)).toBe(false);
    expect(waitingAt(item({ raisedAt: ago(5 * D), acted: [ago(2 * D + H)] }), now)).toBe(true);
    expect(waitingAt(item({ clearedAt: ago(H) }), now)).toBe(false);
  });
  it("late = more than a day since raised, or since it came back", () => {
    expect(lateAt(item({ raisedAt: ago(25 * H) }), now)).toBe(true);
    expect(lateAt(item({ raisedAt: ago(5 * D), acted: [ago(2 * D + H)] }), now)).toBe(false);
    expect(lateAt(item({ raisedAt: ago(9 * D), acted: [ago(3 * D + H)] }), now)).toBe(true);
  });
  it("a moved date, a closed or deleted lead never counts as done", () => {
    const start = new Date("2026-12-27T18:30:00Z");
    const end = new Date("2026-12-28T18:30:00Z");
    const c = dayCount(
      [
        item({ clearedAt: ago(H), clearedHow: "MOVED" }),
        item({ clearedAt: ago(H), clearedHow: "CLOSED" }),
        item({ clearedAt: ago(H), clearedHow: "CONTACTED" }),
        item({ acted: [ago(H), ago(H / 2)] }),
        item({}),
        item({ raisedAt: ago(2 * D) }),
      ],
      start, end, now,
    );
    expect(c).toEqual({ acted: 1, contacted: 1, waiting: 2, late: 1 });
  });
});

describe("erasing a deleted lead", () => {
  const del = ago(90 * D);
  it("only 30 days after somebody agreed to this deletion", () => {
    expect(mayErase(del, [], now)).toBe(false);
    expect(mayErase(del, [{ decision: null, deletedAt: del, decidedAt: null }], now)).toBe(false);
    expect(mayErase(del, [{ decision: "AGREED", deletedAt: del, decidedAt: ago(29 * D) }], now)).toBe(false);
    expect(mayErase(del, [{ decision: "AGREED", deletedAt: del, decidedAt: ago(31 * D) }], now)).toBe(true);
    // Agreed to an earlier deletion; brought back and deleted again since.
    expect(mayErase(del, [{ decision: "AGREED", deletedAt: ago(200 * D), decidedAt: ago(100 * D) }], now)).toBe(false);
  });
});
