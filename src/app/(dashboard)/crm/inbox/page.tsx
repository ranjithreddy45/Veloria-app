// ============================================================
// Communications Inbox — unified, multi-channel global feed.
// Merges Communication + CallLog + WhatsApp + SMS + email-tracking
// events into one chronological timeline, with per-channel StatTiles
// and a channel filter. Read-only.
// ============================================================

import {
  getCommsTimeline,
  getCommsStats,
  type CommsChannel,
} from "@/actions/communications.actions";
import { PageHeader } from "@/components/layout/page-header";
import { ListBody, ListCard, SectionCard } from "@/components/ui/list-card";
import { StatTile } from "@/components/ui/stat-tile";
import { CommsTimeline } from "@/components/comms/comms-timeline";
import { ChannelFilter } from "./_components/channel-filter";
import {
  Phone,
  Mail,
  MessageCircle,
  MessageSquare,
  StickyNote,
  Inbox as InboxIcon,
} from "lucide-react";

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
        title="Communications inbox"
        description="Every customer touchpoint in one feed, newest first: calls, emails, WhatsApp, SMS and notes."
      />

      {denied ? (
        <SectionCard>
          <p className="py-8 text-center text-sm text-muted-foreground">
            You don&apos;t have permission to view communications.
          </p>
        </SectionCard>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <StatTile
              label="Total"
              value={stats.total}
              accent="indigo"
              icon={<InboxIcon className="size-4" />}
              sub="this month"
            />
            <StatTile
              label="Calls"
              value={stats.call}
              accent="cyan"
              icon={<Phone className="size-4" />}
              sub="this month"
            />
            <StatTile
              label="Emails"
              value={stats.email}
              accent="indigo"
              icon={<Mail className="size-4" />}
              sub="this month"
            />
            <StatTile
              label="WhatsApp"
              value={stats.whatsapp}
              accent="emerald"
              icon={<MessageCircle className="size-4" />}
              sub="this month"
            />
            <StatTile
              label="SMS"
              value={stats.sms}
              accent="gold"
              icon={<MessageSquare className="size-4" />}
              sub="this month"
            />
            <StatTile
              label="Notes"
              value={stats.note}
              accent="amber"
              icon={<StickyNote className="size-4" />}
              sub="this month"
            />
          </div>

          {/* One list card: the channel tabs, then the feed. */}
          <ListCard>
            <ChannelFilter active={channel ?? ""} />
            <ListBody className="py-4 md:border-t-0 md:px-5 md:py-5">
              <h2 className="sr-only">Recent activity</h2>
              <CommsTimeline items={items} showContact emptyHint="No communications match this filter." />
            </ListBody>
          </ListCard>
        </>
      )}
    </div>
  );
}
