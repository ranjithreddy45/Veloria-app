"use client";

import Link from "next/link";

import { Face } from "@/components/ui/list-card";
import { Progress } from "@/components/ui/progress";
import { LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { INDIA_TZ } from "@/lib/india-time";
import type { TopEngagedContact } from "@/schemas/email-tracking.schema";

// ============================================================
// One contact in "Top engaged contacts": a row that opens the contact.
// ============================================================

interface ContactEngagementCardProps {
  contact: TopEngagedContact;
}

function timeAgo(dateStr: string | null): string {
  if (!dateStr) return "Never";
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    timeZone: INDIA_TZ,
  }).format(date);
}

export function ContactEngagementCard({ contact }: ContactEngagementCardProps) {
  // Engagement score percentage (normalized: max score is capped at 100 for display)
  const engagementPct = Math.min(100, contact.engagementScore * 5);
  const name = contact.contactName || "Unknown";

  return (
    <Link
      href={`/contacts/${contact.contactId}`}
      // A cell of the grid: a line under it and, beside another cell, a line on its right.
      className={cn(LOOK_LINE, "items-start border-t-0 border-b first:border-t-0 md:border-r")}
    >
      <Face name={name} seed={contact.contactId} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`${LOOK_ROW_NAME} min-w-0 truncate`}>{name}</span>
          <span className="shrink-0 text-[12px] text-muted-foreground" suppressHydrationWarning>
            {timeAgo(contact.lastEngagement)}
          </span>
        </span>
        <span className={`${LOOK_ROW_SUB} truncate`}>{contact.contactEmail || "No email"}</span>
        <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
          <span>
            <b className="font-[620] tabular-nums text-foreground">{contact.totalOpens}</b> {contact.totalOpens === 1 ? "open" : "opens"}
          </span>
          <span>
            <b className="font-[620] tabular-nums text-foreground">{contact.totalClicks}</b> {contact.totalClicks === 1 ? "click" : "clicks"}
          </span>
          <span>
            Score <b className="font-[620] tabular-nums text-foreground">{contact.engagementScore}</b>
          </span>
        </span>
        <Progress value={engagementPct} aria-label={`Engagement score ${contact.engagementScore}`} className="mt-2 h-1.5" />
      </span>
    </Link>
  );
}
