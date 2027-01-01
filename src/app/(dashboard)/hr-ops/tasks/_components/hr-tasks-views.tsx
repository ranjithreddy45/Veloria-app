"use client";

// ============================================================
// The task list: three tappable numbers, then ONE list card holding the tabs
// "Mine · Team · Waiting to be checked · Done", search and filters, and the
// rows with one button each where the viewer can act. Rows stack on a phone,
// so nothing runs off the right edge at any width. Board, calendar and
// timeline sit behind a small "View" menu. Every row action was decided on the
// server (listHrTasks) and is re-checked by the action itself.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, ChevronRight, GanttChart, KanbanIcon, LayoutList, Loader2, SlidersHorizontal, X } from "lucide-react";
import { changeHrTaskStatus, type HrTaskRow } from "@/actions/hr-ops-task.actions";
import { KanbanBoard, type ColumnHue } from "@/components/ui/kanban-board";
import { StatusPill } from "@/components/shared/status-pill";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { ViewTabs } from "@/components/ui/view-tabs";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar, listToolClass } from "@/components/ui/list-card";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { HR_TASK_STATUSES, type HrTaskStatus } from "@/lib/hr-ops/task-machine";
import { HR_TASK_PRIORITY_HUE, HR_TASK_PRIORITY_LABEL, HR_TASK_STATUS_HUE, HR_TASK_STATUS_LABEL, WEEKDAY_SHORT } from "@/lib/hr-ops/labels";
import { cn } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_ROW_NAME } from "@/lib/ui/workspace-look";
import { ROW_STATUS_TAG, inSegment, isOpenRow, movedToast, type Segment } from "./task-words";

type View = "list" | "board" | "calendar" | "timeline";
type Quick = "overdue" | "today" | null;

const VIEWS: { value: View; label: string; icon: typeof LayoutList }[] = [
  { value: "list", label: "List", icon: LayoutList },
  { value: "board", label: "Board", icon: KanbanIcon },
  { value: "calendar", label: "Calendar", icon: CalendarDays },
  { value: "timeline", label: "Timeline", icon: GanttChart },
];

const BOARD_HUE: Partial<Record<HrTaskStatus, ColumnHue>> = {
  ASSIGNED: "slate", ACKNOWLEDGED: "cyan", IN_PROGRESS: "blue", AWAITING_INFO: "amber", BLOCKED: "orange",
  SUBMITTED: "violet", REOPENED: "pink", COMPLETED: "emerald",
};

const istDay = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);

const EMPTY: Record<Segment, { title: string; description: string; good: boolean }> = {
  mine: { title: "Nothing on your list 🎉", description: "No open tasks are assigned to you.", good: true },
  team: { title: "No open tasks for others", description: "Tasks you gave or can see for other people appear here.", good: true },
  check: { title: "Nothing waiting to be checked", description: "Finished tasks appear here once they are sent for checking.", good: true },
  done: { title: "Nothing finished yet", description: "Checked and cancelled tasks appear here.", good: false },
};

// A row's one button: the white bordered button with plum words (cn() lets the plum replace the button's own text colour).
const ROW_ACTION = cn(LOOK_BUTTON, "w-full text-primary sm:h-9 sm:w-auto");

const SEGMENT_TABS: { value: Segment; label: string }[] = [
  { value: "mine", label: "Mine" },
  { value: "team", label: "Team" },
  { value: "check", label: "Waiting to be checked" },
  { value: "done", label: "Done" },
];

interface Filters { status: string; priority: string; category: string; company: string; person: string }
const NO_FILTERS: Filters = { status: "ALL", priority: "ALL", category: "ALL", company: "ALL", person: "ALL" };

export function HrTasksViews({ rows, initialSegment }: { rows: HrTaskRow[]; initialSegment: Segment }) {
  const [view, setView] = useRememberedState<View>("hr-ops-tasks:view", "list", {
    accept: (v) => v === "list" || v === "board" || v === "calendar" || v === "timeline",
  });
  const [segment, setSegment] = React.useState<Segment>(initialSegment);
  const [quick, setQuick] = React.useState<Quick>(null);
  const [q, setQ] = React.useState("");
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);

  const open = rows.filter(isOpenRow);
  const counts = {
    overdue: open.filter((r) => r.overdue).length,
    today: open.filter((r) => r.dueToday).length,
    check: rows.filter((r) => r.status === "SUBMITTED").length,
  };

  const s = q.trim().toLowerCase();
  const activeFilters = Object.entries(filters).filter(([, v]) => v !== "ALL").length;
  const visible = rows
    .filter((r) => (quick === "overdue" ? r.overdue : quick === "today" ? r.dueToday : inSegment[segment](r)))
    .filter((r) => filters.status === "ALL" || r.status === filters.status)
    .filter((r) => filters.priority === "ALL" || r.priority === filters.priority)
    .filter((r) => filters.category === "ALL" || r.category === filters.category)
    .filter((r) => filters.company === "ALL" || r.company === filters.company)
    .filter((r) => filters.person === "ALL" || r.assigneeName === filters.person)
    .filter((r) => !s || r.title.toLowerCase().includes(s) || r.code.toLowerCase().includes(s) || r.assigneeName.toLowerCase().includes(s));
  // Finished work: most recent first. Open work stays soonest-due first (late on top), as the server sends it.
  const ordered = !quick && segment === "done" ? [...visible].sort((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt)) : visible;

  const tapTile = (t: "overdue" | "today" | "check") => {
    if (t === "check") { setQuick(null); setSegment("check"); return; }
    setQuick((cur) => (cur === t ? null : t));
  };
  const segmentCounts: Record<Segment, number> = {
    mine: rows.filter(inSegment.mine).length,
    team: rows.filter(inSegment.team).length,
    check: rows.filter(inSegment.check).length,
    done: rows.filter(inSegment.done).length,
  };
  const clearAll = () => { setQ(""); setFilters(NO_FILTERS); setQuick(null); };
  const ViewIcon = VIEWS.find((v) => v.value === view)?.icon ?? LayoutList;

  return (
    <div className="space-y-4">
      {/* The design's joined strip; each number still narrows the list when tapped. */}
      <MetricStrip className="grid-cols-3 max-sm:gap-y-0">
        <Tile active={quick === "overdue"} onClick={() => tapTile("overdue")} title="Overdue: past the deadline and not done">
          <StatTile label="Overdue" value={counts.overdue} sub="Past the deadline and not done" />
        </Tile>
        <Tile active={quick === "today"} onClick={() => tapTile("today")} title="Due today: the deadline is today">
          <StatTile label="Due today" value={counts.today} sub="The deadline is today" />
        </Tile>
        <Tile active={!quick && segment === "check"} onClick={() => tapTile("check")} title="Waiting to be checked: sent for checking, not checked yet">
          <StatTile label="Waiting to be checked" value={counts.check} sub="Sent for checking, not checked yet" />
        </Tile>
      </MetricStrip>

      <ListCard>
        <ListTabs
          label="Which tasks"
          end={
            // Laptop: the design's switch. Phone: the same choice sits in the "View" menu below.
            <ViewTabs className="max-lg:hidden" variant="segment" label="Show tasks as" value={view} onValueChange={setView} options={VIEWS.map((v) => ({ value: v.value, label: v.label, icon: v.icon }))} />
          }
        >
          {SEGMENT_TABS.map((t) => (
            <ListTab key={t.value} active={!quick && segment === t.value} count={segmentCounts[t.value]} onClick={() => { setQuick(null); setSegment(t.value); }}>
              {t.label}
            </ListTab>
          ))}
        </ListTabs>
        <ListToolbar
          end={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={listToolClass(view !== "list", "lg:hidden")} aria-label={`View: ${view}`}>
                  <ViewIcon className="size-4" aria-hidden /> View
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Show tasks as</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={view} onValueChange={(v) => setView(v as View)}>
                  {VIEWS.map((v) => (
                    <DropdownMenuRadioItem key={v.value} value={v.value} className="gap-2"><v.icon className="size-4" /> {v.label}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          }
        >
          <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search task, ID or person" aria-label="Search tasks" />
          <FiltersButton rows={rows} filters={filters} setFilters={setFilters} active={activeFilters} />
        </ListToolbar>

        {quick && (
          <div className="flex flex-wrap items-center gap-2 px-3 pb-3 text-[13px] sm:px-[22px]">
            <span className="inline-flex min-h-8 items-center rounded-lg bg-primary/10 px-3 font-semibold text-primary">
              {quick === "overdue" ? "Overdue" : "Due today"}: all open tasks you can see
            </span>
            <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setQuick(null)}><X className="size-4" aria-hidden /> Show my tabs again</button>
          </div>
        )}

        <ListBody>
          {ordered.length === 0 ? (
            s || activeFilters || quick ? (
              <EmptyState icon={<SlidersHorizontal className="size-6" />} title="Nothing matches" description="Try another search, or clear the filters." action={<button type="button" className={LOOK_BUTTON} onClick={clearAll}>Clear search and filters</button>} />
            ) : (
              <EmptyState tone={EMPTY[segment].good ? "success" : "neutral"} title={EMPTY[segment].title} description={EMPTY[segment].description} />
            )
          ) : view === "list" ? (
            <ul className="divide-y divide-[color:var(--look-rule,var(--border))]">{ordered.map((r) => <TaskRow key={r.id} r={r} />)}</ul>
          ) : view === "board" ? (
            <div className="p-3 sm:p-[22px]">
              <KanbanBoard
                columns={HR_TASK_STATUSES.filter((st) => st !== "CANCELLED").map((st) => ({ id: st, label: HR_TASK_STATUS_LABEL[st], hue: BOARD_HUE[st], items: ordered.filter((r) => r.status === st) }))}
                getKey={(r) => r.id}
                renderCard={(r) => <MiniCard r={r} />}
                emptyLabel="None"
              />
            </div>
          ) : view === "calendar" ? (
            <div className="p-3 sm:p-[22px]"><MonthGrid rows={ordered} /></div>
          ) : (
            <div className="p-3 sm:p-[22px]"><Timeline rows={ordered} /></div>
          )}
        </ListBody>
        {ordered.length > 0 && <ListFooter>{ordered.length.toLocaleString("en-IN")} task{ordered.length === 1 ? "" : "s"}</ListFooter>}
      </ListCard>
    </div>
  );
}

/** A StatTile that filters the list when tapped. */
function Tile({ active, onClick, title, children }: { active: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    // Below 420 px the three tiles share one row, so the meaning line moves into the title.
    <button type="button" onClick={onClick} aria-pressed={active} title={title} className={cn("block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 max-[419px]:[&_p]:hidden", active && "[&_[data-part=value]]:text-primary [&_[data-part=label]]:text-primary")}>
      {children}
    </button>
  );
}

function FiltersButton({ rows, filters, setFilters, active }: { rows: HrTaskRow[]; filters: Filters; setFilters: React.Dispatch<React.SetStateAction<Filters>>; active: number }) {
  const uniq = (xs: string[]) => Array.from(new Set(xs)).sort((a, b) => a.localeCompare(b));
  const categories = uniq(rows.map((r) => r.category));
  const companies = uniq(rows.map((r) => r.company));
  const people = uniq(rows.map((r) => r.assigneeName));
  const pick = (key: keyof Filters, label: string, items: { value: string; label: string }[]) => (
    <div className="space-y-1">
      <Label className="text-detail">{label}</Label>
      <Select value={filters[key]} onValueChange={(v) => setFilters((f) => ({ ...f, [key]: v }))}>
        <SelectTrigger size="sm" className="w-full" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">Any</SelectItem>
          {items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={listToolClass(active > 0)}>
          <SlidersHorizontal className="size-4" aria-hidden /> Filters{active ? ` (${active})` : ""}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3">
        {pick("status", "Status", HR_TASK_STATUSES.map((st) => ({ value: st, label: HR_TASK_STATUS_LABEL[st] })))}
        {pick("priority", "Priority", (["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((p) => ({ value: p, label: HR_TASK_PRIORITY_LABEL[p] })))}
        {categories.length > 1 && pick("category", "Category", categories.map((c) => ({ value: c, label: c })))}
        {companies.length > 1 && pick("company", "Company", companies.map((c) => ({ value: c, label: c })))}
        {people.length > 1 && pick("person", "Person", people.map((p) => ({ value: p, label: p })))}
        {active > 0 && <Button variant="ghost" size="sm" className="w-full" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
      </PopoverContent>
    </Popover>
  );
}

/** One row as one sentence: "File PF return — 3 days late · Critical", who, and the one button. */
function TaskRow({ r }: { r: HrTaskRow }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const href = `/hr-ops/tasks/${r.id}`;
  const showPriority = r.priority === "CRITICAL" || r.priority === "HIGH";
  const statusTag = ROW_STATUS_TAG.includes(r.status);

  async function act() {
    const to = r.action?.to;
    if (!to) return;
    setBusy(true);
    const res = await changeHrTaskStatus(r.id, { to, expectedStatus: r.status });
    setBusy(false);
    if (!res.success) { toast.error(res.error); return; }
    toast.success(movedToast(res.data.status));
    router.refresh();
  }

  // Moves that need nothing more happen right here; the rest open the task where the form is.
  const inline = r.action && (r.action.kind === "acknowledge" || r.action.kind === "start" || r.action.kind === "submit");
  const anchor = r.action?.kind === "explain" ? "#reason" : r.action?.kind === "addEvidence" ? "#proof" : "";

  return (
    <li className={cn("px-3 py-3.5 transition-colors hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]", r.overdue && "bg-destructive/[0.035] hover:bg-destructive/[0.06]")}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Face name={r.assigneeName} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className={cn(LOOK_ROW_NAME, "!font-normal")}>
              <Link href={href} className="font-[620] outline-none hover:text-primary focus-visible:underline">{r.title}</Link>
              <span className={cn(r.overdue ? "font-medium text-destructive" : "text-muted-foreground")}> — {r.dueWords}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-detail text-muted-foreground">
              <span>{r.isMine ? "You" : r.assigneeName}</span>
              {showPriority && <StatusPill label={HR_TASK_PRIORITY_LABEL[r.priority]} hue={HR_TASK_PRIORITY_HUE[r.priority]} size="xs" />}
              {statusTag && <StatusPill label={HR_TASK_STATUS_LABEL[r.status]} hue={HR_TASK_STATUS_HUE[r.status]} size="xs" />}
              {r.latestUpdate && <span className="min-w-0 max-w-full truncate sm:max-w-[28rem]">“{r.latestUpdate}”</span>}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:justify-end">
          {r.action ? (
            inline ? (
              <button type="button" className={ROW_ACTION} disabled={busy} onClick={act}>
                {busy && <Loader2 className="size-4 animate-spin" />} {r.action.label}
              </button>
            ) : (
              r.action.kind === "explain" ? (
                <Button asChild size="sm" className="h-10 w-full rounded-[10px] sm:h-9 sm:w-auto" variant="destructive">
                  <Link href={`${href}${anchor}`}>{r.action.label}</Link>
                </Button>
              ) : (
                <Link href={`${href}${anchor}`} className={ROW_ACTION}>{r.action.label}</Link>
              )
            )
          ) : (
            <Link href={href} className="hidden text-muted-foreground hover:text-foreground sm:block" aria-label={`Open ${r.title}`}><ChevronRight className="size-5" /></Link>
          )}
        </div>
      </div>
    </li>
  );
}

function MiniCard({ r }: { r: HrTaskRow }) {
  return (
    <Link href={`/hr-ops/tasks/${r.id}`} className="block rounded-[11px] border border-border bg-card p-3.5 text-[13px] shadow-[0_1px_2px_#34202808] outline-none transition hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring/60">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block truncate text-[12px] font-[520] text-primary">{r.category}</span>
          <span className={cn(LOOK_ROW_NAME, "mt-0.5")}>{r.title}</span>
        </span>
        {(r.priority === "CRITICAL" || r.priority === "HIGH") && <StatusPill label={HR_TASK_PRIORITY_LABEL[r.priority]} hue={HR_TASK_PRIORITY_HUE[r.priority]} size="xs" />}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[color:var(--look-rule,var(--border))] pt-2.5">
        <span className={cn("min-w-0 text-[12px]", r.overdue ? "font-medium text-destructive" : "text-muted-foreground")}>{r.dueWords}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          <Face name={r.assigneeName} className="size-[22px] text-[9.5px]" />
          <span className="max-w-[9rem] truncate">{r.isMine ? "You" : r.assigneeName}</span>
        </span>
      </div>
    </Link>
  );
}

/** Month grid of tasks by their current due date (IST). */
function MonthGrid({ rows }: { rows: HrTaskRow[] }) {
  const today = istDay(new Date().toISOString());
  const [month, setMonth] = React.useState(today.slice(0, 7));
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = first.getUTCDay();
  const byDay = new Map<string, HrTaskRow[]>();
  for (const r of rows) {
    const d = istDay(r.currentDueAt);
    if (d.startsWith(month)) byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <button type="button" className={listToolClass()} onClick={() => shift(-1)}>Previous</button>
        <span className="min-w-[140px] text-center text-copy font-semibold">{first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
        <button type="button" className={listToolClass()} onClick={() => shift(1)}>Next</button>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[560px] grid-cols-7 gap-px overflow-hidden rounded-[12px] border border-border bg-border text-detail">
          {WEEKDAY_SHORT.map((w) => <div key={w} className="bg-muted px-2 py-2 text-[12px] font-semibold text-muted-foreground">{w}</div>)}
          {cells.map((d, i) => (
            <div key={i} className={`min-h-[92px] bg-card p-1.5 ${d === today ? "ring-2 ring-inset ring-primary/50" : ""}`}>
              {d && <div className="mb-1 text-meta text-muted-foreground">{Number(d.slice(8))}</div>}
              {d && (byDay.get(d) ?? []).slice(0, 3).map((r) => (
                <Link key={r.id} href={`/hr-ops/tasks/${r.id}`} className={`mb-1 block truncate rounded px-1 py-0.5 hover:underline ${r.overdue ? "bg-destructive/10 text-destructive" : "bg-primary/10"}`} title={`${r.code} ${r.title}`}>
                  {r.overdue ? "Late · " : ""}{r.title}
                </Link>
              ))}
              {d && (byDay.get(d)?.length ?? 0) > 3 && <div className="text-meta text-muted-foreground">+{byDay.get(d)!.length - 3} more</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Tasks along a date axis: late first, then by due day. */
function Timeline({ rows }: { rows: HrTaskRow[] }) {
  const sorted = [...rows].sort((a, b) => a.currentDueAt.localeCompare(b.currentDueAt));
  const groups = new Map<string, HrTaskRow[]>();
  for (const r of sorted) {
    const key = r.overdue ? "Overdue" : istDay(r.currentDueAt);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return (
    <ol className="space-y-4 border-l pl-4">
      {[...groups.entries()].map(([day, list]) => (
        <li key={day}>
          <div className={`mb-1.5 text-detail font-semibold ${day === "Overdue" ? "text-destructive" : ""}`}>
            {day === "Overdue" ? "Overdue" : new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{list.map((r) => <MiniCard key={r.id} r={r} />)}</div>
        </li>
      ))}
    </ol>
  );
}
