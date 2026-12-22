import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// "This is correct": refused for staff until FIX_LIST_MODE is on (admins /
// management may in preview), and nobody marks their own attendance day
// correct. Writes only the FixListItem row + activity log. Prisma is mocked.
// ============================================================

const { db, session, logActivity } = vi.hoisted(() => ({
  db: {
    fixListItem: { findUnique: vi.fn(), updateMany: vi.fn() },
    attendanceRecord: { findUnique: vi.fn() },
    hrOpsRoleGrant: { count: vi.fn() },
    employee: { count: vi.fn(), findMany: vi.fn() },
  },
  session: { current: null as null | { user: { id: string; role: string } } },
  logActivity: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db, default: db }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => session.current) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity-logger", () => ({ logActivity }));

import { dismissFixItem } from "./fix-list.actions";

const OLD_MODE = process.env.FIX_LIST_MODE;
const REASON = "The customer paid in cash, receipt is with Finance.";

const item = (over: Record<string, unknown> = {}) => ({
  id: "item1",
  checkKey: "lead_paid_not_won",
  recordType: "Lead",
  recordId: "lead1",
  ownerUserId: "me",
  resolvedAt: null,
  dismissedAt: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  session.current = { user: { id: "me", role: "SALES_EXEC" } };
  db.fixListItem.findUnique.mockResolvedValue(item());
  db.fixListItem.updateMany.mockResolvedValue({ count: 1 });
  db.hrOpsRoleGrant.count.mockResolvedValue(0);
  db.employee.count.mockResolvedValue(1);
  db.employee.findMany.mockResolvedValue([]);
  process.env.FIX_LIST_MODE = "on";
});
afterEach(() => {
  if (OLD_MODE === undefined) delete process.env.FIX_LIST_MODE;
  else process.env.FIX_LIST_MODE = OLD_MODE;
});

describe("dismissFixItem and FIX_LIST_MODE", () => {
  it("staff may once the mode is on", async () => {
    expect(await dismissFixItem("item1", REASON)).toEqual({ success: true });
    expect(db.fixListItem.updateMany).toHaveBeenCalledTimes(1);
  });

  it("staff are refused while off or in preview, and nothing is written", async () => {
    for (const mode of ["off", "preview", ""]) {
      process.env.FIX_LIST_MODE = mode;
      expect(await dismissFixItem("item1", REASON)).toEqual({ success: false, error: "The fix list isn't switched on yet." });
    }
    expect(db.fixListItem.updateMany).not.toHaveBeenCalled();
  });

  it("admins and management may in preview", async () => {
    process.env.FIX_LIST_MODE = "preview";
    session.current = { user: { id: "admin", role: "ADMIN" } };
    expect(await dismissFixItem("item1", REASON)).toEqual({ success: true });

    session.current = { user: { id: "ceo", role: "STAFF" } };
    db.hrOpsRoleGrant.count.mockResolvedValue(1);
    expect(await dismissFixItem("item1", REASON)).toEqual({ success: true });
  });
});

describe("dismissFixItem and attendance about the viewer", () => {
  const attendance = () => item({ checkKey: "attendance_flag_unreviewed", recordType: "Attendance", recordId: "att1" });

  it("refuses the viewer's own attendance day", async () => {
    db.fixListItem.findUnique.mockResolvedValue(attendance());
    db.attendanceRecord.findUnique.mockResolvedValue({ markedById: null, employee: { userId: "me" } });
    const res = await dismissFixItem("item1", REASON);
    expect(res.success).toBe(false);
    expect(db.attendanceRecord.findUnique).toHaveBeenCalledWith({
      where: { id: "att1" },
      select: { markedById: true, employee: { select: { userId: true } } },
    });
    expect(db.fixListItem.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a day the viewer entered by hand", async () => {
    db.fixListItem.findUnique.mockResolvedValue(attendance());
    db.attendanceRecord.findUnique.mockResolvedValue({ markedById: "me", employee: { userId: "emp" } });
    expect((await dismissFixItem("item1", REASON)).success).toBe(false);
    expect(db.fixListItem.updateMany).not.toHaveBeenCalled();
  });

  it("refuses when the attendance day no longer exists", async () => {
    db.fixListItem.findUnique.mockResolvedValue(attendance());
    db.attendanceRecord.findUnique.mockResolvedValue(null);
    expect((await dismissFixItem("item1", REASON)).success).toBe(false);
    expect(db.fixListItem.updateMany).not.toHaveBeenCalled();
  });

  it("allows the decider on someone else's day", async () => {
    db.fixListItem.findUnique.mockResolvedValue(attendance());
    db.attendanceRecord.findUnique.mockResolvedValue({ markedById: "hr", employee: { userId: "emp" } });
    expect(await dismissFixItem("item1", REASON)).toEqual({ success: true });
  });

  it("does not look up attendance for other record types", async () => {
    await dismissFixItem("item1", REASON);
    expect(db.attendanceRecord.findUnique).not.toHaveBeenCalled();
  });
});
