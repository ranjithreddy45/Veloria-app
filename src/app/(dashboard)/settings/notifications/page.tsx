import type { Metadata } from "next";
import { PageHelp } from "@/lib/page-help";
import { getNotificationPreferences } from "@/actions/notification-settings.actions";
import { NotificationSettings } from "./_components/notification-settings";

export const metadata: Metadata = { title: "My Notifications" };

// ============================================================
// Notification Settings Page
// ============================================================

export default async function NotificationSettingsPage() {
  const result = await getNotificationPreferences();

  const preferences = result.success ? result.data!.preferences : [];

  // The page title and its Discard / Save buttons are drawn by the client
  // component: the buttons follow what has been ticked.
  return (
    <NotificationSettings
      initialPreferences={preferences}
      help={<PageHelp id="notification-settings" />}
    />
  );
}
