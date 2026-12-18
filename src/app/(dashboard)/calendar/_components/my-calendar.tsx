"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  CalendarClock,
  Phone,
  Users,
  MapPin,
  CheckSquare,
  CheckCircle2,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  CalendarX2,
  PartyPopper,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { updateCrmTaskStatus } from "@/actions/crm-task.actions";
import { isActionable, type MyCalendarItem, type MyCalendarView } from "@/lib/crm/my-calendar";
import { dayKeyToDate, istClockLabel, istDayKey, istMonthOf, shiftDayKey } from "@/lib/crm/ist-month";
import { markAcqVisitDone } from "@/actions/acq-visit.actions";

// ============================================================
// Task-type visual config (icon + colour). Kept generous so an
// unknown / null taskType still renders sensibly as a generic task.
// ============================================================

interface TypeStyle {
  label: string;
  icon: LucideIcon;
  /** Badge classes (used for the coloured type chip). */
  badge: string;
  /** Left accent rail colour. */
  rail: string;
}

const TYPE_STYLES: Record<string, TypeStyle> = {
  FOLLOW_UP: {
    label: "Follow-up",
    icon: CalendarClock,
    badge: "bg-blue-500/12 text-blue-600 dark:text-blue-400 ring-1 ring-inset ring-blue-500/25",
    rail: "bg-blue-500",
  },
  CALL: {
    label: "Call",
    icon: Phone,
    badge: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25",
    rail: "bg-emerald-500",
  },
  MEETING: {
    label: "Meeting",
    icon: Users,
    badge: "bg-violet-500/12 text-violet-600 dark:text-violet-400 ring-1 ring-inset ring-violet-500/25",
    rail: "bg-violet-500",
  },
  SHOW_AROUND: {
    label: "Show-around",
    icon: MapPin,
    badge: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25",
    rail: "bg-amber-500",
  },
  // The event day of a lead that has been won.
  EVENT: {
    label: "Event day",
    icon: PartyPopper,
    badge: "bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-1 ring-inset ring-rose-500/25",
    rail: "bg-rose-500",
  },
  TASK: {
    label: "Task",
    icon: CheckSquare,
    badge: "bg-slate-500/12 text-slate-600 dark:text-slate-300 ring-1 ring-inset ring-slate-500/25",
    rail: "bg-slate-400",
  },
};

function styleFor(taskType: string | null): TypeStyle {
  return (taskType && TYPE_STYLES[taskType]) || TYPE_STYLES.TASK;
}

// ============================================================
// Day heading label
// ============================================================

// Days and times are India's, worked out the same way on the server and in the
// browser. (Reading them off the device clock made the server draw UTC days
// and times first, then the browser redraw them: a flash, and wrong on any
// device not set to India time.)
function dayHeading(key: string, todayKey: string, tomorrowKey: string): string {
  const date = dayKeyToDate(key);
  if (key === todayKey) return `Today · ${format(date, "EEE, d MMM")}`;
  if (key === tomorrowKey) return `Tomorrow · ${format(date, "EEE, d MMM")}`;
  return format(date, "EEEE, d MMM");
}

// ============================================================
// Single task row (client interactions: mark done)
// ============================================================

function TaskRow({
  task,
  onDone,
  showOwner,
}: {
  task: MyCalendarItem;
  onDone: (id: string) => void;
  /** Whole-team view: say whose lead each row is. */
  showOwner: boolean;
}) {
  const [pending, startTransition] = React.useTransition();
  const style = styleFor(task.taskType);
  const Icon = style.icon;
  const due = istClockLabel(task.dueDate);
  const isDone = task.status === "DONE";
  const overdue = task.isOverdue && !isDone;
  // A lead's follow-up or event day is not a Task: there is nothing to tick
  // off here. It moves when the rep logs the call or sets the next follow-up
  // on the lead, so the row opens the lead instead.
  const fromLead = task.source === "LEAD_FOLLOW_UP" || task.source === "LEAD_EVENT";

  const linkHref = task.leadId
    ? `/leads/${task.leadId}`
    : task.contactId
    ? `/contacts/${task.contactId}`
    : task.inquiryId
    ? `/inquiries`
    : null;

  function markDone() {
    startTransition(async () => {
      // A BD visit is an AcqSiteVisit, not a CRM Task — sending its id to
      // updateCrmTaskStatus would fail with "Task not found". `source` is set
      // only by listAcqVisitsForCalendar.
      const res =
        task.source === "BD_VISIT"
          ? await markAcqVisitDone(task.id)
          : await updateCrmTaskStatus(task.id, "DONE");
      if (res.success) {
        toast.success("Marked done");
        onDone(task.id);
      } else {
        toast.error(res.error || "Could not update task");
      }
    });
  }

  return (
    <div
      className={cn(
        "group relative flex items-start gap-3 overflow-hidden rounded-xl border border-border/60 bg-card p-3 pl-4 shadow-card transition-[box-shadow,background-color,border-color]",
        isDone ? "opacity-60" : "hover:border-border hover:bg-accent/30 hover:shadow-card-hover"
      )}
    >
      {/* Left accent rail */}
      <span
        className={cn(
          "absolute inset-y-0 left-0 w-1",
          isDone ? "bg-success" : overdue ? "bg-destructive" : style.rail
        )}
        aria-hidden
      />

      {/* Time column */}
      <div className="w-14 shrink-0 pt-0.5 text-right">
        {task.untimed ? (
          // No time was chosen: a follow-up due by the end of the day, or an
          // all-day event. Printing "6:00 PM" would look like someone chose it.
          <div className={cn("text-meta font-semibold uppercase", overdue ? "text-destructive" : "text-muted-foreground")}>
            {task.source === "LEAD_EVENT" ? "All day" : "Any time"}
          </div>
        ) : (
          <>
            <div
              className={cn(
                "numeric text-sm font-semibold",
                overdue ? "text-destructive" : "text-foreground"
              )}
            >
              {due.time}
            </div>
            <div className="text-meta font-medium uppercase text-muted-foreground">
              {due.meridiem}
            </div>
          </>
        )}
      </div>

      {/* Main */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-meta font-semibold",
              style.badge
            )}
          >
            <Icon className="size-3" />
            {style.label}
          </span>
          {overdue && (
            <span className="inline-flex items-center gap-1 rounded-full bg-destructive/12 px-2 py-0.5 text-meta font-semibold text-destructive ring-1 ring-inset ring-destructive/25">
              Overdue
            </span>
          )}
          {isDone && (
            <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-meta font-semibold text-success ring-1 ring-inset ring-success/25">
              <CheckCircle2 className="size-3" />
              Done
            </span>
          )}
          {showOwner && fromLead && (
            <span className="text-meta font-medium text-muted-foreground">
              {task.ownerName ?? "Unassigned"}
            </span>
          )}
        </div>
        <div
          className={cn(
            "mt-1 truncate text-sm font-medium",
            isDone && "line-through text-muted-foreground"
          )}
          title={task.title}
        >
          {task.title}
        </div>
        {/* Which hall, and for a follow-up, when the event is. A lead row with
            no hall says so: that is the thing to ask on the call. */}
        {(task.hallName || task.eventDayKey || (fromLead && !task.hallName)) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta text-muted-foreground">
            {task.hallName ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3" />
                {task.hallName}
              </span>
            ) : fromLead ? (
              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                <MapPin className="size-3" />
                Hall not chosen
              </span>
            ) : null}
            {task.eventDayKey && <span>Event {format(dayKeyToDate(task.eventDayKey), "d MMM yyyy")}</span>}
          </div>
        )}
        {linkHref && !fromLead && (
          <Link
            href={linkHref}
            className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            {task.leadId ? "Open lead" : "Open enquiry"}
            <ExternalLink className="size-3" />
          </Link>
        )}
      </div>

      {/* Action */}
      {fromLead && linkHref && (
        <Button asChild size="sm" variant="outline" className="shrink-0">
          <Link href={linkHref} aria-label="Open lead">
            <ExternalLink className="size-3.5 sm:mr-1" />
            <span className="hidden sm:inline">Open lead</span>
          </Link>
        </Button>
      )}
      {!isDone && !fromLead && (
        // The label costs ~65px of the ~155px left for the task title at 375px,
        // so below `sm` the button is the check icon alone (aria-label carries
        // the meaning); the full label returns on wider screens.
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          disabled={pending}
          onClick={markDone}
          aria-label="Mark done"
        >
          <Check className="size-3.5 sm:mr-1" />
          <span className="hidden sm:inline">
            {pending ? "Saving…" : "Mark done"}
          </span>
        </Button>
      )}
    </div>
  );
}

// ============================================================
// Main agenda
// ============================================================

export function MyCalendar({
  tasks: initialTasks,
  month,
  year,
  view,
  canSeeTeam,
  earlierOverdue,
  capped,
}: {
  tasks: MyCalendarItem[];
  month: number; // 1-12
  year: number;
  /** Whose lead follow-ups and events are listed. */
  view: MyCalendarView;
  /** Managers may switch to the whole team. */
  canSeeTeam: boolean;
  /** Open follow-ups that fell due before this month. */
  earlierOverdue: number;
  /** The month held more follow-ups than one page lists. */
  capped: boolean;
}) {
  const router = useRouter();
  // Local status overrides for optimistic "mark done" without a full reload.
  const [doneIds, setDoneIds] = React.useState<Set<string>>(new Set());

  const tasks = React.useMemo(
    () =>
      initialTasks.map((t) =>
        doneIds.has(t.id)
          ? { ...t, status: "DONE", isOverdue: false }
          : t
      ),
    [initialTasks, doneIds]
  );

  function onDone(id: string) {
    setDoneIds((prev) => new Set(prev).add(id));
  }

  // Group by calendar day (already sorted asc by the server).
  const groups = React.useMemo(() => {
    const map = new Map<string, { key: string; items: MyCalendarItem[] }>();
    for (const t of tasks) {
      const key = istDayKey(t.dueDate);
      if (!map.has(key)) map.set(key, { key, items: [] });
      map.get(key)!.items.push(t);
    }
    return Array.from(map.values());
  }, [tasks]);

  // An event day is a date, not a to-do, so it is in neither count.
  const pendingCount = tasks.filter((t) => t.status !== "DONE" && isActionable(t)).length;
  const overdueCount = tasks.filter((t) => t.isOverdue && t.status !== "DONE" && isActionable(t)).length;

  // Month navigation via URL query (server refetches the window).
  const prev = { m: month === 1 ? 12 : month - 1, y: month === 1 ? year - 1 : year };
  const next = { m: month === 12 ? 1 : month + 1, y: month === 12 ? year + 1 : year };
  const monthLabel = format(new Date(year, month - 1, 1), "MMMM yyyy");
  const nowIst = istMonthOf();
  const isCurrentMonth = nowIst.month === month && nowIst.year === year;
  const todayKey = istDayKey(new Date());
  const tomorrowKey = shiftDayKey(todayKey, 1);

  function go(m: number, y: number, v: MyCalendarView = view) {
    // "team" is the default for someone who can see the team, so only "mine" is spelled out.
    router.push(`/calendar?month=${m}&year=${y}${canSeeTeam && v === "mine" ? "&view=mine" : ""}`);
  }

  return (
    <div className="space-y-4">
      {/* Month toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 surface-glass rounded-2xl p-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => go(prev.m, prev.y)} aria-label="Previous month">
            <ChevronLeft className="size-4" />
          </Button>
          <div className="min-w-[9.5rem] text-center text-lede font-semibold tracking-[-0.01em] tabular-nums">
            {monthLabel}
          </div>
          <Button variant="outline" size="icon" onClick={() => go(next.m, next.y)} aria-label="Next month">
            <ChevronRight className="size-4" />
          </Button>
          {!isCurrentMonth && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-1"
              onClick={() => go(nowIst.month, nowIst.year)}
            >
              Today
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-body">
          {canSeeTeam && (
            <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
              {([
                { k: "team", label: "Whole team" },
                { k: "mine", label: "Mine" },
              ] as const).map((opt) => (
                <button
                  key={opt.k}
                  type="button"
                  onClick={() => go(month, year, opt.k)}
                  aria-pressed={view === opt.k}
                  className={cn(
                    "rounded-md px-3 py-1 font-medium transition-colors",
                    view === opt.k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <span className="text-muted-foreground">
            <span className="numeric font-semibold text-foreground">{pendingCount}</span> pending
          </span>
          {overdueCount > 0 && (
            <span className="font-semibold text-destructive">
              <span className="numeric">{overdueCount}</span> overdue
            </span>
          )}
        </div>
      </div>

      {/* Follow-ups that fell due before this month are not on this page. */}
      {isCurrentMonth && earlierOverdue > 0 && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-body">
          <span className="font-semibold text-destructive">
            <span className="numeric">{earlierOverdue}</span> follow-up{earlierOverdue === 1 ? "" : "s"} overdue from before {monthLabel}.
          </span>{" "}
          <Link href="/leads/followups" className="font-medium underline">
            Open Follow-ups
          </Link>
        </div>
      )}
      {capped && (
        <div className="rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-body text-muted-foreground">
          This month has more follow-ups than one page lists; the first 500 are shown.{" "}
          <Link href="/leads/followups" className="font-medium underline">
            Open Follow-ups
          </Link>{" "}
          for the rest.
        </div>
      )}

      {/* Agenda */}
      {groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/70 bg-card/50 shadow-card">
          <EmptyState
            icon={<CalendarX2 className="size-6" />}
            title={view === "team" ? "Nothing on the team's calendar" : "Your calendar is clear"}
            description={`Nothing for ${monthLabel}. A follow-up set on a lead, a call or show-around you schedule, and the event day of a lead you win all land here.`}
          />
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => {
            const key = group.key;
            const today = key === todayKey;
            return (
              <div key={key} className="space-y-2">
                <div className="flex items-center gap-2.5 px-1">
                  <h2
                    className={cn(
                      "text-body font-semibold uppercase tracking-[0.06em]",
                      today ? "text-primary" : "text-muted-foreground"
                    )}
                  >
                    {dayHeading(key, todayKey, tomorrowKey)}
                  </h2>
                  <span className="h-px flex-1 bg-border/60" />
                  <span className="numeric text-detail text-muted-foreground">
                    {group.items.length}
                  </span>
                </div>
                <div className="space-y-2">
                  {group.items.map((t) => (
                    <TaskRow key={t.id} task={t} onDone={onDone} showOwner={view === "team"} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
