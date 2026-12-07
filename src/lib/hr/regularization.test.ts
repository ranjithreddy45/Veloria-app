import { describe, it, expect } from "vitest";
import {
  istWallToUtc, parseClock, parseRegularizationOption, applyAttendanceRegularization, resolveOvernight,
} from "./regularization";

const at = (iso: string) => new Date(iso);

describe("istWallToUtc", () => {
  it("turns an India clock time into the real instant (the 5½-hour bug)", () => {
    // 09:30 IST is 04:00 UTC, not 09:30 UTC.
    expect(istWallToUtc("2026-12-05", "09:30")?.toISOString()).toBe("2026-12-05T04:00:00.000Z");
    // Early-morning IST falls on the previous UTC day.
    expect(istWallToUtc("2026-12-05", "02:15")?.toISOString()).toBe("2026-12-04T20:45:00.000Z");
  });
  it("shows back as the same India time", () => {
    const d = istWallToUtc("2026-12-05", "18:45")!;
    expect(d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })).toBe("18:45");
  });
  it("rejects malformed input", () => {
    expect(istWallToUtc("2026-12-05", "25:00")).toBeNull();
    expect(istWallToUtc("2026-12-05", "9")).toBeNull();
    expect(istWallToUtc("05-12-2026", "09:00")).toBeNull();
    expect(parseClock("")).toBeNull();
  });
});

describe("parseRegularizationOption", () => {
  it("maps the form options", () => {
    expect(parseRegularizationOption("PRESENT")).toEqual({ kind: "ATTENDANCE", status: "PRESENT" });
    expect(parseRegularizationOption("LEAVE:SL")).toEqual({ kind: "LEAVE", leaveCode: "SL" });
    expect(parseRegularizationOption("LEAVE:WL")).toEqual({ kind: "LEAVE", leaveCode: "WL" });
    expect(parseRegularizationOption("WEEK_OFF")).toEqual({ kind: "WEEK_OFF" });
  });
  it("refuses leave without a type, and unknown leave codes", () => {
    expect(parseRegularizationOption("ON_LEAVE")).toBeNull();
    expect(parseRegularizationOption("LEAVE:ML")).toBeNull();
    expect(parseRegularizationOption("ABSENT")).toBeNull();
  });
});

describe("applyAttendanceRegularization", () => {
  const original = {
    checkInAt: at("2026-12-05T04:12:00Z"), // 09:42 IST
    checkOutAt: null,
    status: "PRESENT" as const,
    workedMinutes: 0,
  };

  it("uses the regularized times, not the original punches", () => {
    const r = applyAttendanceRegularization({
      requestedStatus: "PRESENT",
      requestedCheckIn: at("2026-12-05T04:00:00Z"), // 09:30 IST
      requestedCheckOut: at("2026-12-05T12:30:00Z"), // 18:00 IST
      original,
    });
    expect(r.checkInAt?.toISOString()).toBe("2026-12-05T04:00:00.000Z");
    expect(r.checkOutAt?.toISOString()).toBe("2026-12-05T12:30:00.000Z");
    expect(r.workedMinutes).toBe(510);
    expect(r.status).toBe("PRESENT");
  });

  it("keeps the punch that wasn't corrected (forgot to check out)", () => {
    const r = applyAttendanceRegularization({
      requestedStatus: "PRESENT",
      requestedCheckIn: null,
      requestedCheckOut: at("2026-12-05T12:42:00Z"), // 18:12 IST
      original,
    });
    expect(r.checkInAt?.toISOString()).toBe("2026-12-05T04:12:00.000Z");
    expect(r.workedMinutes).toBe(510);
  });

  it("recalculates half-day from the regularized hours", () => {
    const r = applyAttendanceRegularization({
      requestedStatus: "PRESENT",
      requestedCheckIn: at("2026-12-05T04:00:00Z"),
      requestedCheckOut: at("2026-12-05T07:00:00Z"), // 3h
      original: null,
    });
    expect(r.status).toBe("HALF_DAY");
    expect(r.workedMinutes).toBe(180);
  });

  it("never downgrades work-from-home", () => {
    const r = applyAttendanceRegularization({
      requestedStatus: "WFH",
      requestedCheckIn: at("2026-12-05T04:00:00Z"),
      requestedCheckOut: at("2026-12-05T06:00:00Z"),
      original: null,
    });
    expect(r.status).toBe("WFH");
  });

  it("falls back to nominal hours when there is no complete pair", () => {
    const r = applyAttendanceRegularization({
      requestedStatus: "HALF_DAY",
      requestedCheckIn: at("2026-12-05T04:00:00Z"),
      requestedCheckOut: null,
      original: null,
    });
    expect(r.workedMinutes).toBe(240);
    expect(r.status).toBe("HALF_DAY");
  });

  it("reads an Out before the In as the next morning (late events)", () => {
    const r = applyAttendanceRegularization({
      requestedStatus: "PRESENT",
      requestedCheckIn: at("2026-12-05T10:30:00Z"), // 16:00 IST
      requestedCheckOut: at("2026-12-04T20:30:00Z"), // 02:00 IST on the same calendar day
      original: null,
    });
    expect(r.checkOutAt?.toISOString()).toBe("2026-12-05T20:30:00.000Z");
    expect(r.workedMinutes).toBe(600);
  });
});

describe("resolveOvernight", () => {
  it("refuses a shift longer than 20 hours", () => {
    expect(resolveOvernight(at("2026-12-05T04:00:00Z"), at("2026-12-05T03:00:00Z"))).toBeNull();
  });
});
