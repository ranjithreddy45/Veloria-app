"use server";

import { HIDDEN_ACTION } from "@/lib/crm/hidden-leads";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import { INTERNAL_ROLES, isStaffRole, isVenueScopedRole } from "@/lib/roles";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { entityInVenueScope } from "@/lib/crm-denials/entity-scope";

// ============================================================
// Activity Log Types
// ============================================================

export type ActivityLogEntry = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  changes: unknown;
  createdAt: Date;
  user: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  };
};

// ============================================================
// Get Activity Logs (Paginated with Filters)
// ============================================================

export async function getActivityLogs(params?: {
  entityType?: string;
  userId?: string;
  page?: number;
  limit?: number;
  /** The dashboard's short feed: one bulk hide must not fill it. The full log shows every row. */
  skipBulkHides?: boolean;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    // The team feed is staff-wide by design — and staff only: it names
    // customers, amounts and who changed what.
    if (!isStaffRole(session.user.role)) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Validate & bound pagination so untrusted page/limit can't be abused.
    const page = Math.max(1, Math.floor(Number(params?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(params?.limit) || 30)));
    const skip = (page - 1) * limit;

    const role = session.user.role as string;
    const selfId = session.user.id as string;
    // Only privileged roles (people-admins) may filter the feed by an arbitrary
    // user's id. A non-privileged employee can only query their own activity —
    // this prevents enumerating another specific user's full action history
    // (personal-data IDOR). The broad unfiltered team feed itself stays
    // staff-wide by design.
    const canQueryAnyUser = hasPermission(role, "users:read");

    // Build where clause
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};
    if (params?.entityType) where.entityType = params.entityType;
    if (params?.skipBulkHides) where.action = { not: HIDDEN_ACTION };
    if (params?.userId) {
      if (!canQueryAnyUser && params.userId !== selfId) {
        return { success: false as const, error: "Forbidden" };
      }
      where.userId = params.userId;
    }
    // CRM venue scope: the team feed names customers and amounts across every
    // venue and has no venue link (polymorphic entity refs). A venue-scoped
    // CRM sees only its own activity.
    if (isVenueScopedRole(role)) where.userId = selfId;

    const [logs, total] = await Promise.all([
      prisma.activityLog.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      prisma.activityLog.count({ where }),
    ]);

    return serialize({
      success: true as const,
      data: {
        logs,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
    });
  } catch (error) {
    console.error("[GET_ACTIVITY_LOGS_ERROR]", error);
    return {
      success: false as const,
      code: "FETCH_FAILED" as const,
      error:
        "Couldn't load activity right now. This is usually temporary — please retry in a moment.",
    };
  }
}

// ============================================================
// Get Activity for a Single Entity (read-only, for detail timelines)
// ============================================================
// Returns the newest-first activity log for one entity (e.g. a Task or a
// Deal), with the actor resolved to a name. Any staff member may read it —
// the app is a single-company ERP where staff-wide visibility is by-design —
// but no customer, vendor or venue owner. Read-only; never mutates.

export async function getEntityActivity(
  entityType: string,
  entityId: string,
  limit = 30
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!isStaffRole(session.user.role)) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!entityType || !entityId) {
      return { success: false as const, error: "Missing entity reference" };
    }

    const take = Math.min(100, Math.max(1, Math.floor(Number(limit) || 30)));

    // CRM venue scope: a venue-scoped CRM reads an entity's timeline only when
    // the entity is at one of its venues; otherwise only its own entries.
    const scope = await venueScopeFor(session.user);
    const ownOnly = scope.scoped && !(await entityInVenueScope(scope, entityType, entityId));

    const logs = await prisma.activityLog.findMany({
      where: { entityType, entityId, ...(ownOnly ? { userId: scope.userId } : {}) },
      include: {
        user: {
          select: { id: true, name: true, email: true, image: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take,
    });

    return serialize({
      success: true as const,
      data: { logs },
    });
  } catch (error) {
    console.error("[GET_ENTITY_ACTIVITY_ERROR]", error);
    return {
      success: false as const,
      code: "FETCH_FAILED" as const,
      error:
        "Couldn't load activity right now. This is usually temporary — please retry in a moment.",
    };
  }
}

// ============================================================
// Get Team Users (for filter dropdown)
// ============================================================

export async function getTeamUsers() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!isStaffRole(session.user.role)) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Staff by allowlist ("not CLIENT" listed vendors and venue owners too).
    const users = await prisma.user.findMany({
      where: { role: { in: [...INTERNAL_ROLES] } },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    });

    return { success: true as const, data: users };
  } catch (error) {
    console.error("[GET_TEAM_USERS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch users" };
  }
}
