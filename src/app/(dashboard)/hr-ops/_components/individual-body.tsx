import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import type { DashboardFilter, IndividualView, MetricKey, MetricValue } from "@/lib/hr-ops/dashboards";
import { CHECKLIST_STATUS_LABEL, HR_TASK_PRIORITY_HUE, HR_TASK_PRIORITY_LABEL, HR_TASK_STATUS_HUE, HR_TASK_STATUS_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import { RATING_LABEL } from "@/lib/hr-ops/scorecard";
import { refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { MetricGrid, MetricTable } from "./metric-tiles";
import { RefCount } from "./ref-cell";

// ============================================================
// One person's HR view (spec 10.4): their four main numbers, open tasks,
// today's daily checks and monthly score; a manager also sees their team.
// The same numbers as Team numbers, filtered to this person; every one opens
// its records. The other figures sit behind "Show all figures".
// ============================================================

const TOP: { key: MetricKey; meaning: string }[] = [
  { key: "tasks_overdue", meaning: "Past the deadline and not done." },
  { key: "tasks_due_today", meaning: "Tasks with today's deadline." },
  { key: "tasks_on_time_rate", meaning: "Of the tasks done, how many were on time." },
  { key: "tasks_awaiting_approval", meaning: "Sent for checking, or asking for more time." },
];

export function IndividualBody({ view, filter, crm }: { view: IndividualView; filter: DashboardFilter; crm?: CrmAccess }) {
  const personFilter: DashboardFilter = { ...filter, people: [view.subject.employeeId, ...(view.subject.userId ? [view.subject.userId] : [])] };
  const top = TOP.map((t) => view.metrics.find((m) => m.key === t.key)).filter((m): m is MetricValue => !!m);
  const topKeys = new Set(top.map((m) => m.key));
  const rest = view.metrics.filter((m) => !topKeys.has(m.key));
  const sc = view.scorecard;
  return (
    <div className="space-y-6">
      <MetricGrid metrics={top} filter={personFilter} meanings={Object.fromEntries(TOP.map((t) => [t.key, t.meaning]))} />
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Open tasks ({view.openTasks.length})</CardTitle>
          <CardDescription>Overdue first, then by deadline.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {view.openTasks.length === 0 && <p className="text-detail text-muted-foreground">No open tasks. All clear.</p>}
          {view.openTasks.map((t) => {
            const href = refLink(t.ref, crm) ?? `/hr-ops/tasks/${t.ref.id}`;
            return (
              <Link key={t.ref.id} href={href} className="flex flex-col gap-1 rounded-lg border px-3 py-2 text-detail hover:bg-muted/40 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
                <span className="font-medium">
                  {t.ref.label ?? "Task"}
                  <span className={t.overdue ? "font-normal text-red-700 dark:text-red-400" : "font-normal text-muted-foreground"}> — {t.overdue ? "overdue, was due " : "due "}{fmtIst(t.currentDueAt)}</span>
                </span>
                <span className="flex flex-wrap gap-1 sm:ml-auto">
                  <StatusPill label={HR_TASK_PRIORITY_LABEL[t.priority]} hue={HR_TASK_PRIORITY_HUE[t.priority]} size="xs" />
                  <StatusPill label={HR_TASK_STATUS_LABEL[t.status]} hue={HR_TASK_STATUS_HUE[t.status]} size="xs" />
                </span>
              </Link>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Today&apos;s daily checks ({view.checklistToday.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {view.checklistToday.length === 0 && <p className="text-detail text-muted-foreground">No daily checks due today.</p>}
          {view.checklistToday.map((c) => (
            <Link key={c.ref.id} href={refLink(c.ref, crm) ?? "/hr-ops/checklists"} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-detail hover:bg-muted/40">
              <span className="font-medium">{c.title}</span>
              <span className="text-muted-foreground">{CHECKLIST_STATUS_LABEL[c.status as keyof typeof CHECKLIST_STATUS_LABEL] ?? c.status} · due {fmtIst(c.dueAt)}</span>
            </Link>
          ))}
        </CardContent>
      </Card>
      {sc && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">Monthly score</CardTitle>
            <CardDescription>The score kept each month. It helps decisions; it never changes pay on its own.</CardDescription>
          </CardHeader>
          <CardContent className="text-detail">
            {sc.current ? (
              <Link className="hover:underline" href={`/hr-ops/scorecard?employee=${sc.employeeId}&month=${sc.current.periodKey}`}>
                {sc.current.periodKey}: {sc.current.score == null ? "no score yet" : `${sc.current.score} points`}
                {sc.current.rating ? ` · ${RATING_LABEL[sc.current.rating]}` : sc.current.shadow ? " · Trial month (not counted yet)" : ""}
              </Link>
            ) : (
              "No monthly score yet."
            )}
            {sc.previous && <span className="text-muted-foreground"> · month before: {sc.previous.score ?? "no score"}</span>}
          </CardContent>
        </Card>
      )}
      {view.team.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">My team</CardTitle>
            <CardDescription>Most overdue first. Tap a number to see the tasks or checks.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-lg border">
              {view.team.map((t) => (
                <li key={t.employeeId} className="grid gap-2 px-3 py-2 text-detail sm:grid-cols-[minmax(0,1fr)_repeat(3,8rem)] sm:items-start">
                  <Link className="font-medium hover:underline" href={`/hr-ops/people/${t.employeeId}`}>{t.label}</Link>
                  <span className="flex gap-1"><span className="text-muted-foreground">Open:</span> <RefCount refs={t.pending} open crm={crm} /></span>
                  <span className="flex gap-1"><span className="text-muted-foreground">Overdue:</span> <RefCount refs={t.overdue} open crm={crm} /></span>
                  <span className="flex gap-1"><span className="text-muted-foreground">Checks missed:</span> <RefCount refs={t.missedChecklist} open crm={crm} /></span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <MetricTable metrics={rest} filter={personFilter} />
    </div>
  );
}
