import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// Punches around midnight, through the real actions: a check-in is filed under
// India's today; a check-out before 05:30 closes the shift of the evening
// before. Prisma, auth and the guard's switch are mocked; the records live in
// memory and the day is unique per person, as in the database.
// ============================================================

type Row = Record<string, unknown> & { id: string; date: Date; checkInAt: Date | null; checkOutAt: Date | null };

const { rows, state, db } = vi.hoisted(() => {
  const rows: Row[] = [];
  const same = (a: Date, b: Date) => a.getTime() === b.getTime();
  const state = { guard: false, leaveDay: null as Date | null };
  const db = {
    employee: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(async () => []) },
    attendanceSite: { findMany: vi.fn(async () => [] as unknown[]) },
    activityLog: { create: vi.fn() },
    regularization: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async ({ where }: { where: { date: Date } }) =>
        state.leaveDay && same(where.date, state.leaveDay) ? { requestedStatus: "ON_LEAVE" } : null),
    },
    attendanceRecord: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async ({ where }: { where: { employeeId: unknown; date: Date | { in?: Date[]; gte?: Date; lte?: Date } } }) => {
        if (typeof where.employeeId !== "string") return []; // the same-phone check on other people
        const d = where.date as { in?: Date[]; gte?: Date; lte?: Date };
        return rows.filter((r) => (d.in ? d.in.some((x) => same(x, r.date)) : r.date >= d.gte! && r.date <= d.lte!));
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { employeeId_date: { date: Date } }; create: object; update: object }) => {
        const hit = rows.find((r) => same(r.date, where.employeeId_date.date));
        if (hit) return Object.assign(hit, update);
        const rec = { id: `r${rows.length + 1}`, checkOutAt: null, flagged: false, ...create } as unknown as Row;
        rows.push(rec);
        return rec;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: object }) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
    },
  };
  return { rows, state, db };
});

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "u1", role: "STAFF", name: "Asha" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => null }) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/hr/server/week-off-limit", () => ({ weekOffLimitError: vi.fn() }));
vi.mock("@/lib/hr/server/attendance-guard", () => ({
  punchGuardFor: async () => state.guard, attendanceGuardOn: async () => state.guard, punchSecret: () => "test-only",
  isManagementUser: vi.fn(), isAttendanceApproverUser: vi.fn(), correctionsPerMonth: vi.fn(),
}));

import { checkIn, checkOut, getMyAttendance, startPunch } from "./hr-attendance.actions";

const at = (ist: string) => vi.setSystemTime(new Date(`${ist}:00+05:30`));
const days = () => rows.map((r) => [r.date.toISOString(), !!r.checkOutAt]);

beforeEach(() => {
  rows.length = 0;
  state.guard = false;
  state.leaveDay = null;
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  db.employee.findFirst.mockResolvedValue({
    id: "e1", firstName: "Asha", lastName: "Rao", reportingManagerId: null, legalEntityId: "l1", siteIds: [], attendanceAllSites: false, siteId: null,
  });
});
afterEach(() => { vi.useRealTimers(); });

async function mine() {
  const r = await getMyAttendance();
  if (!r || !r.linked) throw new Error("not linked");
  return r;
}

describe("a shift that runs past midnight", () => {
  it("is offered Check out, refuses a check-in, and closes on the day it began", async () => {
    at("2027-01-31T18:00");
    expect((await checkIn({ visitType: "CLIENT" })).success).toBe(true);

    at("2027-02-01T00:30");
    const page = await mine();
    expect(page.today).toMatchObject({ id: "r1", checkOutAt: null });
    expect([page.year, page.month]).toEqual([2027, 1]); // February, India's month
    expect(await checkIn({ visitType: "CLIENT" })).toEqual({ success: false, error: "You're still checked in from yesterday. Check out first, then check in." });
    expect(await checkOut()).toMatchObject({ success: true, data: { workedMinutes: 390 } });
    expect(days()).toEqual([["2027-01-31T00:00:00.000Z", true]]);

    // Closed: the button is the new day's again.
    expect((await mine()).today).toBeNull();
    at("2027-02-01T10:00");
    expect((await checkIn({ visitType: "CLIENT" })).success).toBe(true);
    expect(days()).toEqual([["2027-01-31T00:00:00.000Z", true], ["2027-02-01T00:00:00.000Z", false]]);
  });

  it("from 05:30 a forgotten check-out is not the button's: the new day starts", async () => {
    at("2027-01-01T18:00");
    await checkIn({ visitType: "CLIENT" });
    at("2027-01-02T05:30");
    expect((await mine()).today).toBeNull();
    expect(await checkOut()).toEqual({ success: false, error: "You haven't checked in today." });
    expect((await checkIn({ visitType: "CLIENT" })).success).toBe(true);
    expect(days()).toEqual([["2027-01-01T00:00:00.000Z", false], ["2027-01-02T00:00:00.000Z", false]]);
  });

  it("last night's shift can be closed when today is leave; a check-in today can't", async () => {
    at("2027-01-01T18:00");
    await checkIn({ visitType: "CLIENT" });
    state.leaveDay = new Date("2027-01-02T00:00:00.000Z");
    at("2027-01-02T00:30");
    expect((await checkOut()).success).toBe(true);
    expect(await checkIn({ visitType: "CLIENT" })).toMatchObject({ success: false, error: expect.stringMatching(/Today is marked as leave/) });
  });

  it("the photo punch checks the phone against the day it closes", async () => {
    state.guard = true;
    db.attendanceSite.findMany.mockResolvedValue([{ id: "s1", name: "HQ", lat: 12.97, lng: 77.594, radiusMeters: 200, allowedIps: null, allowWfh: false, isActive: true }]);
    const punch = async (n: string) => {
      const s = await startPunch();
      if (!s.success) throw new Error(s.error);
      return { lat: 12.97, lng: 77.594, accuracyM: 15, token: s.data.token!, deviceId: "dev-12345678", selfieUrl: `data:image/jpeg;base64,${n.repeat(4000)}` };
    };
    at("2027-01-01T18:00");
    expect(await checkIn(await punch("A"))).toMatchObject({ success: true });
    at("2027-01-02T00:30");
    db.attendanceRecord.findMany.mockClear();
    expect(await checkOut(await punch("B"))).toMatchObject({ success: true });
    const phoneCheck = db.attendanceRecord.findMany.mock.calls.map((c) => c[0].where).find((w) => typeof w.employeeId !== "string");
    expect(phoneCheck?.date).toEqual(new Date("2027-01-01T00:00:00.000Z"));
    expect(days()).toEqual([["2027-01-01T00:00:00.000Z", true]]);
  });
});

describe("a check-in after midnight with nothing open", () => {
  it("at 02:00 is filed under the new day, and at 10:00 that person is already in", async () => {
    at("2027-01-02T02:00");
    expect((await checkIn({ visitType: "CLIENT" })).success).toBe(true);
    expect(days()).toEqual([["2027-01-02T00:00:00.000Z", false]]);
    at("2027-01-02T10:00");
    expect((await mine()).today).toMatchObject({ id: "r1" });
    expect(await checkIn({ visitType: "CLIENT" })).toEqual({ success: false, error: "You've already checked in today." });
    at("2027-01-02T11:00");
    expect(await checkOut()).toMatchObject({ success: true, data: { workedMinutes: 540 } });
  });
});
