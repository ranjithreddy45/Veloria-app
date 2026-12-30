// ============================================================
// My profile photo: the real actions and the photo route against the test DB,
// with synthetic people only. Needs a database whose name ends in _test.
// ============================================================

import { randomBytes } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const authMock = vi.fn();
vi.mock("@/../auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => null }) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));

import { prisma } from "@/lib/prisma";
import { GET } from "@/app/api/staff-photo/[userId]/route";
import { getMyProfile, removeMyPhoto, saveMyPhoto } from "./staff-photo.actions";
import { createEmployee, linkEmployeeUser, unlinkEmployeeUser, updateEmployee } from "./hr-employee.actions";

const dbName = (process.env.DATABASE_URL ?? "").split("?")[0].split("/").pop() ?? "";
const run = dbName.endsWith("_test") ? describe : describe.skip;

const U = Date.now();
const jpeg = () => "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2000)]).toString("base64");
const as = (id: string | null, role = "SALES_EXEC", extra = {}) => authMock.mockResolvedValue(id ? { user: { id, role, name: "Photo test", ...extra } } : null);
const fetchPhoto = (userId: string, v = "") => GET(new Request(`http://localhost/api/staff-photo/${userId}?v=${v}`), { params: Promise.resolve({ userId }) });

run("staff profile photo", () => {
  let entity = "", a = "", b = "", hr = "", empA = "", empB = "";
  const user = async (tag: string, role: string) => (await prisma.user.create({ data: { name: tag, email: `photo-${tag}-${U}@t.local`, role: role as never, isActive: true } })).id;
  const read = async () => ({
    user: (await prisma.user.findUniqueOrThrow({ where: { id: a } })).image,
    emp: (await prisma.employee.findUniqueOrThrow({ where: { id: empA } })).photoUrl,
    stored: await prisma.staffPhoto.count({ where: { userId: a } }),
  });

  beforeAll(async () => {
    entity = (await prisma.legalEntity.create({ data: { name: `Photo ${U}`, shortCode: `PH${U}` } })).id;
    [a, b, hr] = [await user("a", "SALES_EXEC"), await user("b", "SALES_EXEC"), await user("hr", "SUPER_ADMIN")];
    empA = (await prisma.employee.create({ data: { empCode: `PH-A-${U}`, firstName: "Photo", lastName: "A", legalEntityId: entity, userId: a } })).id;
    empB = (await prisma.employee.create({ data: { empCode: `PH-B-${U}`, firstName: "Photo", lastName: "B", legalEntityId: entity } })).id;
  });
  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { userId: { in: [a, b, hr] } } });
    await prisma.employee.deleteMany({ where: { id: { in: [empA, empB] } } });
    await prisma.user.deleteMany({ where: { id: { in: [a, b, hr] } } });
    await prisma.legalEntity.deleteMany({ where: { id: entity } });
  });

  it("saves a person's own photo, shows its short address everywhere and logs it", async () => {
    as(a);
    const res = await saveMyPhoto(jpeg());
    expect(res.success).toBe(true);
    const now = await read();
    expect(now.user).toMatch(new RegExp(`^/api/staff-photo/${a}\\?v=[0-9a-f]{16}$`));
    expect(now.emp).toBe(now.user);
    expect(now.stored).toBe(1);
    expect((await getMyProfile())?.image).toBe(now.user);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: b } })).image).toBeNull();
    const log = await prisma.activityLog.findFirst({ where: { userId: a, action: "PROFILE_PHOTO_UPDATED" } });
    expect(log?.entityId).toBe(empA);
    expect(JSON.stringify(log)).not.toContain("base64");
  });

  it("a second photo replaces the first and gets a new address", async () => {
    as(a);
    const before = (await read()).user;
    expect((await saveMyPhoto(jpeg())).success).toBe(true);
    const now = await read();
    expect(now.user).not.toBe(before);
    expect(now.stored).toBe(1);
  });

  it("refuses anything that isn't really a photo, and leaves the old one", async () => {
    as(a);
    const before = await read();
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    for (const bad of [
      "", "https://example.com/me.jpg", "data:image/svg+xml;base64," + b64("<svg onload=alert(1)></svg>"),
      "data:image/jpeg;base64," + b64("<html><script>alert(1)</script></html>"), "data:text/html;base64," + b64("<b>hello there</b>"),
      "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(700_000)]).toString("base64"),
    ]) expect((await saveMyPhoto(bad)).success, bad.slice(0, 40)).toBe(false);
    expect((await saveMyPhoto(undefined as never)).success).toBe(false);
    expect(await read()).toEqual(before);
  });

  it("shows the photo to signed-in staff only", async () => {
    const v = (await read()).user!.split("v=")[1];
    as(b);
    const ok = await fetchPhoto(a, v);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    expect(ok.headers.get("cache-control")).toContain("private");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await ok.arrayBuffer()).byteLength).toBe(2004);
    expect((await fetchPhoto(a, "old")).headers.get("cache-control")).toBe("private, no-cache");
    for (const role of ["CLIENT", "VENDOR", "VENUE_OWNER"]) { as(b, role); expect((await fetchPhoto(a, v)).status, role).toBe(404); }
    as(b, "SALES_EXEC", { twoFactorPending: true });
    expect((await fetchPhoto(a, v)).status).toBe(404);
    as(null);
    expect((await fetchPhoto(a, v)).status).toBe(404);
  });

  it("customers and signed-out visitors can't add a photo", async () => {
    as(b, "CLIENT");
    expect((await saveMyPhoto(jpeg())).success).toBe(false);
    expect(await getMyProfile()).toBeNull();
    as(null);
    expect((await saveMyPhoto(jpeg())).success).toBe(false);
    expect((await removeMyPhoto()).success).toBe(false);
  });

  it("HR saving other details keeps the photo; HR clearing it takes it down everywhere", async () => {
    as(hr, "SUPER_ADMIN");
    const before = await read();
    expect((await updateEmployee(empA, { firstName: "Photo", photoUrl: `/api/staff-photo/${b}?v=x` })).success).toBe(true);
    expect((await updateEmployee(empA, { firstName: "Photo" })).success).toBe(true);
    expect(await read()).toEqual(before);
    expect((await updateEmployee(empA, { photoUrl: "" })).success).toBe(true);
    expect(await read()).toEqual({ user: null, emp: null, stored: 0 });
  });

  it("a photo added before HR links the login comes across, and removing it clears both", async () => {
    as(b);
    expect((await saveMyPhoto(jpeg())).success).toBe(true);
    as(hr, "SUPER_ADMIN");
    expect((await linkEmployeeUser(empB, b)).success).toBe(true);
    const url = (await prisma.employee.findUniqueOrThrow({ where: { id: empB } })).photoUrl;
    expect(url).toContain(`/api/staff-photo/${b}`);
    // Unlinking takes the face off the record; HR's own web link would stay.
    expect((await unlinkEmployeeUser(empB)).success).toBe(true);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: empB } })).photoUrl).toBeNull();
    expect(await prisma.staffPhoto.count({ where: { userId: b } })).toBe(1);
    expect((await linkEmployeeUser(empB, b)).success).toBe(true);
    as(b);
    expect((await removeMyPhoto()).success).toBe(true);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: empB } })).photoUrl).toBeNull();
    expect((await fetchPhoto(b)).status).toBe(404);
  });

  it("a new employee record made for a login that has a photo starts with it", async () => {
    const c = await user("c", "SALES_EXEC");
    as(c);
    expect((await saveMyPhoto(jpeg())).success).toBe(true);
    as(hr, "SUPER_ADMIN");
    const res = await createEmployee({ firstName: "Photo", lastName: "C", legalEntityId: entity, workEmail: `photo-c-${U}@t.local`, employmentType: "FULL_TIME" } as never);
    if (!res.success) throw new Error(res.error);
    const emp = await prisma.employee.findFirstOrThrow({ where: { userId: c } });
    expect(emp.photoUrl).toContain(`/api/staff-photo/${c}?v=`);
    await prisma.activityLog.deleteMany({ where: { OR: [{ userId: c }, { entityId: emp.id }] } });
    await prisma.employee.delete({ where: { id: emp.id } });
    await prisma.user.delete({ where: { id: c } });
  });
});
