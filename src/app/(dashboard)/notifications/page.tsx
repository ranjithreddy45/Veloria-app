import type { Metadata } from "next";
import { auth } from "@/../auth";
import { redirect } from "next/navigation";
import { getNotifications } from "@/actions/notification.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { NotificationList } from "./_components/notification-list";
import { getUnreadCount } from "@/actions/notification.actions";

export const metadata: Metadata = { title: "Notifications" };

// ============================================================
// Notifications Page (Server Component)
// ============================================================

export default async function NotificationsPage() {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/sign-in");
  }

  const [{ notifications, total }, unreadCount] = await Promise.all([
    getNotifications(session.user.id, { limit: 15 }),
    getUnreadCount(session.user.id),
  ]);

  return (
    <div className="space-y-6">
      {/* The count that used to be the description ("You have 12 notifications") is on the All tab. */}
      <PageHeader title="Notifications" help={<PageHelp id="notifications" />} />
      <NotificationList
        initialNotifications={notifications}
        userId={session.user.id}
        total={total}
        totalUnread={unreadCount}
      />
    </div>
  );
}
