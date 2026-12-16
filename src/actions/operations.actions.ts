"use server";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { isStaffRole } from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import {
  createOperationSchema,
  updateOperationSchema,
  updateRunOfShowSchema,
  assignStaffSchema,
  updateStaffStatusSchema,
  assignOperationVendorSchema,
  type CreateOperationInput,
  type UpdateOperationInput,
  type UpdateRunOfShowInput,
  type AssignStaffInput,
  type UpdateStaffStatusInput,
  type AssignOperationVendorInput,
} from "@/schemas/operations.schema";
import { serialize } from "@/lib/utils";
import { assertTransition, computeOperationReadiness } from "@/lib/ops/state-machine";
import { logActivity } from "@/lib/activity-logger";
import { notify } from "@/lib/notify";
import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { bookingOutOfScope, VENUE_SCOPE_REFUSAL } from "@/lib/crm/venue-scope";

// ============================================================
// Get Operation by Booking ID
// ============================================================

export async function getOperation(bookingId: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    // Staff only: any booking's ops plan, crew and vendor contacts by id.
    if (!isStaffRole(session.user.role)) {
      return { success: false as const, error: "Unauthorized" };
    }
    // CRM venue scope: another venue's event reads as "no plan".
    if (await bookingOutOfScope(session.user, bookingId)) {
      return { success: true as const, data: null };
    }

    const operation = await prisma.eventOperation.findUnique({
      where: { bookingId },
      include: {
        createdBy: {
          select: { id: true, name: true, email: true },
        },
        staffAssignments: {
          orderBy: { shiftStart: "asc" },
          include: {
            user: {
              select: { id: true, name: true, email: true, role: true },
            },
          },
        },
        vendorAssignments: {
          orderBy: { createdAt: "asc" },
          include: {
            bookingVendor: {
              include: {
                vendor: {
                  select: {
                    id: true,
                    name: true,
                    category: true,
                    phone: true,
                    email: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!operation) {
      return { success: true as const, data: null };
    }

    return { success: true as const, data: serialize(operation) };
  } catch (error) {
    console.error("[GET_OPERATION_ERROR]", error);
    return { success: false as const, error: "Failed to fetch operation" };
  }
}

// ============================================================
// Create Operation
// ============================================================

export async function createOperation(data: CreateOperationInput) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = createOperationSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const operationData = parsed.data;

    // Check booking exists
    const booking = await prisma.booking.findUnique({
      where: { id: operationData.bookingId },
      select: { id: true, bookingNumber: true, eventName: true },
    });

    if (!booking) {
      return { success: false as const, error: "Booking not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, booking.id)) {
      return { success: false as const, error: "Booking not found" };
    }

    // Check if operation already exists for this booking
    const existing = await prisma.eventOperation.findUnique({
      where: { bookingId: operationData.bookingId },
    });

    if (existing) {
      return {
        success: false as const,
        error: "An operation plan already exists for this booking",
      };
    }

    const operation = await prisma.eventOperation.create({
      data: {
        bookingId: operationData.bookingId,
        status: operationData.status ?? "PLANNING",
        internalNotes: operationData.internalNotes || null,
        runOfShow: [],
        createdById: session.user.id,
      },
      include: {
        createdBy: {
          select: { id: true, name: true, email: true },
        },
        staffAssignments: {
          include: {
            user: {
              select: { id: true, name: true, email: true, role: true },
            },
          },
        },
        vendorAssignments: {
          include: {
            bookingVendor: {
              include: {
                vendor: {
                  select: {
                    id: true,
                    name: true,
                    category: true,
                    phone: true,
                    email: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "EventOperation",
      entityId: operation.id,
      changes: { bookingId: operationData.bookingId },
    });

    notify({
      userId: session.user.id as string,
      type: "SYSTEM",
      title: "Operation Plan Created",
      message: `Operation plan created for "${booking.eventName}" (${booking.bookingNumber}).`,
      actionUrl: `/bookings/${operationData.bookingId}/operations`,
    });

    revalidatePath(`/bookings/${operationData.bookingId}/operations`);
    revalidatePath(`/bookings/${operationData.bookingId}`);
    return { success: true as const, data: serialize(operation) };
  } catch (error) {
    console.error("[CREATE_OPERATION_ERROR]", error);
    return { success: false as const, error: "Failed to create operation" };
  }
}

// ============================================================
// Update Operation
// ============================================================

export async function updateOperation(
  id: string,
  data: UpdateOperationInput
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = updateOperationSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.eventOperation.findUnique({
      where: { id },
      select: { id: true, bookingId: true, status: true, signedOffAt: true },
    });

    if (!existing) {
      return { success: false as const, error: "Operation not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.bookingId)) {
      return { success: false as const, error: "Operation not found" };
    }

    const updateData = parsed.data;

    // Centralized state-machine guard for any status change.
    if (updateData.status !== undefined && updateData.status !== existing.status) {
      const gate = assertTransition("operation", existing.status, updateData.status);
      if (!gate.ok) return { success: false as const, error: gate.error! };

      // Required readiness gates must clear before an operation can go LIVE.
      // SUPER_ADMIN may override (matches the app-wide override pattern).
      if (updateData.status === "LIVE" && session.user.role !== "SUPER_ADMIN") {
        const readiness = await computeOperationReadiness(existing.id);
        if (readiness && !readiness.canGoLive) {
          const blocking = readiness.gates
            .filter((g) => g.required && !g.ready)
            .map((g) => g.label)
            .join(", ");
          return {
            success: false as const,
            error: `Cannot go LIVE — readiness gates still blocking: ${blocking || "required gates incomplete"}.`,
          };
        }
        // Enforced human gate: a person must sign off before the event runs.
        if (!existing.signedOffAt) {
          return {
            success: false as const,
            error: "Cannot go LIVE — the event needs an Ops sign-off first (Operations → Sign off readiness).",
          };
        }
      }
    }

    const operation = await prisma.eventOperation.update({
      where: { id },
      data: {
        ...(updateData.status !== undefined && { status: updateData.status }),
        ...(updateData.internalNotes !== undefined && {
          internalNotes: updateData.internalNotes || null,
        }),
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "EventOperation",
      entityId: id,
      changes: updateData as Record<string, unknown>,
    });

    revalidatePath(`/bookings/${existing.bookingId}/operations`);
    return { success: true as const, data: serialize(operation) };
  } catch (error) {
    console.error("[UPDATE_OPERATION_ERROR]", error);
    return { success: false as const, error: "Failed to update operation" };
  }
}

// ============================================================
// Update Run of Show
// ============================================================

export async function updateRunOfShow(
  operationId: string,
  data: UpdateRunOfShowInput
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = updateRunOfShowSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.eventOperation.findUnique({
      where: { id: operationId },
      select: { id: true, bookingId: true },
    });

    if (!existing) {
      return { success: false as const, error: "Operation not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.bookingId)) {
      return { success: false as const, error: "Operation not found" };
    }

    const operation = await prisma.eventOperation.update({
      where: { id: operationId },
      data: {
        runOfShow: parsed.data.items as unknown as Prisma.InputJsonValue[],
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "EventOperation",
      entityId: operationId,
      changes: { runOfShow: `${parsed.data.items.length} items` },
    });

    revalidatePath(`/bookings/${existing.bookingId}/operations`);
    return { success: true as const, data: serialize(operation) };
  } catch (error) {
    console.error("[UPDATE_RUN_OF_SHOW_ERROR]", error);
    return { success: false as const, error: "Failed to update run of show" };
  }
}

// ============================================================
// Assign Staff
// ============================================================

export async function assignStaff(
  operationId: string,
  data: AssignStaffInput
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = assignStaffSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.eventOperation.findUnique({
      where: { id: operationId },
      select: { id: true, bookingId: true },
    });

    if (!existing) {
      return { success: false as const, error: "Operation not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.bookingId)) {
      return { success: false as const, error: "Operation not found" };
    }

    const staffData = parsed.data;

    // Verify user exists
    const user = await prisma.user.findUnique({
      where: { id: staffData.userId },
      select: { id: true, name: true },
    });

    if (!user) {
      return { success: false as const, error: "Staff member not found" };
    }

    const assignment = await prisma.staffAssignment.create({
      data: {
        operationId,
        userId: staffData.userId,
        role: staffData.role,
        shiftStart: staffData.shiftStart,
        shiftEnd: staffData.shiftEnd,
        notes: staffData.notes || null,
      },
      include: {
        user: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "StaffAssignment",
      entityId: assignment.id,
      changes: { operationId, staffName: user.name, role: staffData.role },
    });

    notify({
      userId: staffData.userId,
      type: "TASK_ASSIGNED",
      title: "Staff Assignment",
      message: `You have been assigned as "${staffData.role}" for an event.`,
      actionUrl: `/bookings/${existing.bookingId}/operations`,
    });

    revalidatePath(`/bookings/${existing.bookingId}/operations`);
    return { success: true as const, data: serialize(assignment) };
  } catch (error) {
    console.error("[ASSIGN_STAFF_ERROR]", error);
    return { success: false as const, error: "Failed to assign staff" };
  }
}

// ============================================================
// Remove Staff Assignment
// ============================================================

export async function removeStaffAssignment(assignmentId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.staffAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        operation: { select: { bookingId: true } },
      },
    });

    if (!existing) {
      return { success: false as const, error: "Assignment not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.operation.bookingId)) {
      return { success: false as const, error: "Assignment not found" };
    }

    await prisma.staffAssignment.delete({ where: { id: assignmentId } });

    await logActivity({
      userId: session.user.id as string,
      action: "deleted",
      entityType: "StaffAssignment",
      entityId: assignmentId,
    });

    revalidatePath(`/bookings/${existing.operation.bookingId}/operations`);
    return { success: true as const, data: { id: assignmentId } };
  } catch (error) {
    console.error("[REMOVE_STAFF_ASSIGNMENT_ERROR]", error);
    return { success: false as const, error: "Failed to remove staff assignment" };
  }
}

// ============================================================
// Update Staff Assignment Status
// ============================================================

export async function updateStaffStatus(
  assignmentId: string,
  data: UpdateStaffStatusInput
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = updateStaffStatusSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.staffAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        operation: { select: { bookingId: true } },
      },
    });

    if (!existing) {
      return { success: false as const, error: "Assignment not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.operation.bookingId)) {
      return { success: false as const, error: "Assignment not found" };
    }

    const assignment = await prisma.staffAssignment.update({
      where: { id: assignmentId },
      data: { status: parsed.data.status },
      include: {
        user: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "status_changed",
      entityType: "StaffAssignment",
      entityId: assignmentId,
      changes: { status: parsed.data.status },
    });

    revalidatePath(`/bookings/${existing.operation.bookingId}/operations`);
    return { success: true as const, data: serialize(assignment) };
  } catch (error) {
    console.error("[UPDATE_STAFF_STATUS_ERROR]", error);
    return { success: false as const, error: "Failed to update staff status" };
  }
}

// ============================================================
// Assign Vendor to Operation
// ============================================================

export async function assignVendor(
  operationId: string,
  data: AssignOperationVendorInput
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = assignOperationVendorSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.eventOperation.findUnique({
      where: { id: operationId },
      select: { id: true, bookingId: true },
    });

    if (!existing) {
      return { success: false as const, error: "Operation not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.bookingId)) {
      return { success: false as const, error: "Operation not found" };
    }

    const vendorData = parsed.data;

    // Verify booking vendor exists
    const bookingVendor = await prisma.bookingVendor.findUnique({
      where: { id: vendorData.bookingVendorId },
      include: { vendor: { select: { name: true } } },
    });

    if (!bookingVendor) {
      return { success: false as const, error: "Booking vendor not found" };
    }
    // CRM venue scope: the vendor line must belong to one of their events too.
    if (await bookingOutOfScope(session.user, bookingVendor.bookingId)) {
      return { success: false as const, error: VENUE_SCOPE_REFUSAL };
    }

    // Guard against assigning the same booking-vendor to this operation twice.
    const duplicate = await prisma.operationVendorAssignment.findFirst({
      where: { operationId, bookingVendorId: vendorData.bookingVendorId },
      select: { id: true },
    });
    if (duplicate) {
      return {
        success: false as const,
        error: "This vendor is already assigned to the operation.",
      };
    }

    const assignment = await prisma.operationVendorAssignment.create({
      data: {
        operationId,
        bookingVendorId: vendorData.bookingVendorId,
        // Mint a respondToken + NOTIFIED status (mirrors provision.ts) so the
        // confirm/decline/remind lifecycle and the /vendor-confirm link apply to
        // manually-assigned vendors — otherwise the "Vendors confirmed" readiness
        // gate would be pinned to blocking forever with no path to clear it.
        status: "NOTIFIED",
        respondToken: randomUUID().replace(/-/g, ""),
        arrivalTime: vendorData.arrivalTime || null,
        setupTime: vendorData.setupTime || null,
        teardownTime: vendorData.teardownTime || null,
        notes: vendorData.notes || null,
      },
      include: {
        bookingVendor: {
          include: {
            vendor: {
              select: {
                id: true,
                name: true,
                category: true,
                phone: true,
                email: true,
              },
            },
          },
        },
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "OperationVendorAssignment",
      entityId: assignment.id,
      changes: {
        operationId,
        vendorName: bookingVendor.vendor.name,
      },
    });

    revalidatePath(`/bookings/${existing.bookingId}/operations`);
    return { success: true as const, data: serialize(assignment) };
  } catch (error) {
    console.error("[ASSIGN_VENDOR_ERROR]", error);
    return { success: false as const, error: "Failed to assign vendor" };
  }
}

// ============================================================
// Remove Vendor Assignment
// ============================================================

export async function removeVendorAssignment(assignmentId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "operations:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.operationVendorAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        operation: { select: { bookingId: true } },
      },
    });

    if (!existing) {
      return { success: false as const, error: "Assignment not found" };
    }
    // CRM venue scope
    if (await bookingOutOfScope(session.user, existing.operation.bookingId)) {
      return { success: false as const, error: "Assignment not found" };
    }

    await prisma.operationVendorAssignment.delete({
      where: { id: assignmentId },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "deleted",
      entityType: "OperationVendorAssignment",
      entityId: assignmentId,
    });

    revalidatePath(`/bookings/${existing.operation.bookingId}/operations`);
    return { success: true as const, data: { id: assignmentId } };
  } catch (error) {
    console.error("[REMOVE_VENDOR_ASSIGNMENT_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to remove vendor assignment",
    };
  }
}

// ============================================================
// Get Staff Users (STAFF + EVENT_COORDINATOR roles)
// ============================================================

export async function getStaffUsers() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!isStaffRole(session.user.role)) {
      return { success: false as const, error: "Unauthorized" };
    }

    const users = await prisma.user.findMany({
      where: {
        role: { in: ["STAFF", "EVENT_COORDINATOR"] },
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
      orderBy: { name: "asc" },
    });

    return { success: true as const, data: serialize(users) };
  } catch (error) {
    console.error("[GET_STAFF_USERS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch staff users" };
  }
}
