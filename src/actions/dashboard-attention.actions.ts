"use server";

import { auth } from "@/../auth";
import { sessionAllows } from "@/lib/permission-claims";
import { hasPermission } from "@/lib/permissions";
import { isStaffRole, isVenueScopedRole } from "@/lib/roles";
import { loadFollowUps, type FollowUps } from "@/lib/home/needs-attention.server";

/**
 * One person's waiting follow-ups (null = everyone's), for the dashboard's
 * person picker. The same gate as the dashboard, plus leads:read: a row names
 * a customer.
 */
export async function getFollowUpsFor(ownerId: string | null): Promise<{ success: true; data: FollowUps } | { success: false; error: string }> {
  const session = await auth();
  const role = session?.user?.role;
  if (!session?.user?.id || !role || !isStaffRole(role) || isVenueScopedRole(role) || !hasPermission(role, "dashboard:read") || !sessionAllows(session, "leads:read")) {
    return { success: false, error: "Unauthorized" };
  }
  if (ownerId !== null && (typeof ownerId !== "string" || !/^[\w-]{1,64}$/.test(ownerId))) return { success: false, error: "Invalid person" };
  return { success: true, data: await loadFollowUps(ownerId) };
}
