"use client";

import * as React from "react";
import {
  MailIcon,
  EyeIcon,
  MousePointerClickIcon,
  PercentIcon,
  TargetIcon,
  CalendarIcon,
  Loader2Icon,
} from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatTile } from "@/components/ui/stat-tile";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_LABEL } from "@/lib/ui/workspace-look";
import { Input } from "@/components/ui/input";
import { getTrackingStats, getTrackingEvents, getTopEngagedContacts } from "@/actions/email-tracking.actions";
import type { TrackingStats, TrackingEventRow, TopEngagedContact } from "@/schemas/email-tracking.schema";
import { TrackingEventsTable } from "./tracking-events-table";
import { ContactEngagementCard } from "./contact-engagement-card";

// ============================================================
// Tracking Dashboard Client Component
// ============================================================

interface TrackingDashboardProps {
  initialStats: TrackingStats | null;
  initialEvents: TrackingEventRow[];
  initialTopContacts: TopEngagedContact[];
}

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

  return (
    <div className="space-y-6">
      {/* Date range for the whole page */}
      <div className={`flex flex-wrap items-center gap-2 px-4 py-3 ${LOOK_CARD}`}>
        <CalendarIcon className="size-4 text-muted-foreground" aria-hidden />
        <span className={LOOK_LABEL}>Date range</span>
        <Input
          type="date"
          aria-label="From"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="h-10 w-[calc(50%-1.5rem)] rounded-[10px] sm:w-40"
        />
        <span className="text-[13px] text-muted-foreground">to</span>
        <Input
          type="date"
          aria-label="To"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="h-10 w-[calc(50%-1.5rem)] rounded-[10px] sm:w-40"
        />
        <button type="button" onClick={handleFilter} disabled={loading} className={LOOK_BUTTON_MAIN}>
          {loading && <Loader2Icon className="size-4 animate-spin" aria-hidden />}
          Apply
        </button>
        {(dateFrom || dateTo) && (
          <button type="button" onClick={handleClearFilter} disabled={loading} className={LOOK_BUTTON}>
            Clear
          </button>
        )}
      </div>

      {/* The five numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Emails tracked" value={stats?.totalTracked ?? 0} accent="blue" icon={<MailIcon className="size-4" />} sub="Sent with a tracking pixel" />
        <StatTile label="Total opens" value={stats?.totalOpens ?? 0} accent="emerald" icon={<EyeIcon className="size-4" />} sub="Open events recorded" />
        <StatTile label="Total clicks" value={stats?.totalClicks ?? 0} accent="indigo" icon={<MousePointerClickIcon className="size-4" />} sub="Link-click events recorded" />
        <StatTile label="Open rate" value={`${(stats?.openRate ?? 0).toFixed(1)}%`} accent="amber" icon={<PercentIcon className="size-4" />} sub="Opened ÷ tracked" />
        <StatTile label="Click rate" value={`${(stats?.clickRate ?? 0).toFixed(1)}%`} accent="rose" icon={<TargetIcon className="size-4" />} sub="Clicked ÷ tracked" />
      </div>

      {/* Two-Column Layout: Events + Top Contacts */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Recent Events — 2/3 width */}
        <div className="lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Recent events</CardTitle>
              <p className="text-xs text-muted-foreground">
                Opens and link clicks. A tracked email only appears here once the
                recipient opens it or clicks a link.
              </p>
            </CardHeader>
            <CardContent>
              {events.length === 0 && (stats?.totalTracked ?? 0) > 0 ? (
                <div className="py-10 text-center">
                  <EyeIcon className="text-muted-foreground/50 mx-auto mb-3 size-10" />
                  <p className="text-muted-foreground text-sm">
                    {stats?.totalTracked} email
                    {stats?.totalTracked === 1 ? "" : "s"} tracked ·{" "}
                    {stats?.totalOpens ?? 0} open
                    {(stats?.totalOpens ?? 0) === 1 ? "" : "s"} so far.
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    No opens or clicks recorded yet — events show up here as
                    recipients engage.
                  </p>
                </div>
              ) : (
                <TrackingEventsTable data={events} />
              )}
            </CardContent>
          </Card>
        </div>

        {/* Top Engaged Contacts — 1/3 width */}
        <div>
          <Card>
            <CardHeader>
              <CardTitle>Top engaged contacts</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {topContacts.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4 text-center">
                  No engagement data yet.
                </p>
              ) : (
                topContacts.map((contact) => (
                  <ContactEngagementCard
                    key={contact.contactId}
                    contact={contact}
                  />
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
