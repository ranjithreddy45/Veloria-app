import { describe, expect, it } from "vitest";
import { pickPunchDay, punchDates } from "./punch-day";

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const ist = (key: string, time: string) => new Date(`${key}T${time}:00+05:30`);

const row = (key: string, inAt: Date | null, outAt: Date | null = null, status = "PRESENT") => ({
  date: day(key), checkInAt: inAt, checkOutAt: outAt, status,
});
const JAN1_OPEN = row("2027-01-01", ist("2027-01-01", "18:00"));
const JAN1_CLOSED = row("2027-01-01", ist("2027-01-01", "18:00"), ist("2027-01-02", "00:20"));

/** [day, its record, is it yesterday's shift] */
const pick = (now: Date, rows: ReturnType<typeof row>[]) => {
  const p = pickPunchDay(now, rows);
  return [p.date.toISOString().slice(0, 10), p.rec, p.fromYesterday];
};

describe("pickPunchDay", () => {
  it("23:59: today, with its open record", () => {
    expect(pick(ist("2027-01-01", "23:59"), [JAN1_OPEN])).toEqual(["2027-01-01", JAN1_OPEN, false]);
  });

  it("00:00 and 00:30 with yesterday open: yesterday's shift, to be closed", () => {
    for (const t of ["00:00", "00:30"]) {
      expect(pick(ist("2027-01-02", t), [JAN1_OPEN])).toEqual(["2027-01-01", JAN1_OPEN, true]);
    }
  });

  it("00:00 with nothing open: the new day", () => {
    expect(pick(ist("2027-01-02", "00:00"), [])).toEqual(["2027-01-02", null, false]);
  });

  it("00:30 with yesterday closed: the new day", () => {
    expect(pick(ist("2027-01-02", "00:30"), [JAN1_CLOSED])).toEqual(["2027-01-02", null, false]);
  });

  it("00:30 with nothing: the new day, which is still the day at 10:00", () => {
    expect(pick(ist("2027-01-02", "00:30"), [])).toEqual(["2027-01-02", null, false]);
    const night = row("2027-01-02", ist("2027-01-02", "02:00"));
    expect(pick(ist("2027-01-02", "03:00"), [night])).toEqual(["2027-01-02", night, false]);
    expect(pick(ist("2027-01-02", "10:00"), [night])).toEqual(["2027-01-02", night, false]);
  });

  it("05:29 still closes yesterday; from 05:30 a forgotten check-out is left alone", () => {
    expect(pick(ist("2027-01-02", "05:29"), [JAN1_OPEN])).toEqual(["2027-01-01", JAN1_OPEN, true]);
    expect(pick(ist("2027-01-02", "05:30"), [JAN1_OPEN])).toEqual(["2027-01-02", null, false]);
    expect(pick(ist("2027-01-02", "10:00"), [JAN1_OPEN])).toEqual(["2027-01-02", null, false]);
  });

  it("today's open record comes before yesterday's", () => {
    const night = row("2027-01-02", ist("2027-01-02", "01:00"));
    expect(pick(ist("2027-01-02", "02:00"), [JAN1_OPEN, night])).toEqual(["2027-01-02", night, false]);
  });

  it("month end: 1 February at 00:30 closes 31 January, else starts 1 February", () => {
    const jan31 = row("2027-01-31", ist("2027-01-31", "17:00"));
    expect(pick(ist("2027-02-01", "00:30"), [jan31])).toEqual(["2027-01-31", jan31, true]);
    expect(pick(ist("2027-02-01", "00:30"), [])).toEqual(["2027-02-01", null, false]);
  });

  it("a day given away as leave has no punches, so it is never an open shift", () => {
    const leave = (key: string) => row(key, null, null, "ON_LEAVE");
    // Yesterday was leave: nothing to close.
    expect(pick(ist("2027-01-02", "00:30"), [leave("2027-01-01")])).toEqual(["2027-01-02", null, false]);
    // Today is leave: last night's shift can still be closed.
    const today = leave("2027-01-02");
    expect(pick(ist("2027-01-02", "00:30"), [JAN1_OPEN, today])).toEqual(["2027-01-01", JAN1_OPEN, true]);
    expect(pick(ist("2027-01-02", "00:30"), [JAN1_CLOSED, today])).toEqual(["2027-01-02", today, false]);
  });
});

describe("punchDates", () => {
  it("asks for yesterday only before 05:30", () => {
    expect(punchDates(ist("2027-01-01", "05:29"))).toEqual([day("2027-01-01"), day("2026-12-31")]);
    expect(punchDates(ist("2027-01-01", "05:30"))).toEqual([day("2027-01-01")]);
    expect(punchDates(ist("2027-01-01", "23:59"))).toEqual([day("2027-01-01")]);
  });
});
