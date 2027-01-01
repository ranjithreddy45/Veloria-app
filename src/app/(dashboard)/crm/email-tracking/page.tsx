import type { Metadata } from "next";
import { getTrackingStats, getTrackingEvents, getTopEngagedContacts } from "@/actions/email-tracking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { CARDS_IN_LOOK } from "@/app/(dashboard)/contacts/_components/page-look";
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

  return (
    <div className={`space-y-6 ${CARDS_IN_LOOK}`}>
      <PageHeader
        title="Email insights"
        description="Opens, clicks and engagement across the emails you send."
        help={<PageHelp id="email-insights" />}
      />

      <TrackingDashboard
        initialStats={stats}
        initialEvents={events}
        initialTopContacts={topContacts}
      />
    </div>
  );
}
