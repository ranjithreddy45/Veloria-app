// ============================================================
// Notification Helper — Fire-and-forget notification creation
// ============================================================
// Writes directly to DB via Prisma. Does NOT call revalidatePath
// so it is safe to use during SSR, inside cron jobs, webhooks,
// or any fire-and-forget context.

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type { NotificationType } from "@prisma/client";
import { sendPushToUser } from "@/lib/push/send";
import { bdCrmClosedTo, isBdCrmPath } from "@/lib/acq/rbac";

interface NotifyParams {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl?: string;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Mirror the in-app row to the user's push-subscribed devices. Runs only
 * after the DB write succeeded (so push never outruns the bell), is a no-op
 * when VAPID keys are missing, and never rejects.
 */
function pushMirror(params: NotifyParams): Promise<void> {
  return sendPushToUser(params.userId, {
    title: params.title,
    body: params.message,
    url: params.actionUrl || "/notifications",
  })
    .then(() => undefined)
    .catch((err) => {
      console.error("[PUSH_ERROR]", err);
    });
}

/**
 * Venue owners get no app notifications at all. Their portal shows counts
 * only, and nearly every notification names a customer, a lead or an amount —
 * so a stray assignment, mention or approval must never reach one. One small
 * lookup per notification is the price of not trusting every call site.
 */
async function deliverable(userId: string, actionUrl?: string): Promise<boolean> {
  try {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!u || u.role === "VENUE_OWNER") return false;
    // BD CRM for admins only: an alert that opens a BD page is not sent to
    // someone who would only reach "not authorized" (BD_CRM_ADMINS_ONLY).
    if (actionUrl && isBdCrmPath(actionUrl.split(/[?#]/)[0]!) && bdCrmClosedTo(u.role)) return false;
    return true;
  } catch {
    return true;
  }
}

function writeNotification(params: NotifyParams) {
  return prisma.notification.create({
    data: {
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      actionUrl: params.actionUrl || null,
      metadata: params.metadata ?? Prisma.JsonNull,
    },
  });
}

/**
 * Fire-and-forget notification. Writes directly to DB (no revalidatePath).
 * Errors are swallowed and logged so this never breaks the main flow.
 */
/**
 * Write the in-app entry only — same Venue-owner guard, NO push mirror — and
 * return its id, throwing on failure so a caller with its own retry (the HR-ops
 * outbox) can retry it. Returns null when the recipient may not get
 * notifications at all. Push is a separate channel there, under quiet hours.
 */
export async function writeInAppNotification(params: NotifyParams): Promise<string | null> {
  if (!(await deliverable(params.userId, params.actionUrl))) return null;
  const row = await writeNotification(params);
  return row.id;
}

export function notify(params: NotifyParams): void {
  void notifyAwait(params);
}

/**
 * Awaitable notification — same write, but returns the promise so callers in a
 * serverless context (cron/webhook) can await it before the function freezes,
 * instead of risking the fire-and-forget write being dropped.
 */
export function notifyAwait(params: NotifyParams): Promise<void> {
  return deliverable(params.userId, params.actionUrl)
    .then(async (ok) => {
      if (!ok) return;
      await writeNotification(params);
      // Awaited here on purpose: in a serverless cron/webhook a detached push
      // would be dropped when the function freezes. Each request is time-boxed.
      await pushMirror(params);
    })
    .catch((err) => {
      console.error("[NOTIFY_ERROR]", err);
    });
}

/**
 * Notify all admin/super_admin users (for system-wide events).
 * Requires a list of admin user IDs.
 */
export async function notifyAdmins(
  adminIds: string[],
  params: Omit<NotifyParams, "userId">
): Promise<void> {
  await Promise.all(
    adminIds.map((userId) => notifyAwait({ ...params, userId }))
  );
}
