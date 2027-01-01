// ============================================================
// Communications Inbox — unified, multi-channel global feed.
// Merges Communication + CallLog + WhatsApp + SMS + email-tracking
// events into one chronological timeline, with per-channel StatTiles
// and a channel filter. Read-only.
// ============================================================

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  getCommsTimeline,
  getCommsStats,
  type CommsChannel,
} from "@/actions/communications.actions";
import { PageHeader } from "@/components/layout/page-header";
import { ListBody, ListCard, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { LOOK_LINK } from "@/lib/ui/workspace-look";
import { ChannelFilter } from "./_components/channel-filter";
import { InboxPanes } from "./_components/inbox-panes";

// The words for a channel the feed is narrowed to (the empty state names it).
const CHANNEL_WORDS: Partial<Record<CommsChannel, string>> = {
  CALL: "call",
  EMAIL: "email",
  WHATSAPP: "WhatsApp",
  SMS: "SMS",
  NOTE: "note",
  MEETING: "meeting",
};

export const metadata = {
  title: "Communications Inbox",
};

const VALID_CHANNELS: CommsChannel[] = [
  "CALL",
  "EMAIL",
  "WHATSAPP",
  "SMS",
  "NOTE",
  "MEETING",
];

export default async function CommsInboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawChannel = (params.channel as string | undefined)?.toUpperCase();
  const channel =
    rawChannel && VALID_CHANNELS.includes(rawChannel as CommsChannel)
      ? (rawChannel as CommsChannel)
      : undefined;

  const [timelineResult, statsResult] = await Promise.all([
    getCommsTimeline({ channel, limit: 100 }),
    getCommsStats(),
  ]);

  const items = timelineResult.success ? timelineResult.data : [];
  const stats = statsResult.success
    ? statsResult.data
    : { call: 0, email: 0, whatsapp: 0, sms: 0, note: 0, meeting: 0, total: 0 };

  const denied =
    !timelineResult.success &&
    timelineResult.error === "Insufficient permissions";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inbox"
        description="Read calls, email, WhatsApp, SMS and notes in chronological order."
        actions={
          <Link href="/crm/calls" className={`min-h-10 ${LOOK_LINK}`}>
            Call log <ArrowRight className="size-4" aria-hidden />
          </Link>
        }
      />

      {denied ? (
        <SectionCard>
          <p className="py-8 text-center text-sm text-muted-foreground">
            You don&apos;t have permission to view communications.
          </p>
        </SectionCard>
      ) : (
        <>
          {/* One joined strip: this month's count for each channel. */}
          <MetricStrip className="sm:grid-flow-row sm:grid-cols-3 lg:grid-cols-6">
            <StatTile label="Total" value={stats.total} sub="this month" />
            <StatTile label="Calls" value={stats.call} sub="this month" />
            <StatTile label="Emails" value={stats.email} sub="this month" />
            <StatTile label="WhatsApp" value={stats.whatsapp} sub="this month" />
            <StatTile label="SMS" value={stats.sms} sub="this month" />
            <StatTile label="Notes" value={stats.note} sub="this month" />
          </MetricStrip>

          {/* One card: the channel switch, then who (left) and what (right). */}
          <ListCard>
            <div className="flex min-w-0 items-center justify-between gap-3 border-b border-[color:var(--look-rule,var(--border))] px-[10px] py-[10px] sm:px-[22px] sm:py-3.5">
              <h2 className="sr-only">Recent activity</h2>
              <ChannelFilter active={channel ?? ""} />
            </div>
            <ListBody className="border-t-0">
              <InboxPanes items={items} channelLabel={channel ? CHANNEL_WORDS[channel] : undefined} />
            </ListBody>
          </ListCard>
        </>
      )}
    </div>
  );
}
