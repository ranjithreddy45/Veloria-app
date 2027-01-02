"use client";

// ============================================================
// Workqueue: the user's personal worklist. One joined strip of five numbers
// (open / overdue / due today / my leads / my bookings) and a task list that
// shows overdue work first with a red "Late by N days". Visual only; reads
// from getMyWorkqueue.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, ListChecks } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { ListSearch, ListToolbar, SectionCard } from "@/components/ui/list-card";
import { ViewTabs } from "@/components/ui/view-tabs";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { INDIA_TZ, istWallClock } from "@/lib/india-time";
import type { WorkqueueData, WorkqueueTask } from "@/actions/workqueue.actions";

const PRIORITY_HUE: Record<string, Hue> = { URGENT: "rose", HIGH: "amber", MEDIUM: "blue", LOW: "slate" };
const STATUS_HUE: Record<string, Hue> = { TODO: "slate", IN_PROGRESS: "blue", IN_REVIEW: "violet" };
const STATUS_LABEL: Record<string, string> = { TODO: "Not started", IN_PROGRESS: "In progress", IN_REVIEW: "In review" };

const DAY = 86_400_000;

function dueDisplay(due: string | null): { text: string; tone: "late" | "today" | "soon" | "none" } {
  if (!due) return { text: "No due date", tone: "none" };
  const d = new Date(due);
  // India's day for both, so the server and the browser agree.
  const now = istWallClock(new Date());
  const ist = istWallClock(d);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dueDay = new Date(ist.getFullYear(), ist.getMonth(), ist.getDate());
  const diffDays = Math.round((dueDay.getTime() - startToday.getTime()) / DAY);
  if (diffDays < 0) return { text: `Late by ${Math.abs(diffDays)} day${Math.abs(diffDays) === 1 ? "" : "s"}`, tone: "late" };
  if (diffDays === 0) return { text: "Due today", tone: "today" };
  if (diffDays === 1) return { text: "Due tomorrow", tone: "soon" };
  return { text: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: INDIA_TZ }), tone: "soon" };
}

type Show = "open" | "today" | "overdue";

export function Workqueue({ data, userName }: { data: WorkqueueData; userName: string }) {
  const router = useRouter();
  const { tasks, counts } = data;
  // The switch and the search box only narrow the open tasks already loaded.
  const [show, setShow] = React.useState<Show>("open");
  const [query, setQuery] = React.useState("");
  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      const tone = dueDisplay(t.dueDate).tone;
      if (show === "today" && tone !== "today") return false;
      if (show === "overdue" && tone !== "late") return false;
      if (!q) return true;
      return t.title.toLowerCase().includes(q) || (t.related ?? "").toLowerCase().includes(q);
    });
  }, [tasks, show, query]);

  return (
    <div className="space-y-5">
      {/* The five numbers, joined. Each opens its list: these are the page's
          shortcuts to all tasks, my leads and my bookings. */}
      <MetricStrip>
        <StatTile label="My open tasks" value={counts.open} sub="All tasks" href="/tasks" />
        <StatTile label="Overdue" value={counts.overdue} sub={counts.overdue > 0 ? "Needs attention" : "All clear"} />
        <StatTile label="Due today" value={counts.dueToday} sub="Finish before you leave" />
        <StatTile label="My leads" value={counts.leads} sub="Open my leads" href="/leads" />
        <StatTile label="My bookings" value={counts.bookings} sub="Open my bookings" href="/bookings" />
      </MetricStrip>

      <SectionCard
        title="Task list"
        flush
        action={
          <span className="text-[12.5px] text-muted-foreground">
            {counts.overdue > 0 ? `${counts.overdue} overdue · ` : ""}{counts.open} open
          </span>
        }
      >
          {tasks.length === 0 ? (
            <div className="border-t border-[color:var(--look-rule,var(--border))]">
              <EmptyState
                tone="success"
                icon={<ListChecks className="size-5" />}
                title="Nothing waiting"
                description={`No open tasks for you, ${userName}. New ones show up here as soon as they are given to you.`}
              />
            </div>
          ) : (
            <>
              <ListToolbar className="pt-0 sm:pt-0">
                <ViewTabs
                  variant="segment"
                  label="Which tasks"
                  value={show}
                  onValueChange={setShow}
                  options={[
                    { value: "open", label: "Open" },
                    { value: "today", label: "Today" },
                    { value: "overdue", label: "Overdue" },
                  ]}
                />
                <ListSearch
                  placeholder="Find task"
                  aria-label="Find task"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </ListToolbar>
              {shown.length === 0 ? (
                <div className="border-t border-[color:var(--look-rule,var(--border))]">
                  <EmptyState
                    className="py-10"
                    icon={<ListChecks className="size-5" />}
                    title={show === "overdue" ? "Nothing overdue" : show === "today" ? "Nothing due today" : "No task matches"}
                    description={query ? "Try another word, or clear the search." : "Choose Open to see every task you have."}
                  />
                </div>
              ) : (
                <>
                {/* Phone: one stacked row per task (name, what it belongs to, then
                    due date, status and priority), so nothing is cut off. */}
                <div className="border-t border-[color:var(--look-rule,var(--border))] sm:hidden">
                  {shown.map((t) => <TaskLine key={t.id} t={t} />)}
                </div>
                <div className="max-sm:hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Task</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Priority</TableHead>
                      <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((t) => <TaskRow key={t.id} t={t} onOpen={() => router.push(`/tasks/${t.id}`)} />)}
                  </TableBody>
                </Table>
                </div>
                </>
              )}
            </>
          )}
      </SectionCard>
    </div>
  );
}

const DUE_TONE = {
  late: "text-[13px] font-medium text-rose-600 dark:text-rose-400",
  today: "text-[13px] font-medium text-amber-600 dark:text-amber-400",
  soon: "text-[13px] text-muted-foreground",
  none: "text-[13px] text-muted-foreground",
} as const;

/** A task on a phone: the whole row opens it. */
function TaskLine({ t }: { t: WorkqueueTask }) {
  const due = dueDisplay(t.dueDate);
  return (
    <Link href={`/tasks/${t.id}`} aria-label={`Open task: ${t.title}`} className={LOOK_LINE}>
      <span className="min-w-0 flex-1">
        <span className={LOOK_ROW_NAME}>{t.title}</span>
        {t.related && <span className={LOOK_ROW_SUB}>{t.related}</span>}
        <span className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <span className={DUE_TONE[due.tone]}>{due.text}</span>
          <StatusPill label={STATUS_LABEL[t.status] ?? t.status} hue={STATUS_HUE[t.status] ?? "slate"} size="xs" />
          <StatusPill label={t.priority[0] + t.priority.slice(1).toLowerCase()} hue={PRIORITY_HUE[t.priority] ?? "slate"} size="xs" />
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-[#a09499]" />
    </Link>
  );
}

function TaskRow({ t, onOpen }: { t: WorkqueueTask; onOpen: () => void }) {
  const due = dueDisplay(t.dueDate);
  return (
    <TableRow
      className="cursor-pointer transition-premium hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Open task: ${t.title}`}
    >
      <TableCell>
        <RowTitle sub={t.related ?? undefined} className="lg:[&>span]:max-w-[440px]">{t.title}</RowTitle>
      </TableCell>
      <TableCell>
        <span className={DUE_TONE[due.tone]}>{due.text}</span>
      </TableCell>
      <TableCell><StatusPill label={STATUS_LABEL[t.status] ?? t.status} hue={STATUS_HUE[t.status] ?? "slate"} size="xs" /></TableCell>
      <TableCell><StatusPill label={t.priority[0] + t.priority.slice(1).toLowerCase()} hue={PRIORITY_HUE[t.priority] ?? "slate"} size="xs" /></TableCell>
      <TableRowChevron />
    </TableRow>
  );
}
