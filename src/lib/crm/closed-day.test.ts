import { describe, expect, it } from "vitest";
import { closedDay, noonOf, readClosedOn } from "./closed-day";
import { istDayKey } from "./ist-month";

const at = (iso: string) => new Date(iso);
const none = { closedOn: null, firstPaidAt: null, wonAt: null, eventDate: null };
const day = (f: Partial<typeof none> | Record<string, Date | null>) => {
  const c = closedDay({ ...none, ...f });
  return c && `${istDayKey(c.at)} ${c.from}`;
};

describe("the day a Won lead closed", () => {
  const marked = at("2026-12-07T06:00:00Z");

  it("paid in November, marked Won in December: November", () => {
    expect(day({ wonAt: marked, firstPaidAt: at("2026-11-18T06:00:00Z"), eventDate: at("2026-12-10T18:30:00Z") })).toBe("2026-11-18 payment");
  });
  it("no payment, event already over in November: no later than the event", () => {
    expect(day({ wonAt: marked, eventDate: at("2026-11-24T18:30:00Z") })).toBe("2026-11-25 event");
  });
  it("an old bill paid months after the event stays with the event", () => {
    expect(day({ wonAt: at("2026-09-15T06:00:00Z"), firstPaidAt: at("2026-12-17T06:00:00Z"), eventDate: at("2026-06-19T18:30:00Z") })).toBe("2026-06-20 event");
  });
  it("nothing else known: the day it was marked Won", () => {
    expect(day({ wonAt: marked })).toBe("2026-12-07 marked");
    expect(day({ wonAt: marked, eventDate: at("2027-02-09T18:30:00Z") })).toBe("2026-12-07 marked");
  });
  it("paid or marked on the event day itself keeps its own time", () => {
    expect(closedDay({ ...none, wonAt: marked, eventDate: at("2026-12-06T18:30:00Z") })).toEqual({ at: marked, from: "marked" });
  });
  it("a day entered by a person comes first", () => {
    expect(day({ closedOn: noonOf("2026-11-20"), wonAt: marked, firstPaidAt: at("2026-12-02T06:00:00Z"), eventDate: at("2026-11-01T18:30:00Z") })).toBe("2026-11-20 entered");
  });
  it("nothing known at all", () => {
    expect(day({})).toBeNull();
    expect(day({ eventDate: at("2026-11-24T18:30:00Z") })).toBeNull();
  });
});

describe("a closing day typed in", () => {
  const now = at("2026-12-28T19:00:00Z"); // 29 Dec 00:30 in India
  it("is kept at noon India time, so the day never slips", () => {
    expect(readClosedOn("2026-11-30", null, now)).toEqual({ ok: true, closedOn: at("2026-11-30T06:30:00Z") });
    expect(readClosedOn("2026-12-29", null, now).ok).toBe(true);
  });
  it("empty goes back to the automatic day", () => {
    expect(readClosedOn(null, null, now)).toEqual({ ok: true, closedOn: null });
    expect(readClosedOn("", null, now)).toEqual({ ok: true, closedOn: null });
  });
  it.each([["2026-12-30"], ["2026-02-30"], ["0026-11-20"], ["20-11-2026"], ["2026-13-01"], [5]])("refuses %s", (v) => {
    expect(readClosedOn(v, null, now).ok).toBe(false);
  });
  it("refuses a day after the event, allows the event day", () => {
    const event = at("2026-11-24T18:30:00Z"); // 25 Nov in India
    expect(readClosedOn("2026-11-26", event, now).ok).toBe(false);
    expect(readClosedOn("2026-11-25", event, now).ok).toBe(true);
  });
});
