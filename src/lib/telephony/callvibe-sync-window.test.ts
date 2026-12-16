import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/telephony/missed-call-rescue", () => ({ handleMissedCallRescue: vi.fn() }));
vi.mock("@/lib/telephony/call-dedupe", () => ({ insertCallOnce: vi.fn() }));

import { MAX_CATCH_UP_HOURS, syncWindowStart } from "./callvibe-sync";

const now = new Date("2026-12-16T18:00:00.000Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("syncWindowStart", () => {
  it("reads from just before the cursor on a normal hourly run", () => {
    const r = syncWindowStart({ now, lastCallAt: hoursAgo(1), syncWindowHours: 24 });
    expect(r.clamped).toBe(false);
    expect(r.start.toISOString()).toBe(new Date(hoursAgo(1).getTime() - 15 * 60_000).toISOString());
  });

  it("never reaches back weeks after an outage (the push already delivered those calls)", () => {
    const r = syncWindowStart({ now, lastCallAt: hoursAgo(26 * 24), syncWindowHours: 24 });
    expect(r.clamped).toBe(true);
    expect(r.start.toISOString()).toBe(hoursAgo(MAX_CATCH_UP_HOURS).toISOString());
  });

  it("honours a longer configured window", () => {
    const r = syncWindowStart({ now, lastCallAt: hoursAgo(26 * 24), syncWindowHours: 72 });
    expect(r.start.toISOString()).toBe(hoursAgo(72).toISOString());
  });

  it("uses the configured window when there is no cursor yet", () => {
    const r = syncWindowStart({ now, lastCallAt: null, syncWindowHours: 24 });
    expect(r).toEqual({ start: hoursAgo(24), clamped: false });
  });

  it("an explicit manual window wins over the cursor and is not clamped", () => {
    expect(syncWindowStart({ now, lastCallAt: hoursAgo(1), syncWindowHours: 24, sinceHours: 72 })).toEqual({
      start: hoursAgo(72),
      clamped: false,
    });
    expect(
      syncWindowStart({ now, lastCallAt: hoursAgo(1), syncWindowHours: 24, startDate: "2026-11-20" }).start.toISOString()
    ).toBe("2026-11-20T00:00:00.000Z");
  });
});
