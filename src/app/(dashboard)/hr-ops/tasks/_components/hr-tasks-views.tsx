"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, GanttChart, KanbanIcon, LayoutList, Search } from "lucide-react";
import type { HrTaskRow } from "@/actions/hr-ops-task.actions";
import { ViewTabs } from "@/components/ui/view-tabs";
import { KanbanBoard, type ColumnHue } from "@/components/ui/kanban-board";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { HR_TASK_STATUSES, type HrTaskStatus } from "@/lib/hr-ops/task-machine";
import {
  HR_TASK_PRIORITY_HUE,
  HR_TASK_PRIORITY_LABEL,
  HR_TASK_STATUS_HUE,
  HR_TASK_STATUS_LABEL,
  WEEKDAY_SHORT,
  fmtIst,
} from "@/lib/hr-ops/labels";

type View = "list" | "board" | "calendar" | "timeline";

const BOARD_HUE: Partial<Record<HrTaskStatus, ColumnHue>> = {
  ASSIGNED: "slate", ACKNOWLEDGED: "cyan", IN_PROGRESS: "blue", AWAITING_INFO: "amber", BLOCKED: "orange",
  SUBMITTED: "violet", REOPENED: "pink", COMPLETED: "emerald",
};

const istDay = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);

function Due({ r }: { r: HrTaskRow }) {
  return (
    <div className="whitespace-nowrap">
      <span className={r.overdue ? "font-medium text-destructive" : undefined}>{fmtIst(r.currentDueAt)}</span>
      {r.overdue && <span className="ml-1.5 rounded bg-destructive/10 px-1.5 py-0.5 text-meta font-semibold text-destructive">Overdue</span>}
      {r.extensionCount > 0 && <div className="text-meta text-muted-foreground">Extended {r.extensionCount}× · was {fmtIst(r.originalDueAt)}</div>}
    </div>
  );
}

function Card({ r }: { r: HrTaskRow }) {
  return (
    <Link href={`/hr-ops/tasks/${r.id}`} className="block rounded-lg border bg-card p-3 text-body shadow-xs transition hover:border-primary/40">
      <div className="flex items-start justify-between gap-2">
        <span className="font-medium leading-snug">{r.title}</span>
        <StatusPill label={HR_TASK_PRIORITY_LABEL[r.priority]} hue={HR_TASK_PRIORITY_HUE[r.priority]} size="xs" />
      </div>
      <div className="mt-1 text-detail text-muted-foreground">{r.code} · {r.assigneeName}</div>
      <div className="mt-1.5 text-detail"><Due r={r} /></div>
    </Link>
  );
}

export function HrTasksViews({ rows, mine }: { rows: HrTaskRow[]; mine: boolean }) {
  const router = useRouter();
  const [view, setView] = useRememberedState<View>("hr-ops-tasks:view", "list", {
    accept: (v) => v === "list" || v === "board" || v === "calendar" || v === "timeline",
  });
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState<string>("OPEN");
  const [overdueOnly, setOverdueOnly] = React.useState(false);

  const visible = rows.filter((r) => {
    if (status === "OPEN" && (r.status === "COMPLETED" || r.status === "CANCELLED")) return false;
    if (status !== "OPEN" && status !== "ALL" && r.status !== status) return false;
    if (overdueOnly && !r.overdue) return false;
    const s = q.trim().toLowerCase();
    return !s || r.title.toLowerCase().includes(s) || r.code.toLowerCase().includes(s) || r.assigneeName.toLowerCase().includes(s);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <ViewTabs
          value={view}
          onValueChange={setView}
          options={[
            { value: "list", label: "List", icon: LayoutList },
            { value: "board", label: "Board", icon: KanbanIcon },
            { value: "calendar", label: "Calendar", icon: CalendarDays },
            { value: "timeline", label: "Timeline", icon: GanttChart },
          ]}
        />
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, ID or person" className="pl-8" aria-label="Search tasks" />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger size="sm" className="w-[190px]" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="OPEN">All open</SelectItem>
            <SelectItem value="ALL">Everything</SelectItem>
            {HR_TASK_STATUSES.map((s) => <SelectItem key={s} value={s}>{HR_TASK_STATUS_LABEL[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Switch id="overdue-only" checked={overdueOnly} onCheckedChange={setOverdueOnly} />
          <Label htmlFor="overdue-only" className="text-body">Overdue only</Label>
        </div>
        <Button variant={mine ? "default" : "outline"} size="sm" onClick={() => router.push(mine ? "/hr-ops/tasks" : "/hr-ops/tasks?mine=1")}>
          {mine ? "Showing my tasks" : "Only my tasks"}
        </Button>
      </div>

      {visible.length === 0 ? (
        <EmptyState title={rows.length === 0 ? "No tasks yet" : "Nothing matches these filters"} description={rows.length === 0 ? "Tasks assigned to you, or that you may see, appear here." : "Clear the search or pick another status."} />
      ) : view === "list" ? (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Task</TableHead>
                <TableHead>Assigned to</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Due</TableHead>
                <TableHead>Latest update</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => router.push(`/hr-ops/tasks/${r.id}`)}>
                  <TableCell className="max-w-[320px] whitespace-normal">
                    <Link href={`/hr-ops/tasks/${r.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{r.title}</Link>
                    <div className="text-detail text-muted-foreground">{r.code} · {r.category} · {r.company}</div>
                  </TableCell>
                  <TableCell className="text-body">{r.assigneeName}</TableCell>
                  <TableCell><StatusPill label={HR_TASK_PRIORITY_LABEL[r.priority]} hue={HR_TASK_PRIORITY_HUE[r.priority]} size="xs" /></TableCell>
                  <TableCell><StatusPill label={HR_TASK_STATUS_LABEL[r.status]} hue={HR_TASK_STATUS_HUE[r.status]} size="xs" /></TableCell>
                  <TableCell className="text-detail"><Due r={r} /></TableCell>
                  <TableCell className="max-w-[260px] truncate text-detail text-muted-foreground">{r.latestUpdate ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : view === "board" ? (
        <KanbanBoard
          columns={HR_TASK_STATUSES.filter((s) => s !== "CANCELLED").map((s) => ({ id: s, label: HR_TASK_STATUS_LABEL[s], hue: BOARD_HUE[s], items: visible.filter((r) => r.status === s) }))}
          getKey={(r) => r.id}
          renderCard={(r) => <Card r={r} />}
          emptyLabel="None"
        />
      ) : view === "calendar" ? (
        <MonthGrid rows={visible} />
      ) : (
        <Timeline rows={visible} />
      )}
    </div>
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
        <Button variant="outline" size="sm" onClick={() => shift(-1)}>Previous</Button>
        <span className="min-w-[140px] text-center text-copy font-semibold">{first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
        <Button variant="outline" size="sm" onClick={() => shift(1)}>Next</Button>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border bg-border text-detail">
        {WEEKDAY_SHORT.map((w) => <div key={w} className="bg-muted/60 px-2 py-1.5 font-medium">{w}</div>)}
        {cells.map((d, i) => (
          <div key={i} className={`min-h-[92px] bg-card p-1.5 ${d === today ? "ring-2 ring-inset ring-primary/50" : ""}`}>
            {d && <div className="mb-1 text-meta text-muted-foreground">{Number(d.slice(8))}</div>}
            {d && (byDay.get(d) ?? []).slice(0, 3).map((r) => (
              <Link key={r.id} href={`/hr-ops/tasks/${r.id}`} className={`mb-1 block truncate rounded px-1 py-0.5 hover:underline ${r.overdue ? "bg-destructive/10 text-destructive" : "bg-primary/10"}`} title={`${r.code} ${r.title}`}>
                {r.overdue ? "Overdue · " : ""}{r.title}
              </Link>
            ))}
            {d && (byDay.get(d)?.length ?? 0) > 3 && <div className="text-meta text-muted-foreground">+{byDay.get(d)!.length - 3} more</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tasks along a date axis: overdue first, then by due day. Each row runs from assignment to deadline. */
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
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{list.map((r) => <Card key={r.id} r={r} />)}</div>
        </li>
      ))}
    </ol>
  );
}
