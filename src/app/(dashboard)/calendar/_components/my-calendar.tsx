"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  CalendarClock,
  CalendarDays,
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

import { IconTile, SectionCard } from "@/components/ui/list-card";
import { Badge } from "@/components/ui/badge";
import { ViewTabs } from "@/components/ui/view-tabs";
import {
  LOOK_BUTTON,
  LOOK_CARD,
  LOOK_ROW_NAME,
  LOOK_ROW_SUB,
  LOOK_TOOL,
  type LookTone,
} from "@/lib/ui/workspace-look";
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
  /** The design's pastel family for the icon square at the start of the row. */
  tone: LookTone;
}

const TYPE_STYLES: Record<string, TypeStyle> = {
  FOLLOW_UP: { label: "Follow-up", icon: CalendarClock, tone: "blue" },
  CALL: { label: "Call", icon: Phone, tone: "teal" },
  MEETING: { label: "Meeting", icon: Users, tone: "purple" },
  SHOW_AROUND: { label: "Show-around", icon: MapPin, tone: "gold" },
  // The event day of a lead that has been won.
  EVENT: { label: "Event day", icon: PartyPopper, tone: "pink" },
  TASK: { label: "Task", icon: CheckSquare, tone: "grey" },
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

  // The soft second line: what kind of item, where, whose, and the event day.
  const noHall = fromLead && !task.hallName;
  const facts: React.ReactNode[] = [style.label];
  if (task.hallName) facts.push(task.hallName);
  if (showOwner && fromLead) facts.push(task.ownerName ?? "Unassigned");
  if (task.eventDayKey) facts.push(`Event ${format(dayKeyToDate(task.eventDayKey), "d MMM yyyy")}`);

  return (
    <div
      className={cn(
        "flex items-center gap-3 border-b border-[color:var(--look-rule,var(--border))] px-[15px] py-3 transition-colors last:border-b-0 sm:gap-[13px] sm:px-[22px] sm:py-[14px]",
        isDone ? "opacity-60" : "hover:bg-[color:var(--look-hover,transparent)]"
      )}
    >
      <IconTile tone={isDone ? "teal" : overdue ? "red" : style.tone} className="max-sm:hidden">
        {isDone ? <CheckCircle2 /> : <Icon />}
      </IconTile>

      {/* Main: the name over one soft line */}
      <div className="min-w-0 flex-1">
        <div className={cn(LOOK_ROW_NAME, "truncate", isDone && "text-muted-foreground line-through")} title={task.title}>
          {linkHref ? (
            <Link href={linkHref} className="outline-none hover:text-primary focus-visible:underline">
              {task.title}
            </Link>
          ) : (
            task.title
          )}
        </div>
        <div className={cn(LOOK_ROW_SUB, "flex flex-wrap gap-x-1.5")}>
          {facts.map((f, i) => (
            <span key={i}>
              {i > 0 && <span aria-hidden>· </span>}
              {f}
            </span>
          ))}
          {/* A lead row with no hall says so: that is the thing to ask on the call. */}
          {noHall && (
            <span className="font-medium text-amber-700 dark:text-amber-400">
              <span aria-hidden>· </span>Hall not chosen
            </span>
          )}
        </div>
      </div>

      {/* When, and where it stands */}
      <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2.5">
        {overdue && (
          <Badge variant="red" dot>
            Overdue
          </Badge>
        )}
        {isDone && (
          <Badge variant="teal" dot>
            Done
          </Badge>
        )}
        <span
          className={cn(
            "numeric whitespace-nowrap text-[13px] font-[650]",
            overdue ? "text-destructive" : task.untimed ? "font-medium text-muted-foreground" : "text-foreground"
          )}
        >
          {/* No time was chosen: a follow-up due by the end of the day, or an
              all-day event. Printing "6:00 PM" would look like someone chose it. */}
          {task.untimed ? (task.source === "LEAD_EVENT" ? "All day" : "Any time") : `${due.time} ${due.meridiem}`}
        </span>
      </div>

      {/* Action */}
      {linkHref && (
        <Link
          href={linkHref}
          aria-label={task.leadId ? "Open lead" : "Open enquiry"}
          className={`${LOOK_TOOL} max-sm:w-10 max-sm:px-0`}
        >
          <ExternalLink className="size-4" aria-hidden />
          <span className="hidden lg:inline">{task.leadId ? "Open lead" : "Open enquiry"}</span>
        </Link>
      )}
      {!isDone && !fromLead && (
        // Below `sm` the button is the check icon alone (aria-label carries
        // the meaning); the full label returns on wider screens.
        <button
          type="button"
          className={`${LOOK_TOOL} max-sm:w-10 max-sm:px-0 disabled:pointer-events-none disabled:opacity-50`}
          disabled={pending}
          onClick={markDone}
          aria-label="Mark done"
        >
          <Check className="size-4 text-success" aria-hidden />
          <span className="hidden sm:inline">
            {pending ? "Saving…" : "Mark done"}
          </span>
        </button>
      )}
    </div>
  );
}

// ============================================================
// The month stepper beside the page title
// ============================================================

function calendarHref(m: number, y: number, view: MyCalendarView, canSeeTeam: boolean): string {
  // "team" is the default for someone who can see the team, so only "mine" is spelled out.
  return `/calendar?month=${m}&year=${y}${canSeeTeam && view === "mine" ? "&view=mine" : ""}`;
}

export function CalendarMonthStepper({
  month,
  year,
  view,
  canSeeTeam,
}: {
  month: number; // 1-12
  year: number;
  view: MyCalendarView;
  canSeeTeam: boolean;
}) {
  const prev = { m: month === 1 ? 12 : month - 1, y: month === 1 ? year - 1 : year };
  const next = { m: month === 12 ? 1 : month + 1, y: month === 12 ? year + 1 : year };
  const nowIst = istMonthOf();
  const isCurrentMonth = nowIst.month === month && nowIst.year === year;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={calendarHref(prev.m, prev.y, view, canSeeTeam)} scroll={false} className={cn(LOOK_BUTTON, "w-10 justify-center px-0")} aria-label="Previous month">
        <ChevronLeft className="size-4" aria-hidden />
      </Link>
      <span className={cn(LOOK_BUTTON, "pointer-events-none min-w-[9.5rem] justify-center tabular-nums")}>
        <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
        {format(new Date(year, month - 1, 1), "MMMM yyyy")}
      </span>
      <Link href={calendarHref(next.m, next.y, view, canSeeTeam)} scroll={false} className={cn(LOOK_BUTTON, "w-10 justify-center px-0")} aria-label="Next month">
        <ChevronRight className="size-4" aria-hidden />
      </Link>
      {!isCurrentMonth && (
        <Link href={calendarHref(nowIst.month, nowIst.year, view, canSeeTeam)} scroll={false} className={LOOK_BUTTON}>
          Today
        </Link>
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

  const monthLabel = format(new Date(year, month - 1, 1), "MMMM yyyy");
  const nowIst = istMonthOf();
  const isCurrentMonth = nowIst.month === month && nowIst.year === year;
  const todayKey = istDayKey(new Date());
  const tomorrowKey = shiftDayKey(todayKey, 1);

  // One day picked from the week strip or the month grid narrows the agenda to
  // that day; nothing picked shows the whole month, as before.
  const [pickedDay, setPicked] = React.useState<string | null>(null);
  const pick = (key: string) => setPicked((was) => (was === key ? null : key));

  // What each day holds, for the dots: anything at all, and anything overdue.
  const dayMarks = React.useMemo(() => {
    const map = new Map<string, { count: number; overdue: boolean }>();
    for (const g of groups) {
      map.set(g.key, {
        count: g.items.length,
        overdue: g.items.some((t) => t.isOverdue && t.status !== "DONE" && isActionable(t)),
      });
    }
    return map;
  }, [groups]);

  const pad = (n: number) => String(n).padStart(2, "0");
  const firstKey = `${year}-${pad(month)}-01`;
  const daysInMonth = new Date(year, month, 0).getDate();
  // Monday-first: how many blank cells before the 1st.
  const lead = (dayKeyToDate(firstKey).getDay() + 6) % 7;
  const monthCells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${year}-${pad(month)}-${pad(i + 1)}`),
  ];
  const inMonth = (key: string) => key.slice(0, 7) === firstKey.slice(0, 7);
  // A day picked in another month (the month was changed since) no longer
  // counts: the new month opens whole, as it always did.
  const picked = pickedDay && inMonth(pickedDay) ? pickedDay : null;

  // This week (Monday to Sunday), shown only for the month we are in.
  const weekStart = shiftDayKey(todayKey, -((dayKeyToDate(todayKey).getDay() + 6) % 7));
  const weekKeys = Array.from({ length: 7 }, (_, i) => shiftDayKey(weekStart, i));

  const shownGroups = picked ? groups.filter((g) => g.key === picked) : groups;
  const agendaTitle = picked ? format(dayKeyToDate(picked), "EEEE d MMMM") : monthLabel;

  function go(m: number, y: number, v: MyCalendarView = view) {
    router.push(calendarHref(m, y, v, canSeeTeam), { scroll: false });
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Follow-ups that fell due before this month are not on this page. */}
      {isCurrentMonth && earlierOverdue > 0 && (
        <div className="rounded-[12px] border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-[13px]">
          <span className="font-semibold text-destructive">
            <span className="numeric">{earlierOverdue}</span> follow-up{earlierOverdue === 1 ? "" : "s"} overdue from before {monthLabel}.
          </span>{" "}
          <Link href="/leads/followups" className="font-medium underline">
            Open Follow-ups
          </Link>
        </div>
      )}
      {capped && (
        <div className="rounded-[12px] border border-border bg-muted/40 px-4 py-2.5 text-[13px] text-muted-foreground">
          This month has more follow-ups than one page lists; the first 500 are shown.{" "}
          <Link href="/leads/followups" className="font-medium underline">
            Open Follow-ups
          </Link>{" "}
          for the rest.
        </div>
      )}

      {/* This week, one tile a day. A day outside the month on screen has nothing loaded, so it cannot be picked. */}
      {isCurrentMonth && (
        <div role="group" aria-label="This week" className="grid grid-cols-7 gap-1.5 sm:gap-2.5">
          {weekKeys.map((key) => {
            const date = dayKeyToDate(key);
            const mark = dayMarks.get(key);
            const chosen = picked === key;
            const today = key === todayKey;
            const usable = inMonth(key);
            return (
              <button
                key={key}
                type="button"
                disabled={!usable}
                aria-pressed={chosen}
                aria-label={`${format(date, "EEEE d MMMM")}${mark ? `, ${mark.count} item${mark.count === 1 ? "" : "s"}` : ", nothing planned"}`}
                onClick={() => pick(key)}
                className={cn(
                  LOOK_CARD,
                  "grid min-h-[64px] content-center justify-items-center gap-0.5 px-1 py-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 sm:min-h-[78px]",
                  chosen
                    ? "border-primary bg-primary text-primary-foreground"
                    : cn("hover:border-primary/35 hover:bg-accent", today && "border-primary/45")
                )}
              >
                <span className={cn("text-[11.5px] font-medium", chosen ? "text-primary-foreground/80" : today ? "text-primary" : "text-muted-foreground")}>
                  {format(date, "EEE")}
                </span>
                <span className="numeric text-[17px] font-[680] leading-tight tracking-[-0.02em] sm:text-[19px]">{format(date, "d")}</span>
                <span
                  aria-hidden
                  className={cn(
                    "size-1 rounded-full",
                    !mark ? "bg-transparent" : chosen ? "bg-[#f5d5ab]" : mark.overdue ? "bg-destructive" : "bg-[#d99225]"
                  )}
                />
              </button>
            );
          })}
        </div>
      )}

      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        {/* The month at a glance: a dot on every day that holds something. */}
        <SectionCard
          title={monthLabel}
          action={
            picked ? (
              <button type="button" className={LOOK_TOOL} onClick={() => setPicked(null)}>
                Whole month
              </button>
            ) : undefined
          }
        >
          <div className="grid grid-cols-7 gap-1 text-center">
            {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
              <span key={d} className="pb-1 text-[11.5px] font-medium text-muted-foreground">
                {d}
              </span>
            ))}
            {monthCells.map((key, i) => {
              if (!key) return <span key={`blank-${i}`} aria-hidden />;
              const mark = dayMarks.get(key);
              const chosen = picked === key;
              const today = key === todayKey;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={chosen}
                  aria-label={`${format(dayKeyToDate(key), "EEEE d MMMM")}${mark ? `, ${mark.count} item${mark.count === 1 ? "" : "s"}` : ", nothing planned"}`}
                  onClick={() => pick(key)}
                  className={cn(
                    "numeric relative grid min-h-10 place-items-center rounded-[9px] text-[13px] font-[570] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    chosen
                      ? "bg-primary text-primary-foreground"
                      : mark
                        ? "bg-[#fff1d7] text-[#88510e] hover:bg-[#fde6bd] dark:bg-[#d99225]/20 dark:text-[#f0c987] dark:hover:bg-[#d99225]/30"
                        : "bg-muted/60 text-foreground hover:bg-muted",
                    today && !chosen && "ring-1 ring-inset ring-primary/60"
                  )}
                >
                  {Number(key.slice(8))}
                  {mark && (
                    <span
                      aria-hidden
                      className={cn(
                        "absolute bottom-1 size-1 rounded-full",
                        chosen ? "bg-[#f5d5ab]" : mark.overdue ? "bg-destructive" : "bg-current"
                      )}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-[12px] leading-snug text-muted-foreground">
            A dot marks a day with follow-ups, tasks or events; a red dot means something is overdue. Pick a day to see only that day.
          </p>
        </SectionCard>

        {/* The agenda: the picked day, or every day of the month. */}
        <SectionCard
          flush
          title={agendaTitle}
          action={
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
              <span className="text-[13px] text-muted-foreground">
                <span className="numeric font-semibold text-foreground">{pendingCount}</span> pending
              </span>
              {overdueCount > 0 && (
                <span className="text-[13px] font-semibold text-destructive">
                  <span className="numeric">{overdueCount}</span> overdue
                </span>
              )}
              {canSeeTeam && (
                <ViewTabs
                  variant="segment"
                  value={view}
                  onValueChange={(v) => go(month, year, v)}
                  options={[
                    { value: "team", label: "Whole team" },
                    { value: "mine", label: "Mine" },
                  ]}
                />
              )}
            </div>
          }
        >
          {shownGroups.length === 0 ? (
            picked ? (
              <EmptyState
                icon={<CalendarX2 className="size-6" />}
                title="Nothing on this day"
                description="No follow-up, task or event falls on this day. Pick another day, or go back to the whole month."
                action={
                  <button type="button" className={LOOK_TOOL} onClick={() => setPicked(null)}>
                    Show the whole month
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={<CalendarX2 className="size-6" />}
                title={view === "team" ? "Nothing on the team's calendar" : "Your calendar is clear"}
                description={`Nothing for ${monthLabel}. A follow-up set on a lead, a call or show-around you schedule, and the event day of a lead you win all land here.`}
              />
            )
          ) : (
            shownGroups.map((group) => {
              const key = group.key;
              const today = key === todayKey;
              return (
                <section key={key} className="border-t border-[color:var(--look-rule,var(--border))] first:border-t-0">
                  {/* The day: a faint band, as a table's heading row. Left out when one day is picked: the card's title says it. */}
                  {!picked && (
                    <div className="flex items-center justify-between gap-3 border-b border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] px-[15px] py-2 sm:px-[22px]">
                      <h2 className={`text-[12px] font-[650] ${today ? "text-primary" : "text-muted-foreground"}`}>
                        {dayHeading(key, todayKey, tomorrowKey)}
                      </h2>
                      <span className="numeric text-[12px] font-semibold text-muted-foreground">
                        {group.items.length}
                      </span>
                    </div>
                  )}
                  <div>
                    {group.items.map((t) => (
                      <TaskRow key={t.id} task={t} onDone={onDone} showOwner={view === "team"} />
                    ))}
                  </div>
                </section>
              );
            })
          )}
        </SectionCard>
      </div>
    </div>
  );
}
