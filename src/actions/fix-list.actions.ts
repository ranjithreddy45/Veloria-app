"use server";

// ============================================================
// Fix list: "This is correct". Stops the daily reminder for one item and keeps
// the reason for managers to read. Writes only the FixListItem row (and the
// activity log); never any CRM record. Who may do it: access.ts.
// Spec: docs/fix-list/SPEC.md
// ============================================================

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { logActivity } from "@/lib/activity-logger";
import { isStaffRole } from "@/lib/roles";
import { canDismissItem, cleanReason, fixListOpenFor } from "@/lib/fix-list/access";
import { fixListModeNow, loadFixViewer } from "@/lib/fix-list/page-data.server";

export type DismissFixItemResult = { success: true } | { success: false; error: string };

export async function dismissFixItem(id: string, reason: string): Promise<DismissFixItemResult> {
  try {
    const session = await auth();
    const user = session?.user;
    if (!user?.id) return { success: false, error: "Please sign in again." };
    if (!isStaffRole(user.role)) return { success: false, error: "You don't have access to the fix list." };
    if (typeof id !== "string" || !id || id.length > 64) return { success: false, error: "Item not found." };

    const cleaned = cleanReason(reason);
    if (!cleaned.ok) return { success: false, error: cleaned.error };

    const item = await prisma.fixListItem.findUnique({
      where: { id },
      select: { id: true, checkKey: true, recordType: true, recordId: true, ownerUserId: true, resolvedAt: true, dismissedAt: true },
    });
    if (!item) return { success: false, error: "Item not found." };

    const viewer = await loadFixViewer({ id: user.id, role: user.role });
    // Until FIX_LIST_MODE is "on" only admins / management (previewing) may do this.
    if (!fixListOpenFor(viewer, fixListModeNow())) return { success: false, error: "The fix list isn't switched on yet." };

    // An attendance item: who the day belongs to and who entered it. Nobody
    // marks their own day correct. A record that no longer exists can't be checked.
    let aboutUserIds: (string | null)[] | undefined;
    if (item.recordType === "Attendance") {
      const rec = await prisma.attendanceRecord.findUnique({
        where: { id: item.recordId },
        select: { markedById: true, employee: { select: { userId: true } } },
      });
      if (!rec) return { success: false, error: "This attendance day no longer exists. Please refresh the page." };
      aboutUserIds = [rec.employee?.userId ?? null, rec.markedById];
    }

    const decision = canDismissItem(viewer, { ...item, aboutUserIds });
    if (!decision.ok) return { success: false, error: decision.error };

    const now = new Date();
    // Only an item that is still open and not yet dismissed: a second click or a
    // run that just resolved it changes nothing.
    const res = await prisma.fixListItem.updateMany({
      where: { id: item.id, resolvedAt: null, dismissedAt: null },
      data: { dismissedAt: now, dismissedById: user.id, dismissReason: cleaned.reason },
    });
    if (res.count === 0) return { success: false, error: "This item just changed. Please refresh the page." };

    await logActivity({
      userId: user.id,
      action: "fix_list_marked_correct",
      entityType: "FixListItem",
      entityId: item.id,
      changes: {
        checkKey: item.checkKey,
        recordType: item.recordType,
        recordId: item.recordId,
        ownerUserId: item.ownerUserId,
        reason: cleaned.reason,
      },
    });

    revalidatePath("/fix-list");
    return { success: true };
  } catch (error) {
    console.error("[FIX_LIST_DISMISS]", error);
    return { success: false, error: "Something went wrong. Please try again." };
  }
}
