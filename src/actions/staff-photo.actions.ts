"use server";

// ============================================================
// My profile: a staff member's own photo. A person can only ever change their
// own (the login comes from the session, never from the browser). HR can take
// one down from the employee's page (updateEmployee).
// ============================================================

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { isStaffRole } from "@/lib/roles";
import { checkRateLimit } from "@/lib/rate-limit";
import { STAFF_PHOTO_MAX_BYTES, sniffPhoto, staffPhotoUrl } from "@/lib/staff-photo/photo";

type Result<T> = { success: true; data: T } | { success: false; error: string };

export interface MyProfile {
  name: string;
  email: string;
  image: string | null;
  employee: { empCode: string; designation: string | null; department: string | null; manager: string | null; phone: string | null } | null;
}

async function staffUserId(): Promise<string | null> {
  const session = await auth();
  const u = session?.user as { id?: string; role?: string } | undefined;
  return u?.id && isStaffRole(u.role) ? u.id : null;
}

export async function getMyProfile(): Promise<MyProfile | null> {
  const userId = await staffUserId();
  if (!userId) return null;
  const [user, emp] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, image: true } }),
    prisma.employee.findFirst({
      where: { userId, deletedAt: null },
      select: {
        empCode: true, firstName: true, lastName: true, phone: true,
        designation: { select: { name: true } },
        department: { select: { name: true } },
        reportingManager: { select: { firstName: true, lastName: true } },
      },
    }),
  ]);
  if (!user) return null;
  const full = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
  return {
    name: (emp && full(emp)) || user.name || user.email,
    email: user.email,
    image: user.image,
    employee: emp && {
      empCode: emp.empCode,
      designation: emp.designation?.name ?? null,
      department: emp.department?.name ?? null,
      manager: emp.reportingManager ? full(emp.reportingManager) : null,
      phone: emp.phone,
    },
  };
}

/** Put the photo's address (or nothing) everywhere the app reads it, and log it. */
async function applyPhoto(userId: string, photo: { data: Uint8Array<ArrayBuffer>; mimeType: string; version: string } | null): Promise<string | null> {
  const url = photo ? staffPhotoUrl(userId, photo.version) : null;
  await prisma.$transaction(async (tx) => {
    if (photo) await tx.staffPhoto.upsert({ where: { userId }, create: { userId, ...photo }, update: photo });
    else await tx.staffPhoto.deleteMany({ where: { userId } });
    await tx.user.update({ where: { id: userId }, data: { image: url } });
    const emp = await tx.employee.findFirst({ where: { userId, deletedAt: null }, select: { id: true } });
    if (emp) await tx.employee.update({ where: { id: emp.id }, data: { photoUrl: url } });
    await tx.activityLog.create({
      data: {
        action: photo ? "PROFILE_PHOTO_UPDATED" : "PROFILE_PHOTO_REMOVED",
        entityType: emp ? "EMPLOYEE" : "USER",
        entityId: emp?.id ?? userId,
        userId,
      },
    });
  });
  revalidatePath("/me/profile");
  revalidatePath("/people");
  revalidatePath("/people/attendance/flagged");
  return url;
}

export async function saveMyPhoto(dataUrl: string): Promise<Result<{ image: string }>> {
  const userId = await staffUserId();
  if (!userId) return { success: false, error: "Please sign in again." };
  if (!checkRateLimit(`staff-photo:${userId}`, { maxRequests: 15, windowSeconds: 600 }).success)
    return { success: false, error: "That's a lot of photos. Please wait a few minutes and try again." };

  const m = typeof dataUrl === "string" && dataUrl.length <= STAFF_PHOTO_MAX_BYTES * 1.4 ? /^data:image\/[a-z]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl) : null;
  const data = m ? new Uint8Array(Buffer.from(m[1], "base64")) : null;
  if (data && data.length > STAFF_PHOTO_MAX_BYTES) return { success: false, error: "That photo is too large. Please choose another one." };
  // The type comes from the picture itself, not from what the browser says.
  const mimeType = data && sniffPhoto(data);
  if (!data || !mimeType) return { success: false, error: "That file isn't a photo we can use. Please choose a JPG or PNG." };

  try {
    const version = createHash("sha256").update(data).digest("hex").slice(0, 16);
    const image = await applyPhoto(userId, { data, mimeType, version });
    return { success: true, data: { image: image! } };
  } catch (err) {
    console.error("[STAFF_PHOTO_SAVE]", err);
    return { success: false, error: "The photo couldn't be saved. Please try again." };
  }
}

export async function removeMyPhoto(): Promise<Result<null>> {
  const userId = await staffUserId();
  if (!userId) return { success: false, error: "Please sign in again." };
  try {
    await applyPhoto(userId, null);
    return { success: true, data: null };
  } catch (err) {
    console.error("[STAFF_PHOTO_REMOVE]", err);
    return { success: false, error: "The photo couldn't be removed. Please try again." };
  }
}
