import { expect, it } from "vitest";
import { advanceReachedAt, firstPaidAt, isSaleOfItsMonth } from "./advances";

const pay = (amount: number, day: string) => ({ amount, paidAt: new Date(`${day}T06:00:00Z`), createdAt: new Date("2026-12-31T00:00:00Z") });

it("the advance is in on the day the payments first reach 30%", () => {
  expect(advanceReachedAt(100_000, [pay(10_000, "2026-12-02"), pay(20_000, "2026-12-05"), pay(70_000, "2026-12-20")])?.toISOString().slice(0, 10)).toBe("2026-12-05");
});

it("a token below the advance, no money, or an invoice of nought is not an advance", () => {
  expect(advanceReachedAt(100_000, [pay(29_000, "2026-12-02")])).toBeNull();
  expect(advanceReachedAt(100_000, [])).toBeNull();
  expect(advanceReachedAt(0, [pay(1, "2026-12-02")])).toBeNull();
});

it("payments are taken in date order, however they arrive", () => {
  expect(advanceReachedAt(100, [pay(70, "2026-12-20"), pay(30, "2026-11-02")])?.toISOString().slice(0, 7)).toBe("2026-11");
});

it("money for an event already over before the month is not a sale of the month", () => {
  const dec18 = new Date("2026-12-18T06:00:00Z");
  expect(isSaleOfItsMonth(dec18, new Date("2026-10-25T00:00:00Z"))).toBe(false);
  expect(isSaleOfItsMonth(dec18, new Date("2026-12-05T00:00:00Z"))).toBe(true);
  expect(isSaleOfItsMonth(dec18, new Date("2027-02-14T00:00:00Z"))).toBe(true);
  expect(isSaleOfItsMonth(dec18, null)).toBe(false);
  // 1 December in India, saved at India midnight.
  expect(isSaleOfItsMonth(dec18, new Date("2026-11-30T18:30:00Z"))).toBe(true);
});

it("the first payment is the earliest one with money in it, in any order", () => {
  expect(firstPaidAt([pay(70, "2026-12-20"), pay(30, "2026-11-02"), pay(0, "2026-10-01")])?.toISOString().slice(0, 10)).toBe("2026-11-02");
  expect(firstPaidAt([])).toBeNull();
});
