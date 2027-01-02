// ============================================================
// Attendance guard (photo + location punch, nobody decides their own) —
// integration test. Drives the REAL server actions against the test DB with
// synthetic people only. Needs a database whose name ends in _test.
// ============================================================

import { randomBytes } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

const authMock = vi.fn();
vi.mock("@/../auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => null }) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));

process.env.AUTH_SECRET ||= "test-only-secret";

import { prisma } from "@/lib/prisma";
import { istTodayKey } from "@/lib/india-time";
import {
  checkIn, checkOut, startPunch, reviewPunch, getFlaggedPunches, getPunchDetails, getMyAttendance,
  requestRegularization, decideRegularization, getRegularizationQueue, markAttendanceManually,
} from "./hr-attendance.actions";

const dbName = (process.env.DATABASE_URL ?? "").split("?")[0].split("/").pop() ?? "";
const run = dbName.endsWith("_test") ? describe : describe.skip;

const U = Date.now();
const ids: { users: string[]; employees: string[]; site?: string; entity?: string; grants: string[] } = { users: [], employees: [], grants: [] };
const SITE = { lat: 12.9700, lng: 77.5940 };
const FAR = { lat: 12.9000, lng: 77.5000 };

type Person = { userId: string; employeeId: string | null; role: string };
let hr1: Person, hr2: Person, mgmt: Person, staffA: Person, staffB: Person, staffC: Person, staffD: Person, staffE: Person;

const photo = () => "data:image/jpeg;base64," + randomBytes(3000).toString("base64");
const as = (p: Person) => authMock.mockResolvedValue({ user: { id: p.userId, role: p.role, name: "Guard test" } });

async function person(tag: string, role: string, withEmployee = true, managerEmployeeId: string | null = null): Promise<Person> {
  const user = await prisma.user.create({ data: { name: `Guard ${tag}`, email: `guard-${tag}-${U}@t.local`, role: role as never, isActive: true }, select: { id: true } });
  ids.users.push(user.id);
  if (!withEmployee) return { userId: user.id, employeeId: null, role };
  const emp = await prisma.employee.create({
    data: {
      empCode: `GRD-${tag}-${U}`, firstName: "Guard", lastName: tag, legalEntityId: ids.entity!, userId: user.id,
      siteIds: [ids.site!], reportingManagerId: managerEmployeeId,
    },
    select: { id: true },
  });
  ids.employees.push(emp.id);
  return { userId: user.id, employeeId: emp.id, role };
}

async function token(p: Person) {
  as(p);
  const r = await startPunch();
  if (!r.success) throw new Error(r.error);
  return r.data;
}

let flagBefore: boolean | null = null;

beforeAll(async () => {
  ids.entity = (await prisma.legalEntity.create({ data: { name: `Guard Co ${U}` }, select: { id: true } })).id;
  ids.site = (await prisma.attendanceSite.create({ data: { name: `Guard HQ ${U}`, lat: SITE.lat, lng: SITE.lng, radiusMeters: 200, allowWfh: false, isActive: true }, select: { id: true } })).id;
  hr1 = await person("hr1", "ADMIN");
  hr2 = await person("hr2", "ADMIN");
  mgmt = await person("mgmt", "SUPER_ADMIN", false);
  ids.grants.push((await prisma.hrOpsRoleGrant.create({ data: { userId: mgmt.userId, role: "MANAGEMENT", grantedById: mgmt.userId }, select: { id: true } })).id);
  staffA = await person("a", "STAFF", true, hr1.employeeId);
  staffB = await person("b", "STAFF", true, hr1.employeeId);
  staffC = await person("c", "STAFF", true, hr1.employeeId);
  staffD = await person("d", "STAFF", true, hr1.employeeId);
  staffE = await person("e", "STAFF", true, hr1.employeeId);
  const f = await prisma.hrOpsFlag.findUnique({ where: { key: "attendance_guard" } });
  flagBefore = f ? f.enabled : null;
  await prisma.hrOpsFlag.upsert({ where: { key: "attendance_guard" }, create: { key: "attendance_guard", enabled: true }, update: { enabled: true } });
  await prisma.hrOpsSetting.deleteMany({ where: { key: "attendance.guardPilot" } });
});

afterAll(async () => {
  if (flagBefore === null) await prisma.hrOpsFlag.deleteMany({ where: { key: "attendance_guard" } });
  else await prisma.hrOpsFlag.update({ where: { key: "attendance_guard" }, data: { enabled: flagBefore } });
  await prisma.hrOpsSetting.deleteMany({ where: { key: "attendance.guardPilot" } });
  await prisma.regularization.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.attendanceRecord.deleteMany({ where: { employeeId: { in: ids.employees } } });
  await prisma.activityLog.deleteMany({ where: { userId: { in: ids.users } } });
  await prisma.hrOpsRoleGrant.deleteMany({ where: { id: { in: ids.grants } } }).catch(() => {});
  await prisma.employee.deleteMany({ where: { id: { in: ids.employees } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } }).catch(() => {});
  if (ids.site) await prisma.attendanceSite.deleteMany({ where: { id: ids.site } });
  if (ids.entity) await prisma.legalEntity.deleteMany({ where: { id: ids.entity } });
});

run("photo + location punch", () => {
  it("refuses a punch without a photo, a token or a location", async () => {
    const s = await token(staffA);
    expect(s.guard).toBe(true);
    let r = await checkIn({ ...SITE, accuracyM: 15, token: s.token!, deviceId: `dev-a-${U}` });
    expect(r).toMatchObject({ success: false, code: "NO_PHOTO" });
    r = await checkIn({ ...SITE, accuracyM: 15, selfieUrl: photo(), deviceId: `dev-a-${U}` });
    expect(r).toMatchObject({ success: false, code: "STALE" });
    r = await checkIn({ selfieUrl: photo(), token: s.token!, deviceId: `dev-a-${U}` });
    expect(r).toMatchObject({ success: false, code: "NO_LOCATION" });
    expect(await prisma.attendanceRecord.count({ where: { employeeId: staffA.employeeId! } })).toBe(0);
  });

  it("inside the site: an office punch with the photo, its hash and the device kept", async () => {
    const s = await token(staffA);
    const pic = photo();
    const r = await checkIn({ ...SITE, accuracyM: 15, selfieUrl: pic, token: s.token!, deviceId: `dev-a-${U}` });
    expect(r).toMatchObject({ success: true, data: { flagged: false, awayPending: false } });
    const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { employeeId: staffA.employeeId! } });
    expect(rec.selfieUrl).toBe(pic);
    expect(rec.checkInPhotoHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.checkInDeviceId).toBe(`dev-a-${U}`);
    expect(rec.locationVerified).toBe(true);
    expect(rec.awayStatus).toBeNull();

    // The same photo can never be used again, by anyone.
    const sb = await token(staffB);
    const again = await checkIn({ ...SITE, accuracyM: 15, selfieUrl: pic, token: sb.token!, deviceId: `dev-b-${U}` });
    expect(again).toMatchObject({ success: false, code: "PHOTO_REUSED" });
  });

  it("after the punch: the person and HR see the photo, time and place; a colleague doesn't", async () => {
    const day = istTodayKey();
    as(staffA);
    const mine = await getPunchDetails({ day });
    expect(mine).toMatchObject({ success: true, data: { checkIn: { verified: true, siteName: `Guard HQ ${U}`, lat: SITE.lat }, checkOut: null } });
    if (!mine.success) return;
    expect(mine.data?.checkIn?.photo).toMatch(/^data:image\/jpeg/);
    // The list of days carries no photos, hashes or device ids.
    const list = await getMyAttendance();
    if (!list || !list.linked) throw new Error("not linked");
    expect(list.today?.checkInAt).toBeTruthy();
    for (const k of ["selfieUrl", "checkOutSelfieUrl", "checkInPhotoHash", "checkInDeviceId"]) {
      expect(list.today).not.toHaveProperty(k);
      expect(list.records[0]).not.toHaveProperty(k);
    }
    as(hr1);
    expect(await getPunchDetails({ day, employeeId: staffA.employeeId! })).toMatchObject({ success: true, data: { checkIn: { verified: true } } });
    as(staffD);
    expect(await getPunchDetails({ day, employeeId: staffA.employeeId! })).toMatchObject({ success: false });
    expect(await getPunchDetails({ day })).toEqual({ success: true, data: null });
    expect(await getPunchDetails({ day: "today" })).toMatchObject({ success: false });
  });

  it("one phone punching for a second person is flagged", async () => {
    const s = await token(staffB);
    const r = await checkIn({ ...SITE, accuracyM: 15, selfieUrl: photo(), token: s.token!, deviceId: `dev-a-${U}` });
    expect(r).toMatchObject({ success: true, data: { flagged: true } });
    const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { employeeId: staffB.employeeId! } });
    expect(rec.flagReason).toMatch(/same phone or computer also punched for Guard a/);
  });

  it("away from the office: asks for a reason, then waits for approval; a manager rejects → absent", async () => {
    const s = await token(staffC);
    const first = await checkIn({ ...FAR, accuracyM: 20, selfieUrl: photo(), token: s.token!, deviceId: `dev-c-${U}` });
    expect(first).toMatchObject({ success: false, code: "AWAY_REASON_NEEDED" });
    const r = await checkIn({ ...FAR, accuracyM: 20, selfieUrl: photo(), token: s.token!, deviceId: `dev-c-${U}`, awayReason: "Client site visit for the hall walkthrough" });
    expect(r).toMatchObject({ success: true, data: { awayPending: true, flagged: true } });
    let rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { employeeId: staffC.employeeId! } });
    expect(rec.awayStatus).toBe("PENDING");
    expect(rec.visitType).toBe("FIELD");

    // Check-out away: the check-in reason carries over, no second reason needed.
    const so = await token(staffC);
    const out = await checkOut({ ...FAR, accuracyM: 20, selfieUrl: photo(), token: so.token!, deviceId: `dev-c-${U}` });
    expect(out).toMatchObject({ success: true });

    as(staffC);
    expect((await reviewPunch(rec.id, "APPROVED")).success).toBe(false); // not HR, and their own

    as(hr1);
    const list = await getFlaggedPunches();
    const card = list.find((p) => p.id === rec.id)!;
    expect(card.canDecide).toBe(true);
    expect(card.managerName).toBe("Guard hr1"); // HR checks with them first
    expect(card.checkOutSelfieUrl).toMatch(/^data:image\/jpeg/);
    expect((await reviewPunch(rec.id, "REJECTED")).success).toBe(false); // a reason is required
    expect((await reviewPunch(rec.id, "REJECTED", "No site visit was booked that day")).success).toBe(true);
    rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { id: rec.id } });
    expect(rec.status).toBe("ABSENT");
    expect(rec.awayStatus).toBe("REJECTED");
    expect(rec.awayDecidedById).toBe(hr1.userId);
    expect((await reviewPunch(rec.id, "APPROVED")).success).toBe(false); // already decided
  });

  it("HR's own away punch: HR can't decide it (not even another HR person), Management can", async () => {
    const s = await token(hr2);
    const r = await checkIn({ ...FAR, accuracyM: 20, selfieUrl: photo(), token: s.token!, deviceId: `dev-hr2-${U}`, awayReason: "Bank visit for the payroll account update" });
    expect(r.success).toBe(true);
    const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { employeeId: hr2.employeeId! } });
    as(hr2);
    expect(await reviewPunch(rec.id, "APPROVED")).toMatchObject({ success: false, error: expect.stringMatching(/your own/) });
    as(hr1);
    expect(await reviewPunch(rec.id, "APPROVED")).toMatchObject({ success: false, error: expect.stringMatching(/Management decides/) });
    const card = (await getFlaggedPunches()).find((p) => p.id === rec.id)!;
    expect(card.canDecide).toBe(false);
    expect(card.managerName).toBeNull();
    as(mgmt);
    expect((await reviewPunch(rec.id, "APPROVED", "Confirmed with her")).success).toBe(true);
    const after = await prisma.attendanceRecord.findFirstOrThrow({ where: { id: rec.id } });
    expect(after.awayStatus).toBe("APPROVED");
    expect(after.status).toBe("PRESENT");
  });

  it("someone outside the pilot list punches the old way", async () => {
    await prisma.hrOpsSetting.upsert({ where: { key: "attendance.guardPilot" }, create: { key: "attendance.guardPilot", value: [staffA.employeeId!] }, update: { value: [staffA.employeeId!] } });
    try {
      as(staffD);
      expect((await startPunch()).success && (await startPunch() as { data: { guard: boolean } }).data.guard).toBe(false);
      const r = await checkIn({ ...SITE, accuracyM: 15, visitType: "OFFICE" });
      expect(r.success).toBe(true);
    } finally {
      await prisma.hrOpsSetting.deleteMany({ where: { key: "attendance.guardPilot" } });
    }
  });
});

run("a shift that runs past midnight", () => {
  const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
  const clock = (iso: string) => vi.setSystemTime(new Date(iso));
  afterEach(() => { vi.useRealTimers(); });

  it("the late check-out closes the evening's day; the next check-in is a new day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock("2027-03-31T18:00:00+05:30");
    const p = await person("late", "STAFF", true, hr1.employeeId);
    const punch = async () => ({ ...SITE, accuracyM: 15, selfieUrl: photo(), token: (await token(p)).token!, deviceId: `dev-late-${U}` });
    expect((await checkIn(await punch())).success).toBe(true);

    clock("2027-04-01T00:30:00+05:30");
    const mine = await getMyAttendance();
    if (!mine || !mine.linked) throw new Error("not linked");
    expect(mine.today?.date).toEqual(day("2027-03-31"));
    expect([mine.year, mine.month]).toEqual([2027, 3]);
    expect(await checkIn(await punch())).toMatchObject({ success: false, error: expect.stringMatching(/Check out first/) });
    expect(await checkOut(await punch())).toMatchObject({ success: true, data: { workedMinutes: 390 } });

    clock("2027-04-01T10:00:00+05:30");
    expect((await checkIn(await punch())).success).toBe(true);
    const recs = await prisma.attendanceRecord.findMany({ where: { employeeId: p.employeeId! }, orderBy: { date: "asc" } });
    expect(recs.map((r) => [r.date, !!r.checkOutAt])).toEqual([[day("2027-03-31"), true], [day("2027-04-01"), false]]);
  });
});

run("days entered by hand", () => {
  it("needs a reason, never your own day, and someone else checks it", async () => {
    const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    as(hr1);
    expect(await markAttendanceManually({ employeeId: hr1.employeeId!, date: day, status: "PRESENT", note: "Was at the office" }))
      .toMatchObject({ success: false, error: expect.stringMatching(/your own/) });
    expect(await markAttendanceManually({ employeeId: staffE.employeeId!, date: day, status: "PRESENT" }))
      .toMatchObject({ success: false, error: expect.stringMatching(/Say why/) });
    expect((await markAttendanceManually({ employeeId: staffE.employeeId!, date: day, status: "PRESENT", note: "Phone was broken, seen at the venue" })).success).toBe(true);
    const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { employeeId: staffE.employeeId!, date: new Date(day + "T00:00:00.000Z") } });
    expect(rec.flagged).toBe(true);
    expect(rec.markedById).toBe(hr1.userId);
    expect(await reviewPunch(rec.id, "APPROVED")).toMatchObject({ success: false, error: expect.stringMatching(/entered this day by hand/) });
    as(hr2);
    expect((await reviewPunch(rec.id, "APPROVED")).success).toBe(true);
  });
});

run("corrections: limit and who decides", () => {
  // Days in last month, so "today or earlier" always holds.
  const lastMonth = (d: number) => {
    const n = new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1, d)).toISOString().slice(0, 10);
  };

  it("the 4th correction in a month goes to Management; HR's own goes to Management too", async () => {
    as(staffE);
    const made: string[] = [];
    for (const d of [3, 4, 5, 6]) {
      const r = await requestRegularization({ date: lastMonth(d), requestedStatus: "PRESENT", reason: "Forgot to punch", checkIn: "10:00", checkOut: "19:00" });
      expect(r.success).toBe(true);
      if (r.success) made.push(r.data.id);
    }
    const regs = await prisma.regularization.findMany({ where: { id: { in: made } }, orderBy: { date: "asc" } });
    expect(regs.map((r) => r.needsManagement)).toEqual([false, false, false, true]);
    expect(regs[3].monthCountAtRequest).toBe(4);

    as(hr1);
    const q = await getRegularizationQueue();
    const fourth = q.rows.find((r) => r.id === regs[3].id)!;
    expect(fourth.blockedWhy).toMatch(/monthly limit/);
    expect(await decideRegularization(regs[3].id, "APPROVED")).toMatchObject({ success: false, error: expect.stringMatching(/monthly limit/) });
    expect((await decideRegularization(regs[0].id, "APPROVED")).success).toBe(true);
    as(mgmt);
    expect((await decideRegularization(regs[3].id, "REJECTED", "Too many this month; talk to me")).success).toBe(true);
    const decided = await prisma.regularization.findUniqueOrThrow({ where: { id: regs[3].id } });
    expect(decided.decidedByUserId).toBe(mgmt.userId);

    // HR asks for her own correction: she can't approve it, another HR can't either, Management can.
    as(hr1);
    const own = await requestRegularization({ date: lastMonth(10), requestedStatus: "PRESENT", reason: "Forgot to punch out", checkIn: "10:00", checkOut: "19:00" });
    expect(own.success).toBe(true);
    if (!own.success) return;
    expect(await decideRegularization(own.data.id, "APPROVED")).toMatchObject({ success: false, error: expect.stringMatching(/your own/) });
    as(hr2);
    expect(await decideRegularization(own.data.id, "APPROVED")).toMatchObject({ success: false, error: expect.stringMatching(/Management decides/) });
    as(mgmt);
    expect((await decideRegularization(own.data.id, "APPROVED")).success).toBe(true);
  });
});
