"use client";

import * as React from "react";
import {
  ArrowLeftRight,
  CalendarCheck,
  CirclePlus,
  FileText,
  History,
  Mail,
  MessageCircle,
  Phone,
  StickyNote,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { HISTORY_SINCE_LABEL, type TimelineEvent, type TimelineKind } from "@/lib/crm/lead-timeline";

const ICON: Record<TimelineKind, LucideIcon> = {
  created: CirclePlus,
  call: Phone,
  whatsapp: MessageCircle,
  email: Mail,
  note: StickyNote,
  status: ArrowLeftRight,
  owner: UserRound,
  visit: CalendarCheck,
  quote: FileText,
  other: History,
};

const FIRST = 12;

/** Everything that happened on this lead, newest first. Nothing here can be edited or removed. */
export function LeadTimelineCard({ events }: { events: TimelineEvent[] | null }) {
  const [all, setAll] = React.useState(false);
  const shown = all ? events : events?.slice(0, FIRST);
  return (
    <Card id="lead-timeline" className="scroll-mt-24">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="size-4 text-primary" aria-hidden />
          Timeline
          {events && <span className="text-detail font-normal tabular-nums text-muted-foreground">{events.length}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!events ? (
          <p className="text-body text-muted-foreground">The timeline could not be loaded. Refresh the page to try again.</p>
        ) : (
          <>
            <ol className="space-y-3">
              {shown?.map((e) => {
                const Icon = ICON[e.kind];
                return (
                  <li key={e.id} className="flex gap-3">
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-body font-medium">{e.title}</p>
                      {e.detail && <p className="line-clamp-3 whitespace-pre-wrap break-words text-body text-foreground/80">{e.detail}</p>}
                      <p className="text-detail text-muted-foreground">
                        {e.who ? `${e.who} · ` : ""}
                        <time dateTime={new Date(e.at).toISOString()}>{formatFollowUp(e.at)}</time>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {events.length > FIRST && (
              <Button variant="outline" size="sm" className="h-9 w-full" onClick={() => setAll(!all)} aria-expanded={all}>
                {all ? "Show fewer" : `Show all ${events.length}`}
              </Button>
            )}
            <p className="text-detail text-muted-foreground">
              Status and owner changes are recorded in full from {HISTORY_SINCE_LABEL}. Entries can&rsquo;t be changed or deleted.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
