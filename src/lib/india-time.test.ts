import { describe, expect, it } from "vitest";
import { format } from "date-fns";

import { formatIndiaTime, isSameIstDay, istDateKey, istWallClock } from "./india-time";
import { formatDate, formatDateTime } from "./utils";

// 14 Nov 2026 at India midnight: how an event day picked in a form is saved.
const INDIA_MIDNIGHT = "2026-11-13T18:30:00.000Z";
// 14 Nov 2026 as a calendar-day column (@db.Date) reads back.
const UTC_MIDNIGHT = "2026-11-14T00:00:00.000Z";
// 00:40 India time on 2 Jan 2027: a moment that is still 1 Jan in UTC.
const AFTER_MIDNIGHT = "2027-01-01T19:10:00.000Z";

describe("India time for what is shown", () => {
  it("formatDate names India's day for both ways a day is saved", () => {
    expect(formatDate(INDIA_MIDNIGHT)).toBe("14 Nov 2026");
    expect(formatDate(UTC_MIDNIGHT)).toBe("14 Nov 2026");
    expect(formatDate(new Date(AFTER_MIDNIGHT))).toBe("02 Jan 2027");
    expect(formatDate(null)).toBe("--");
  });

  it("formatDateTime shows the India clock", () => {
    expect(formatDateTime(AFTER_MIDNIGHT).toLowerCase()).toBe("02 jan 2027, 12:40 am");
    expect(formatDateTime(undefined)).toBe("--");
  });

  it("formatIndiaTime shows the India clock", () => {
    expect(formatIndiaTime("2027-01-02T11:30:00.000Z").toLowerCase()).toBe("5:00 pm");
    expect(formatIndiaTime(null)).toBe("--");
  });

  it("istWallClock lets date-fns and the get*() readers see India's clock on any machine", () => {
    expect(format(istWallClock(INDIA_MIDNIGHT), "yyyy-MM-dd HH:mm")).toBe("2026-11-14 00:00");
    expect(format(istWallClock(UTC_MIDNIGHT), "dd MMM yyyy")).toBe("14 Nov 2026");
    const w = istWallClock(AFTER_MIDNIGHT);
    expect([w.getFullYear(), w.getMonth(), w.getDate(), w.getHours(), w.getMinutes()]).toEqual([2027, 0, 2, 0, 40]);
  });

  it("istDateKey and isSameIstDay go by India's day", () => {
    expect(istDateKey(INDIA_MIDNIGHT)).toBe("2026-11-14");
    expect(istDateKey(UTC_MIDNIGHT)).toBe("2026-11-14");
    expect(isSameIstDay(INDIA_MIDNIGHT, UTC_MIDNIGHT)).toBe(true);
    expect(isSameIstDay(AFTER_MIDNIGHT, "2027-01-01T10:00:00.000Z")).toBe(false);
  });
});
