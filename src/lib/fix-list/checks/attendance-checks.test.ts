import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ attendanceRecord: { findMany: vi.fn() }, activityLog: { groupBy: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const decider = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("./attendance-shared.server", () => ({
  punchDeciders: async () => decider.fn,
  punchName: (e: { firstName: string }) => e.firstName,
  attendanceDay: () => "20 Dec",
}));

import { attendanceAwayUnapproved } from "./attendance-away-unapproved.server";
import { attendanceFlagUnreviewed } from "./attendance-flag-unreviewed.server";

const at = (s: string) => new Date(s);
const employee = { firstName: "Amrutha", lastName: null, userId: "amrutha", reportingManager: null };

beforeEach(() => {
  vi.clearAllMocks();
  decider.fn.mockReturnValue("meghana");
  db.activityLog.groupBy.mockResolvedValue([]);
});

describe("attendance_away_unapproved", () => {
  it("only counts punches still on the review list (flagged, not cleared), as reviewPunch needs", async () => {
    db.attendanceRecord.findMany.mockResolvedValue([]);
    await attendanceAwayUnapproved.find(new Date());
    expect(db.attendanceRecord.findMany.mock.calls[0][0].where).toMatchObject({ awayStatus: "PENDING", flagged: true, flagClearedAt: null });
  });

  it("an away day decided at check-in that went away again at check-out waits from the check-out", async () => {
    const rec = {
      id: "r1", date: at("2026-12-20T00:00:00Z"), visitType: "FIELD", markedById: null, employee,
      checkInAt: at("2026-12-20T04:00:00Z"), awayDecidedAt: at("2026-12-20T06:00:00Z"), checkOutAt: at("2026-12-20T13:00:00Z"), createdAt: at("2026-12-20T04:00:00Z"),
    };
    db.attendanceRecord.findMany.mockResolvedValue([rec]);
    // 1 day after check-in has passed, but not 1 day after check-out.
    expect((await attendanceAwayUnapproved.find(at("2026-12-21T05:00:00Z"))).candidates).toEqual([]);
    const { candidates } = await attendanceAwayUnapproved.find(at("2026-12-21T14:00:00Z"));
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ recordId: "r1", ownerUserId: "meghana", since: at("2026-12-21T13:00:00Z") });
  });

  it("nobody can decide = skipped (kept open)", async () => {
    decider.fn.mockReturnValue(null);
    db.attendanceRecord.findMany.mockResolvedValue([
      { id: "r2", date: at("2026-12-18T00:00:00Z"), visitType: "FIELD", markedById: null, employee, checkInAt: at("2026-12-18T04:00:00Z"), checkOutAt: null, awayDecidedAt: null, createdAt: at("2026-12-18T04:00:00Z") },
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await attendanceAwayUnapproved.find(at("2026-12-22T05:00:00Z"))).toEqual({ candidates: [], skippedRecordIds: ["r2"] });
    warn.mockRestore();
  });
});

describe("attendance_flag_unreviewed", () => {
  it("a hand-entered day is flagged at its latest manual-mark log (one batched query), else its last change", async () => {
    db.attendanceRecord.findMany.mockResolvedValue([
      // punched 10 Dec, re-entered by hand 20 Dec: the clock starts 20 Dec, not at the old punch.
      { id: "m1", date: at("2026-12-10T00:00:00Z"), markedById: "hr", employee, checkInAt: at("2026-12-10T04:00:00Z"), createdAt: at("2026-12-10T04:00:00Z"), updatedAt: at("2026-12-21T09:00:00Z") },
      // hand-entered, no log found: updatedAt.
      { id: "m2", date: at("2026-12-10T00:00:00Z"), markedById: "hr", employee, checkInAt: null, createdAt: at("2026-12-01T04:00:00Z"), updatedAt: at("2026-12-19T04:00:00Z") },
      // an ordinary punch: check-in.
      { id: "p1", date: at("2026-12-17T00:00:00Z"), markedById: null, employee, checkInAt: at("2026-12-17T04:00:00Z"), createdAt: at("2026-12-17T04:00:00Z"), updatedAt: at("2026-12-21T04:00:00Z") },
    ]);
    db.activityLog.groupBy.mockResolvedValue([{ entityId: "m1", _max: { createdAt: at("2026-12-20T09:00:00Z") } }]);

    const { candidates } = await attendanceFlagUnreviewed.find(at("2026-12-22T05:00:00Z"));
    expect(db.activityLog.groupBy).toHaveBeenCalledTimes(1);
    expect(db.activityLog.groupBy.mock.calls[0][0].where).toEqual({ action: "ATTENDANCE_MANUAL_MARK", entityType: "ATTENDANCE", entityId: { in: ["m1", "m2"] } });
    // m1: 20 Dec 09:00 + 2 days = 22 Dec 09:00 > now → not yet.
    expect(candidates.map((c) => [c.recordId, c.since])).toEqual([
      ["m2", at("2026-12-21T04:00:00Z")],
      ["p1", at("2026-12-19T04:00:00Z")],
    ]);
  });

  it("no hand-entered days = no log query", async () => {
    db.attendanceRecord.findMany.mockResolvedValue([]);
    await attendanceFlagUnreviewed.find(new Date());
    expect(db.activityLog.groupBy).not.toHaveBeenCalled();
  });
});
