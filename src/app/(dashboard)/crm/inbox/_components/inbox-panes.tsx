"use client";

// ============================================================
// InboxPanes — the inbox as two panes, from the feed the page already loaded.
//   left   who the feed is about: "All activity" first, then each customer in
//          the feed, newest first. A search box narrows the names.
//   right  the chosen entry's items, newest first: channel, time, direction,
//          status, the summary, who did it. A customer's pane has a button
//          that opens the contact (the full history lives there).
// On a phone the names become one row that scrolls sideways above the items.
// Nothing is fetched here; grouping is by the contact id on each feed item.
// ============================================================

import * as React from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  Inbox,
  Mail,
  MessageCircle,
  MessageSquare,
  Phone,
  SearchX,
  StickyNote,
} from "lucide-react";
import type { CommsChannel, CommsTimelineItem } from "@/actions/communications.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, IconTile, ListSearch } from "@/components/ui/list-card";
import { formatIstDate, formatIstTime } from "@/lib/crm/follow-up-time";
import { cn } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_ROW_NAME, LOOK_ROW_SUB, type LookTone } from "@/lib/ui/workspace-look";

const CHANNEL: Record<CommsChannel, { icon: React.ComponentType<{ className?: string }>; label: string; tone: LookTone }> = {
  CALL: { icon: Phone, label: "Call", tone: "blue" },
  EMAIL: { icon: Mail, label: "Email", tone: "purple" },
  WHATSAPP: { icon: MessageCircle, label: "WhatsApp", tone: "teal" },
  SMS: { icon: MessageSquare, label: "SMS", tone: "pink" },
  MEETING: { icon: CalendarClock, label: "Meeting", tone: "gold" },
  NOTE: { icon: StickyNote, label: "Note", tone: "grey" },
};

// Status → badge colour (best effort across the channels' own statuses).
function statusTone(status: string): LookTone {
  const s = status.toUpperCase();
  if (["DELIVERED", "READ", "COMPLETED"].includes(s)) return "teal";
  if (["SENT", "QUEUED", "EMAIL_OPEN", "LINK_CLICK"].includes(s)) return "blue";
  if (["FAILED", "WRONG_NUMBER", "BUSY"].includes(s)) return "red";
  if (["NO_ANSWER", "VOICEMAIL", "CALLBACK_REQUESTED"].includes(s)) return "gold";
  return "grey";
}

// "NO_ANSWER" → "No answer"
function statusLabel(status: string): string {
  const words = status.toLowerCase().split("_").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// India time, the same on the server and in the browser.
function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${formatIstDate(d)}, ${formatIstTime(d)}`;
}

const ALL = "__all__";

interface Person {
  id: string;
  name: string;
  items: CommsTimelineItem[];
}

const PANE = "lg:max-h-[min(72vh,760px)] lg:overflow-y-auto lg:overscroll-contain";
const RULE = "border-[color:var(--look-rule,var(--border))]";
// One name in the left pane: a full-width row on a laptop, a chip in the
// sideways row on a phone.
const PICK =
  "tap-exempt flex min-h-[52px] min-w-0 shrink-0 items-center gap-[11px] rounded-[10px] px-3 py-2 text-left outline-none transition-colors hover:bg-[color:var(--look-hover,transparent)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 max-lg:max-w-[230px] lg:w-full lg:rounded-none lg:border-t lg:px-[22px] lg:py-3.5 lg:first:border-t-0";

export function InboxPanes({
  items,
  channelLabel,
}: {
  items: CommsTimelineItem[];
  /** The channel the page is narrowed to ("Call"), for the empty state; empty for every channel. */
  channelLabel?: string;
}) {
  const [query, setQuery] = React.useState("");
  const [chosenId, setChosenId] = React.useState<string>(ALL);

  // Each customer in the feed, in feed order (so the newest comes first).
  const people = React.useMemo(() => {
    const byId = new Map<string, Person>();
    for (const item of items) {
      if (!item.contactId) continue;
      const found = byId.get(item.contactId);
      if (found) found.items.push(item);
      else byId.set(item.contactId, { id: item.contactId, name: item.contactName || "Unnamed contact", items: [item] });
    }
    return [...byId.values()];
  }, [items]);

  if (items.length === 0) {
    return channelLabel ? (
      <EmptyState
        icon={<Inbox />}
        title={`No ${channelLabel} activity`}
        description="Choose All to see every channel."
      />
    ) : (
      <EmptyState
        icon={<Inbox />}
        title="Nothing here yet"
        description="Calls, emails, WhatsApp, SMS and notes with customers are listed here as they happen."
      />
    );
  }

  const q = query.trim().toLowerCase();
  const shown = q ? people.filter((p) => p.name.toLowerCase().includes(q)) : people;
  const chosen = chosenId === ALL ? null : (people.find((p) => p.id === chosenId) ?? null);
  const rows = chosen ? chosen.items : items;
  const lastOf = (p: Person) => CHANNEL[p.items[0]!.channel]?.label ?? "Note";

  return (
    <div className="grid min-w-0 lg:grid-cols-[minmax(270px,340px)_minmax(0,1fr)]">
      {/* Who */}
      <div className={cn("min-w-0 border-b lg:border-b-0 lg:border-r", RULE, PANE)}>
        <div className="p-3 lg:px-[22px] lg:py-4">
          <ListSearch
            className="md:max-w-none"
            placeholder="Find conversation"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label="Conversations"
          className={cn(
            "flex gap-1 overflow-x-auto overscroll-x-contain px-3 pb-3 [scrollbar-width:none] lg:block lg:overflow-visible lg:border-t lg:p-0 [&::-webkit-scrollbar]:hidden",
            RULE,
          )}
        >
          <button
            type="button"
            aria-pressed={chosen === null}
            onClick={() => setChosenId(ALL)}
            className={cn(PICK, RULE, chosen === null && "bg-accent hover:bg-accent")}
          >
            <IconTile tone="pink" className="rounded-full">
              <Inbox />
            </IconTile>
            <span className="min-w-0">
              <span className={cn(LOOK_ROW_NAME, "truncate")}>All activity</span>
              <span className={cn(LOOK_ROW_SUB, "truncate")}>
                {items.length.toLocaleString("en-IN")} {items.length === 1 ? "item" : "items"}, newest first
              </span>
            </span>
          </button>
          {shown.map((p) => {
            const on = chosen?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => setChosenId(p.id)}
                className={cn(PICK, RULE, on && "bg-accent hover:bg-accent")}
              >
                <Face name={p.name} seed={p.id} />
                <span className="min-w-0">
                  <span className={cn(LOOK_ROW_NAME, "truncate")}>{p.name}</span>
                  <span className={cn(LOOK_ROW_SUB, "truncate")}>
                    {p.items.length.toLocaleString("en-IN")} {p.items.length === 1 ? "item" : "items"} · last: {lastOf(p)}
                  </span>
                </span>
              </button>
            );
          })}
          {q && shown.length === 0 && (
            <p className="flex min-h-[52px] items-center gap-2 px-3 text-[13px] text-muted-foreground lg:px-[22px] lg:py-4">
              <SearchX className="size-4 shrink-0" aria-hidden />
              No name matches &ldquo;{query.trim()}&rdquo;.
            </p>
          )}
        </div>
      </div>

      {/* What */}
      <div className={cn("min-w-0", PANE)}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[15px] pt-4 pb-1 sm:px-[22px] sm:pt-[18px]">
          <div className="flex min-w-0 items-center gap-[11px]">
            {chosen ? (
              <Face name={chosen.name} seed={chosen.id} />
            ) : (
              <IconTile tone="pink" className="rounded-full">
                <Inbox />
              </IconTile>
            )}
            <div className="min-w-0">
              <h2 className={cn(LOOK_ROW_NAME, "truncate")}>{chosen ? chosen.name : "All activity"}</h2>
              <p className={cn(LOOK_ROW_SUB, "truncate")}>
                {chosen
                  ? `${rows.length.toLocaleString("en-IN")} recent ${rows.length === 1 ? "item" : "items"}, newest first`
                  : `The latest ${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "item" : "items"}, newest first`}
              </p>
            </div>
          </div>
          {chosen && (
            <Link href={`/contacts/${chosen.id}`} className={LOOK_BUTTON}>
              Open contact
            </Link>
          )}
        </div>

        <ol className="px-[15px] pt-3 pb-4 sm:px-[22px] sm:pb-[22px]">
          {rows.map((item, i) => {
            const meta = CHANNEL[item.channel] ?? CHANNEL.NOTE;
            const Icon = meta.icon;
            const inbound = item.direction === "INBOUND";
            const last = i === rows.length - 1;
            return (
              <li key={item.id} className="relative flex gap-3 pb-5 last:pb-0">
                {/* The line that joins one step to the next. */}
                {!last && (
                  <span aria-hidden className="absolute left-[16.5px] top-[38px] bottom-1 w-px bg-[color:var(--look-rule,var(--border))]" />
                )}
                <IconTile tone={meta.tone} className="rounded-full">
                  <Icon />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-[13.7px] font-[620] leading-[1.4] tracking-[-0.012em] text-foreground">
                      {meta.label}
                      <span className="font-[460] text-muted-foreground"> · {when(item.at)}</span>
                    </p>
                    <span
                      className={cn(
                        "inline-flex items-center gap-0.5 text-[12px] font-medium",
                        inbound ? "text-emerald-700 dark:text-emerald-400" : "text-blue-700 dark:text-blue-400",
                      )}
                    >
                      {inbound ? <ArrowDownLeft className="size-3" aria-hidden /> : <ArrowUpRight className="size-3" aria-hidden />}
                      {inbound ? "In" : "Out"}
                      <span className="sr-only">bound</span>
                    </span>
                    {item.status && (
                      <Badge variant={statusTone(item.status)} dot>
                        {statusLabel(item.status)}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 break-words text-[13.5px] leading-[1.5] text-[color:var(--look-cell,inherit)]">{item.summary}</p>
                  {item.failureReason && (
                    <p className="mt-0.5 text-[12px] leading-snug text-red-700 dark:text-red-300">{item.failureReason}</p>
                  )}
                  {((!chosen && item.contactName) || item.actorName) && (
                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground">
                      {!chosen && item.contactName && (
                        <span>
                          with{" "}
                          {item.contactId ? (
                            <Link
                              href={`/contacts/${item.contactId}`}
                              className="relative font-semibold text-foreground underline-offset-4 before:absolute before:-inset-x-1 before:-inset-y-3 hover:text-primary hover:underline"
                            >
                              {item.contactName}
                            </Link>
                          ) : (
                            <span className="font-semibold text-foreground">{item.contactName}</span>
                          )}
                        </span>
                      )}
                      {item.actorName && (
                        <span>
                          {!chosen && item.contactName ? "· " : ""}by {item.actorName}
                        </span>
                      )}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
