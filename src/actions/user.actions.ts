"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import bcryptjs from "bcryptjs";
import { randomInt } from "crypto";
import { hasPermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity-logger";
import { INTERNAL_ROLES } from "@/lib/roles";
import { openLeadCount } from "@/lib/crm/stranded-leads";

// Roles that may be assigned to internal users via this admin surface.
// Excludes CLIENT/VENDOR (portal identities, provisioned through other flows).
const ASSIGNABLE_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "SALES_EXEC",
  "SALES_HEAD",
  "EVENT_COORDINATOR",
  "FINANCE",
  "STAFF",
  "BD_EXECUTIVE",
  "BD_HEAD",
  "OPERATIONS",
  "PROJECTS_EXEC",
  "PROJECTS_HEAD",
  "DESIGN_EXEC",
  "DESIGN_HEAD",
  "LEGAL",
  "HR_MANAGER",
  "HR_EXECUTIVE",
  "MARKETING",
  "AUDITOR",
  "CUSTOMER_RELATIONSHIP_MANAGER",
] as const;

type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

function isAssignableRole(value: unknown): value is AssignableRole {
  return typeof value === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

// ============================================================
// Get Users (Paginated)
// ============================================================

export async function getUsers(params?: {
  search?: string;
  role?: string;
  page?: number;
  limit?: number;
  /** Staff logins only — for pickers (approvers, delegates, commissions). */
  staffOnly?: boolean;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "users:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const page = params?.page ?? 1;
    const limit = params?.limit ?? 50;
    const skip = (page - 1) * limit;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {
      // The admin list shows every login except customer portal users (so a
      // venue owner's password can still be reset here); pickers pass
      // staffOnly so no external login can be chosen as an approver etc.
      role: params?.staffOnly ? { in: [...INTERNAL_ROLES] } : { not: "CLIENT" },
    };

    if (params?.search) {
      where.OR = [
        { name: { contains: params.search, mode: "insensitive" } },
        { email: { contains: params.search, mode: "insensitive" } },
      ];
    }

    if (params?.role) {
      where.role = params.role;
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          isActive: true,
          image: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
        take: limit,
        skip,
      }),
      prisma.user.count({ where }),
    ]);

    return serialize({
      success: true as const,
      data: {
        users,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      },
    });
  } catch (error) {
    console.error("[GET_USERS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch users" };
  }
}

// ============================================================
// Create User
// ============================================================

export async function createUser(data: {
  name: string;
  email: string;
  password: string;
  role: string;
  phone?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "users:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // Validate the requested role against an allowlist (never trust the client cast).
    if (!isAssignableRole(data.role)) {
      return { success: false as const, error: "Invalid role" };
    }

    // Assigning a role is a privileged operation gated behind manage-roles.
    if (!hasPermission(session.user.role as string, "users:manage-roles")) {
      return { success: false as const, error: "Cannot assign user roles without manage-roles permission" };
    }

    // Check email uniqueness
    const existing = await prisma.user.findUnique({
      where: { email: data.email.toLowerCase() },
    });
    if (existing) {
      return { success: false as const, error: "A user with this email already exists" };
    }

    // Hash password
    const hashedPassword = await bcryptjs.hash(data.password, 12);

    const user = await prisma.user.create({
      data: {
        name: data.name,
        email: data.email.toLowerCase(),
        hashedPassword,
        role: data.role,
        phone: data.phone || null,
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "User",
      entityId: user.id,
    });

    revalidatePath("/settings/users");

    return { success: true as const, data: { id: user.id } };
  } catch (error) {
    console.error("[CREATE_USER_ERROR]", error);
    return { success: false as const, error: "Failed to create user" };
  }
}

// ============================================================
// Update User
// ============================================================

export async function updateUser(
  id: string,
  data: {
    name?: string;
    role?: string;
    phone?: string;
  }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "users:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.phone !== undefined) updateData.phone = data.phone || null;
    if (data.role !== undefined) {
      // Role changes are a privilege-escalation vector: gate behind manage-roles
      // and validate the target role against the allowlist before assigning.
      if (!hasPermission(session.user.role as string, "users:manage-roles")) {
        return { success: false as const, error: "Cannot modify user roles without manage-roles permission" };
      }
      if (!isAssignableRole(data.role)) {
        return { success: false as const, error: "Invalid role" };
      }

      // Cannot demote the last active SUPER_ADMIN: moving the only super-admin
      // out of SUPER_ADMIN irreversibly loses manage-roles (no in-app recovery).
      // Mirrors the last-super-admin guard in toggleUserActive.
      if (data.role !== "SUPER_ADMIN") {
        const target = await prisma.user.findUnique({
          where: { id },
          select: { role: true, isActive: true },
        });
        if (target?.role === "SUPER_ADMIN" && target.isActive) {
          const superAdminCount = await prisma.user.count({
            where: { role: "SUPER_ADMIN", isActive: true },
          });
          if (superAdminCount <= 1) {
            return {
              success: false as const,
              error: "Cannot demote the last Super Admin",
            };
          }
        }
      }

      updateData.role = data.role;
    }

    const user = await prisma.user.update({
      where: { id },
      data: updateData,
    });

    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "User",
      entityId: user.id,
    });

    revalidatePath("/settings/users");

    return { success: true as const };
  } catch (error) {
    console.error("[UPDATE_USER_ERROR]", error);
    return { success: false as const, error: "Failed to update user" };
  }
}

// ============================================================
// Reset a user's password (admin action)
// ------------------------------------------------------------
// Works WITHOUT email (the self-serve /forgot-password flow needs Resend, which
// isn't configured yet). The admin either sets a password or generates a strong
// temporary one that is returned ONCE to hand over out-of-band. The plaintext
// is never stored or logged — only a bcrypt hash is persisted.
// ============================================================

/** Ambiguity-free temp password: no 0/O/1/l/I. ~72 bits over 14 chars. */
function generateTempPassword(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 14; i++) out += alphabet[randomInt(0, alphabet.length)];
  // Guarantee at least one digit + one special so it clears any policy.
  return `${out}#${randomInt(0, 10)}`;
}

export async function resetUserPassword(
  id: string,
  opts?: { newPassword?: string }
): Promise<{ success: true; tempPassword?: string } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role as string, "users:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, email: true } });
    if (!target) return { success: false as const, error: "User not found" };

    // Privilege guard: only a SUPER_ADMIN may reset another SUPER_ADMIN's
    // password (prevents a lower admin from seizing the top account).
    if (target.role === "SUPER_ADMIN" && session.user.role !== "SUPER_ADMIN") {
      return { success: false as const, error: "Only a Super Admin can reset a Super Admin's password." };
    }

    const provided = opts?.newPassword?.trim();
    if (provided !== undefined && provided.length > 0 && provided.length < 8) {
      return { success: false as const, error: "Password must be at least 8 characters." };
    }
    const plaintext = provided && provided.length >= 8 ? provided : generateTempPassword();
    const generated = !(provided && provided.length >= 8);

    const hashedPassword = await bcryptjs.hash(plaintext, 12);
    await prisma.$transaction([
      prisma.user.update({ where: { id }, data: { hashedPassword } }),
      // Invalidate any outstanding self-serve reset tokens for this user.
      prisma.passwordResetToken.deleteMany({ where: { email: target.email } }),
    ]);

    await logActivity({
      userId: session.user.id as string,
      action: "reset_password", // never log the password itself
      entityType: "User",
      entityId: id,
    });
    revalidatePath("/settings/users");

    // Only return the plaintext when WE generated it (so the admin can share it).
    return { success: true as const, ...(generated ? { tempPassword: plaintext } : {}) };
  } catch (error) {
    console.error("[RESET_USER_PASSWORD_ERROR]", error);
    return { success: false as const, error: "Failed to reset password" };
  }
}

// ============================================================
// Toggle User Active Status
// ============================================================

export async function toggleUserActive(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Deactivating a user is a soft-delete (revokes access), so it is gated
    // behind users:delete rather than users:update — matching the permission
    // model where ADMIN may edit users but only privileged roles may disable them.
    if (!hasPermission(session.user.role as string, "users:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (typeof id !== "string" || id.length === 0) {
      return { success: false as const, error: "Invalid user id" };
    }

    // Cannot deactivate yourself
    if (id === session.user.id) {
      return { success: false as const, error: "You cannot deactivate your own account" };
    }

    // Get current user state
    const user = await prisma.user.findUnique({
      where: { id },
      select: { role: true, isActive: true },
    });

    if (!user) {
      return { success: false as const, error: "User not found" };
    }

    // Cannot deactivate last SUPER_ADMIN
    if (user.role === "SUPER_ADMIN" && user.isActive) {
      const superAdminCount = await prisma.user.count({
        where: { role: "SUPER_ADMIN", isActive: true },
      });
      if (superAdminCount <= 1) {
        return {
          success: false as const,
          error: "Cannot deactivate the last Super Admin",
        };
      }
    }

    await prisma.user.update({
      where: { id },
      data: { isActive: !user.isActive },
    });

    await logActivity({
      userId: session.user.id as string,
      action: user.isActive ? "deactivated" : "activated",
      entityType: "User",
      entityId: id,
    });

    revalidatePath("/settings/users");

    // Their leads don't move by themselves: say how many are left behind so the
    // admin can move them from the "people who have left" card on this page.
    const openLeads = user.isActive ? await openLeadCount(id).catch(() => 0) : 0;

    return { success: true as const, openLeads };
  } catch (error) {
    console.error("[TOGGLE_USER_ACTIVE_ERROR]", error);
    return { success: false as const, error: "Failed to update user status" };
  }
}
