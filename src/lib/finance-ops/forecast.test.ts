import { describe, expect, it } from "vitest";
import { byProperty, cashForecast, eventProfit, headline } from "./forecast";

const L = (id: string, key: string, amount: number) => ({ id, key, amount, label: id });

describe("cash forecast", () => {
  const f = cashForecast({
    todayKey: "2027-01-14",
    endKey: "2027-01-31",
    bank: 1_160_000,
    ins: [L("advance-due", "2027-01-20", 1_000_000), L("balance-due", "2027-01-30", 840_000), L("overdue", "2027-01-10", 80_000), L("next-month", "2027-02-02", 50_000)],
    outs: [L("gst", "2027-01-20", 400_000), L("rent", "2027-01-28", 1_200_000), L("late-bill", "2027-01-12", 500_000), L("feb", "2027-02-05", 99_000)],
    warningLevel: 500_000,
  });

  it("test 11 shape: bank + coming in − going out = left", () => {
    expect(f.comingIn).toBe(1_840_000);
    expect(f.goingOut).toBe(2_100_000);
    expect(f.left).toBe(900_000);
  });
  it("leaves out money already overdue and anything after the end date", () => {
    expect(f.ins.map((l) => l.id)).toEqual(["advance-due", "balance-due"]);
  });
  it("counts an overdue payment going out today", () => {
    expect(f.outs.find((l) => l.id === "late-bill")?.key).toBe("2027-01-14");
  });
  it("finds the lowest day", () => {
    // 14th: 11.6 − 5 = 6.6; 20th: +10 − 4 = 12.6; 28th: −12 = 0.6; 30th: +8.4 = 9.0
    expect(f.lowest).toEqual({ key: "2027-01-28", amount: 60_000 });
    expect(f.belowWarning).toBe(true);
    expect(f.firstBelowKey).toBe("2027-01-28");
  });
  it("says nothing about the balance when no statement was imported", () => {
    const u = cashForecast({ todayKey: "2027-01-14", endKey: "2027-01-31", bank: null, ins: [L("a", "2027-01-20", 5)], outs: [], warningLevel: 500_000 });
    expect(u.left).toBeNull();
    expect(u.lowest).toBeNull();
    expect(u.comingIn).toBe(5);
  });
});

describe("event profit", () => {
  it("is billed minus vendor, food, staff and other cost", () => {
    expect(eventProfit({ billed: 100_000, vendor: 20_000, food: 30_000, staff: 5_000, other: 5_000 })).toEqual({ cost: 60_000, profit: 40_000, margin: 40 });
  });
  it("a hall-only booking with no vendor cost is fine", () => {
    expect(eventProfit({ billed: 50_000, vendor: 0, food: 0, staff: 0, other: 0 }).profit).toBe(50_000);
  });
  it("groups events by property with a total", () => {
    const r = byProperty([
      { venueId: "a", venueName: "A", billed: 100, due: 10, vendor: 50, food: 0, staff: 0, other: 0, ownerShare: 5, closed: true },
      { venueId: "a", venueName: "A", billed: 100, due: 0, vendor: 70, food: 0, staff: 0, other: 0, ownerShare: 0, closed: false },
      { venueId: "b", venueName: "B", billed: 50, due: 0, vendor: 0, food: 0, staff: 0, other: 0, ownerShare: 0, closed: false },
    ]);
    expect(r.rows.map((x) => [x.venueName, x.events, x.profit, x.margin])).toEqual([
      ["A", 2, 80, 40],
      ["B", 1, 50, 100],
    ]);
    expect(r.total).toMatchObject({ events: 3, billed: 250, due: 10, profit: 130, ownerShare: 5 });
  });
});

describe("headline: money overdue first, then cash", () => {
  const safe = { bank: 1_000_000, belowWarning: false, firstBelowKey: null, lowest: { key: "2027-01-28", amount: 620_000 }, warningLevel: 500_000 };
  it("matches the screen when finished events still owe money and cash is fine", () => {
    expect(headline({ overdueAfterEvent: 80_000, overdue: 80_000, forecast: safe }).text).toBe("₹80,000 is still due from finished events. Cash is safe to month end.");
  });
  it("warns when cash falls below the warning level", () => {
    const h = headline({ overdueAfterEvent: 0, overdue: 0, forecast: { ...safe, belowWarning: true, firstBelowKey: "2027-01-28" } });
    expect(h.text).toBe("Nothing is overdue. Cash falls below ₹5L on 28 Jan.");
    expect(h.tone).toBe("warn");
  });
  it("says when the bank balance is unknown", () => {
    expect(headline({ overdueAfterEvent: 0, overdue: 20_000, forecast: { ...safe, bank: null } }).text).toBe("₹20,000 is overdue. The bank balance is not known yet: import a bank statement.");
  });
});
