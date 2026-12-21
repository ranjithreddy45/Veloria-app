import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import type { DashboardFilter, IndividualView } from "@/lib/hr-ops/dashboards";
import { HR_TASK_PRIORITY_HUE, HR_TASK_PRIORITY_LABEL, HR_TASK_STATUS_HUE, HR_TASK_STATUS_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import { RATING_LABEL } from "@/lib/hr-ops/scorecard";
import { refLink } from "@/lib/hr-ops/scorecard-links";
import { MetricGrid } from "./metric-tiles";
import { RefCount } from "./ref-cell";

// ============================================================
// The individual view (spec 10.4): one person's own figures, open tasks,
// today's checklist and scorecard; a manager also sees their team. The same
// numbers as the dashboard, filtered to this person, and every one opens its
// records.
// ============================================================

export function IndividualBody({ view, filter }: { view: IndividualView; filter: DashboardFilter }) {
  return (
    <div className="space-y-6">
      <MetricGrid metrics={view.metrics} filter={{ ...filter, people: [view.subject.employeeId, ...(view.subject.userId ? [view.subject.userId] : [])] }} />
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Open tasks ({view.openTasks.length})</CardTitle>
          <CardDescription>Overdue first, then by deadline.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {view.openTasks.length === 0 && <p className="text-detail text-muted-foreground">No open tasks.</p>}
          {view.openTasks.map((t) => (
            <div key={t.ref.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-detail">
              <Link className="font-medium hover:underline" href={refLink(t.ref) ?? `/hr-ops/tasks/${t.ref.id}`}>{t.ref.label ?? "Task"}</Link>
              <StatusPill label={HR_TASK_PRIORITY_LABEL[t.priority]} hue={HR_TASK_PRIORITY_HUE[t.priority]} size="xs" />
              <StatusPill label={HR_TASK_STATUS_LABEL[t.status]} hue={HR_TASK_STATUS_HUE[t.status]} size="xs" />
              <span className={t.overdue ? "font-medium text-red-700 dark:text-red-400" : "text-muted-foreground"}>{t.overdue ? "Overdue · was due " : "Due "}{fmtIst(t.currentDueAt)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Today&apos;s checklist ({view.checklistToday.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {view.checklistToday.length === 0 && <p className="text-detail text-muted-foreground">No checklist items due today.</p>}
          {view.checklistToday.map((c) => (
            <div key={c.ref.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-detail">
              <Link className="font-medium hover:underline" href={refLink(c.ref) ?? "/hr-ops/checklists"}>{c.title}</Link>
              <span className="text-muted-foreground">{c.status.toLowerCase().replace(/_/g, " ")} · due {fmtIst(c.dueAt)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
      {view.scorecard && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">Scorecard</CardTitle>
            <CardDescription>The stored monthly scorecard (spec 8).</CardDescription>
          </CardHeader>
          <CardContent className="text-detail">
            {view.scorecard.current ? (
              <Link className="hover:underline" href={`/hr-ops/scorecard?employee=${view.scorecard.employeeId}&month=${view.scorecard.current.periodKey}`}>
                {view.scorecard.current.periodKey}: {view.scorecard.current.score ?? "no score"}
                {view.scorecard.current.rating ? ` · ${RATING_LABEL[view.scorecard.current.rating]}` : view.scorecard.current.shadow ? " · shadow month" : ""}
              </Link>
            ) : (
              "No snapshot yet."
            )}
            {view.scorecard.previous && <span className="text-muted-foreground"> · before: {view.scorecard.previous.periodKey} {view.scorecard.previous.score ?? "no score"}</span>}
          </CardContent>
        </Card>
      )}
      {view.team.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[640px] text-body">
            <caption className="px-3 pt-3 text-left text-copy font-medium">My team</caption>
            <thead className="border-b text-left text-meta text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Person</th>
                <th className="px-3 py-2 font-medium">Open tasks</th>
                <th className="px-3 py-2 font-medium">Overdue</th>
                <th className="px-3 py-2 font-medium">Checklist items missed</th>
              </tr>
            </thead>
            <tbody>
              {view.team.map((t) => (
                <tr key={t.employeeId} className="border-b align-top last:border-0">
                  <td className="px-3 py-2"><Link className="font-medium hover:underline" href={`/hr-ops/people/${t.employeeId}`}>{t.label}</Link></td>
                  <td className="px-3 py-2"><RefCount refs={t.pending} open /></td>
                  <td className="px-3 py-2"><RefCount refs={t.overdue} open /></td>
                  <td className="px-3 py-2"><RefCount refs={t.missedChecklist} open /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
