import type { Metadata } from "next";
import { getTrackingStats, getTrackingEvents, getTopEngagedContacts } from "@/actions/email-tracking.actions";
import { TrackingDashboard } from "./_components/tracking-dashboard";

export const metadata: Metadata = { title: "Email Insights" };

// ============================================================
// Email Tracking Dashboard Page (Server Component)
// ============================================================

export default async function EmailTrackingPage() {
  const [statsResult, eventsResult, topContactsResult] = await Promise.all([
    getTrackingStats(),
    getTrackingEvents(),
    getTopEngagedContacts(10),
  ]);

  const stats = statsResult.success ? statsResult.data : null;
  const events = eventsResult.success ? eventsResult.data : [];
  const topContacts = topContactsResult.success ? topContactsResult.data : [];

  // The page heading is drawn by the client part: its date range sits beside the title.
  return (
    <TrackingDashboard
      initialStats={stats}
      initialEvents={events}
      initialTopContacts={topContacts}
    />
  );
}
