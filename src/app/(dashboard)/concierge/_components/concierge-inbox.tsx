"use client";

import * as React from "react";
import { ArrowLeft, Inbox, Loader2, MessagesSquare, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Face } from "@/components/ui/list-card";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cn } from "@/lib/utils";
import { ConciergeThreadView } from "@/components/customer-app/concierge-panel";
import {
  getConciergeAssignees,
  getConciergeThread,
  listConciergeThreads,
  type AssigneeOption,
  type InboxAssigneeFilter,
  type InboxCounts,
  type InboxStatusFilter,
  type InboxThreadDetail,
  type InboxThreadRow,
} from "@/actions/concierge-inbox.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { LOOK_CARD, LOOK_SEARCH } from "@/lib/ui/workspace-look";

// ============================================================
// Concierge inbox (client): conversation list with filters on the left, the
// shared ConciergeThreadView on the right. Refreshes every few seconds while
// the tab is visible; opening a conversation records the customer's messages
// as seen by the team.
// ============================================================

const IST = "Asia/Kolkata";
const rowTimeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const LIST_POLL_MS = 20_000;
const DETAIL_POLL_MS = 12_000;
const EMPTY_COUNTS: InboxCounts = { mineOpen: 0, unassignedOpen: 0, allOpen: 0, unreadConversations: 0 };

function writeUrl(next: { thread?: string | null; view?: InboxAssigneeFilter; status?: InboxStatusFilter }) {
  const params = new URLSearchParams(window.location.search);
  if (next.thread !== undefined) {
    if (next.thread) params.set("thread", next.thread);
    else params.delete("thread");
  }
  if (next.view) {
    if (next.view === "all") params.delete("view");
    else params.set("view", next.view);
  }
  if (next.status) {
    if (next.status === "OPEN") params.delete("status");
    else params.set("status", next.status.toLowerCase());
  }
  const qs = params.toString();
  window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
}

function ThreadRowButton({ t, selected, onSelect }: { t: InboxThreadRow; selected: boolean; onSelect: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(t.id)}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex w-full items-start gap-[11px] border-b border-[color:var(--look-rule,var(--border))] px-[15px] py-3.5 text-left outline-none transition-colors hover:bg-[color:var(--look-hover,transparent)] focus-visible:bg-accent sm:px-[18px]",
        selected && "bg-accent hover:bg-accent",
      )}
    >
      <Face name={t.contactName} seed={t.id} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="flex items-center justify-between gap-2">
          <span className={cn("truncate text-[13.7px] tracking-[-0.012em] text-foreground", t.unread > 0 ? "font-[680]" : "font-[620]")}>{t.contactName}</span>
          <span className="shrink-0 text-[11.5px] text-muted-foreground">{rowTimeFmt.format(new Date(t.lastMessageAt))}</span>
        </span>
        <span className="truncate text-[12px] text-muted-foreground">
          {t.bookingNumber ? `${t.bookingNumber} · ${t.eventName ?? "Booking"}` : "Enquiry · no booking yet"}
        </span>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/85">
            {t.lastMessage ? `${t.lastMessage.author === "STAFF" ? "Team: " : ""}${t.lastMessage.excerpt}` : "No messages yet"}
          </span>
          {t.unread > 0 && (
            <Badge className="h-5 min-w-5 justify-center rounded-full px-1.5 text-meta tabular-nums" aria-label={`${t.unread} unread`}>
              {t.unread}
            </Badge>
          )}
        </span>
        <span className="text-[11.5px] text-muted-foreground">
          {t.status === "CLOSED" ? "Resolved" : t.waitingOnTeam ? "Waiting on the team" : "Open"} · {t.assigneeName ?? "Unassigned"}
        </span>
      </span>
    </button>
  );
}

export function ConciergeInbox({
  initial,
  loadError,
  initialView,
  initialStatus,
  initialThreadId,
}: {
  initial: { threads: InboxThreadRow[]; counts: InboxCounts; canReply: boolean } | null;
  loadError: string | null;
  initialView: InboxAssigneeFilter;
  initialStatus: InboxStatusFilter;
  initialThreadId: string | null;
}) {
  const canReply = initial?.canReply ?? false;
  const [view, setView] = React.useState(initialView);
  const [status, setStatus] = React.useState(initialStatus);
  const [threads, setThreads] = React.useState<InboxThreadRow[]>(initial?.threads ?? []);
  const [counts, setCounts] = React.useState<InboxCounts>(initial?.counts ?? EMPTY_COUNTS);
  const [listError, setListError] = React.useState(loadError);
  // The inbox seeds its filters once and then runs on its own state. When the
  // server page comes back with a different filter (remembered filters put
  // back on arrival, or a link to another view followed while here), follow
  // it, so the tabs, the list and the address always agree. Toggling inside
  // the inbox does not re-render the server page, so it never lands here.
  const [seed, setSeed] = React.useState({ view: initialView, status: initialStatus });
  if (seed.view !== initialView || seed.status !== initialStatus) {
    setSeed({ view: initialView, status: initialStatus });
    setView(initialView);
    setStatus(initialStatus);
    setThreads(initial?.threads ?? []);
    setCounts(initial?.counts ?? EMPTY_COUNTS);
    setListError(loadError);
  }
  const [query, setQuery] = useRememberedState("concierge-inbox:query", "");
  const [selectedId, setSelectedId] = React.useState<string | null>(initialThreadId);
  const [detail, setDetail] = React.useState<InboxThreadDetail | null>(null);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const [assignees, setAssignees] = React.useState<AssigneeOption[] | null>(null);
  const selected = React.useRef<string | null>(initialThreadId);

  const loadList = React.useCallback(async (v: InboxAssigneeFilter, s: InboxStatusFilter) => {
    const res = await listConciergeThreads({ assignee: v, status: s });
    if (res.success) {
      setThreads(res.data.threads);
      setCounts(res.data.counts);
      setListError(null);
    } else {
      setListError(res.error);
    }
  }, []);

  const loadDetail = React.useCallback(async (id: string) => {
    const visible = document.visibilityState === "visible";
    const res = await getConciergeThread(id, { markRead: visible });
    if (selected.current !== id) return; // the user moved on to another conversation
    if (res.success) {
      setDetail(res.data);
      setDetailError(null);
      if (visible) setThreads((list) => list.map((row) => (row.id === id ? { ...row, unread: 0 } : row)));
    } else {
      setDetailError(res.error);
    }
  }, []);

  React.useEffect(() => {
    if (initialThreadId) void loadDetail(initialThreadId);
  }, [initialThreadId, loadDetail]);

  React.useEffect(() => {
    if (!canReply) return;
    let cancelled = false;
    // The selected thread adds its venue's Customer Relationship Manager.
    getConciergeAssignees(selectedId ? { threadId: selectedId } : undefined).then((res) => {
      if (!cancelled && res.success) setAssignees(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [canReply, selectedId]);

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadList(view, status);
    }, LIST_POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadList, view, status]);

  React.useEffect(() => {
    if (!selectedId) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void loadDetail(selectedId);
    };
    const timer = window.setInterval(refresh, DETAIL_POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selectedId, loadDetail]);

  function select(id: string) {
    if (id === selected.current) return;
    selected.current = id;
    setSelectedId(id);
    setDetail(null);
    setDetailError(null);
    writeUrl({ thread: id });
    void loadDetail(id);
  }

  function back() {
    selected.current = null;
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    writeUrl({ thread: null });
  }

  function changeView(v: InboxAssigneeFilter) {
    setView(v);
    writeUrl({ view: v });
    void loadList(v, status);
  }

  function changeStatus(s: InboxStatusFilter) {
    setStatus(s);
    writeUrl({ status: s });
    void loadList(view, s);
  }

  const onChanged = React.useCallback(async () => {
    const id = selected.current;
    await Promise.all([id ? loadDetail(id) : Promise.resolve(), loadList(view, status)]);
  }, [loadDetail, loadList, view, status]);

  const q = query.trim().toLowerCase();
  const shown = q
    ? threads.filter((t) =>
        [t.contactName, t.bookingNumber, t.eventName, t.assigneeName, t.lastMessage?.excerpt].some((v) => v?.toLowerCase().includes(q))
      )
    : threads;

  return (
    <div className="flex flex-col gap-3.5">
      {/* The two switches sit above the card, at its right end, as in the design. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
        {counts.unreadConversations > 0 && (
          <p className="text-[12.5px] text-muted-foreground md:mr-auto">
            {counts.unreadConversations} conversation{counts.unreadConversations === 1 ? "" : "s"} with customer messages nobody has opened
          </p>
        )}
        <SegmentedControl<InboxAssigneeFilter>
          ariaLabel="Whose conversations"
          size="sm"
          value={view}
          onChange={changeView}
          className="max-md:w-full"
          options={[
            { value: "all", label: `All · ${counts.allOpen}` },
            { value: "unassigned", label: `Unassigned · ${counts.unassignedOpen}` },
            { value: "mine", label: `Mine · ${counts.mineOpen}` },
          ]}
        />
        <SegmentedControl<InboxStatusFilter>
          ariaLabel="Conversation status"
          size="sm"
          value={status}
          onChange={changeStatus}
          className="max-md:w-full"
          options={[
            { value: "OPEN", label: "Open" },
            { value: "CLOSED", label: "Resolved" },
            { value: "ALL", label: "All" },
          ]}
        />
      </div>
    <div className={`grid h-[calc(100dvh-17rem)] min-h-[560px] overflow-hidden ${LOOK_CARD} md:grid-cols-[minmax(280px,340px)_1fr]`}>
      <aside className={cn("min-h-0 flex-col border-r border-[color:var(--look-rule,var(--border))]", selectedId ? "hidden md:flex" : "flex")}>
        <div className="border-b border-[color:var(--look-rule,var(--border))] p-[15px] sm:px-[18px]">
          {/* A plain text box (not type="search"): the browser test finds it as a textbox. */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find name, booking or message"
              aria-label="Search conversations"
              className={`text-base text-foreground ${LOOK_SEARCH}`}
            />
          </div>
        </div>
        {listError && <p className="border-b bg-destructive/10 px-3 py-2 text-xs text-destructive">{listError}</p>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <EmptyState
              icon={<Inbox className="size-6" />}
              title={q ? "No conversation matches" : "No conversations here"}
              description={
                q
                  ? "Check the spelling, or clear the search."
                  : "When a customer writes from the app, it shows up in this list."
              }
              className="py-12"
            />
          ) : (
            shown.map((t) => <ThreadRowButton key={t.id} t={t} selected={t.id === selectedId} onSelect={select} />)
          )}
        </div>
      </aside>

      <section className={cn("min-h-0 flex-col", selectedId ? "flex" : "hidden md:flex")}>
        {!selectedId ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              icon={<MessagesSquare className="size-6" />}
              title="No conversation open"
              description="Choose a conversation on the left to read it and reply."
            />
          </div>
        ) : detail ? (
          <ConciergeThreadView
            detail={detail}
            reach={detail.reach}
            canReply={canReply}
            assignees={canReply ? assignees : null}
            onChanged={onChanged}
            onBack={back}
            syncError={detailError}
          />
        ) : detailError ? (
          <div className="flex flex-col items-start gap-3 p-6 text-sm text-destructive">
            <Button variant="ghost" size="sm" onClick={back} className="md:hidden">
              <ArrowLeft className="size-4" /> Conversations
            </Button>
            {detailError}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Loading conversation…
          </div>
        )}
      </section>
    </div>
    </div>
  );
}
