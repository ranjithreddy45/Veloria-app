"use client";

import * as React from "react";
import { Loader2Icon, UsersIcon } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { Input } from "@/components/ui/input";
import { getTrackingStats, getTrackingEvents, getTopEngagedContacts } from "@/actions/email-tracking.actions";
import type { TrackingStats, TrackingEventRow, TopEngagedContact } from "@/schemas/email-tracking.schema";
import { TrackingEventsTable } from "./tracking-events-table";
import { ContactEngagementCard } from "./contact-engagement-card";

// ============================================================
// Email Insights (client): the title with the date range beside it, the five
// numbers as one joined strip, then the activity list (one card) and the most
// engaged contacts (owner's design, 1 Jan 2027).
// ============================================================

interface TrackingDashboardProps {
  initialStats: TrackingStats | null;
  initialEvents: TrackingEventRow[];
  initialTopContacts: TopEngagedContact[];
}

const DATE_FIELD = "h-10 w-[calc(50%-1.25rem)] min-w-0 sm:w-[150px]";

export function TrackingDashboard({
  initialStats,
  initialEvents,
  initialTopContacts,
}: TrackingDashboardProps) {
  const [stats, setStats] = React.useState<TrackingStats | null>(initialStats);
  const [events, setEvents] = React.useState<TrackingEventRow[]>(initialEvents);
  const [topContacts, setTopContacts] =
    React.useState<TopEngagedContact[]>(initialTopContacts);
  const [loading, setLoading] = React.useState(false);
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");

  const handleFilter = async () => {
    setLoading(true);
    try {
      const filters = {
        dateRange: {
          from: dateFrom || undefined,
          to: dateTo || undefined,
        },
      };

      const [statsRes, eventsRes, contactsRes] = await Promise.all([
        getTrackingStats(filters),
        getTrackingEvents(filters),
        getTopEngagedContacts(10),
      ]);

      if (statsRes.success) setStats(statsRes.data);
      if (eventsRes.success) setEvents(eventsRes.data);
      if (contactsRes.success) setTopContacts(contactsRes.data);
    } finally {
      setLoading(false);
    }
  };

  const handleClearFilter = async () => {
    setDateFrom("");
    setDateTo("");
    setLoading(true);
    try {
      const [statsRes, eventsRes, contactsRes] = await Promise.all([
        getTrackingStats(),
        getTrackingEvents(),
        getTopEngagedContacts(10),
      ]);

      if (statsRes.success) setStats(statsRes.data);
      if (eventsRes.success) setEvents(eventsRes.data);
      if (contactsRes.success) setTopContacts(contactsRes.data);
    } finally {
      setLoading(false);
    }
  };

  const tracked = stats?.totalTracked ?? 0;
  const opens = stats?.totalOpens ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Email Insights"
        description="Review opens and clicks by recipient, subject and date."
        help={<PageHelp id="email-insights" />}
      >
        {/* Date range for the whole page */}
        <div role="group" aria-label="Date range" className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
          <Input type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={DATE_FIELD} />
          <span className="text-[13px] text-muted-foreground">to</span>
          <Input type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={DATE_FIELD} />
          <button type="button" onClick={handleFilter} disabled={loading} className={LOOK_BUTTON}>
            {loading && <Loader2Icon className="size-4 animate-spin" aria-hidden />}
            Apply
          </button>
          {(dateFrom || dateTo) && (
            <button type="button" onClick={handleClearFilter} disabled={loading} className={LOOK_BUTTON}>
              Clear
            </button>
          )}
        </div>
      </PageHeader>

      {/* The five numbers */}
      <MetricStrip className="max-sm:[&>*:last-child]:col-span-2">
        <StatTile label="Emails tracked" value={tracked} sub="Sent with a tracking pixel" />
        <StatTile label="Total opens" value={opens} sub="Open events recorded" />
        <StatTile label="Total clicks" value={stats?.totalClicks ?? 0} sub="Link clicks recorded" />
        <StatTile label="Open rate" value={`${(stats?.openRate ?? 0).toFixed(1)}%`} sub="Opened ÷ tracked" />
        <StatTile label="Click rate" value={`${(stats?.clickRate ?? 0).toFixed(1)}%`} sub="Clicked ÷ tracked" />
      </MetricStrip>

      {/* Activity: the full width, so every column shows on a laptop */}
      <TrackingEventsTable
        data={events}
        emptyNote={
          tracked > 0
            ? `${tracked.toLocaleString("en-IN")} email${tracked === 1 ? "" : "s"} tracked, ${opens.toLocaleString("en-IN")} open${opens === 1 ? "" : "s"} so far. Opens and clicks show here as people read their email.`
            : "Send an email from a lead or from the inbox. It shows here once the person opens it or clicks a link."
        }
      />

      {/* The most engaged contacts: rows, two or three across on a wide window */}
      <SectionCard title="Top engaged contacts" flush className="min-w-0 overflow-hidden">
        {topContacts.length === 0 ? (
          <EmptyState
            icon={<UsersIcon />}
            title="No engagement yet"
            description="People who open or click your emails most are listed here."
            className="py-10"
          />
        ) : (
          <div className="-mb-px grid border-t border-[color:var(--look-rule,var(--border))] md:grid-cols-2 xl:grid-cols-3">
            {topContacts.map((contact) => (
              <ContactEngagementCard key={contact.contactId} contact={contact} />
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
