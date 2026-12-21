import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, IndianRupee } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getSchedules, listReportRuns, listReports } from "@/actions/hr-ops-reports.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { ScheduleEditor } from "./_components/schedule-editor";

export const metadata: Metadata = { title: "HR reports" };

// ============================================================
// HR reports (spec 11): the reports this person may open, their schedules
// (management) and the run history (management and auditors). Each report
// is built for whoever opens it; a delivery is only a title and a link.
// ============================================================

const PERIOD: Record<string, string> = { DAY: "Daily", WEEK: "Weekly", MONTH: "Monthly" };

export default async function HrReportsPage() {
  if (!(await isHrOpsFlagOn("reports"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR reports" />
        <EmptyState icon={<BarChart3 className="size-6" />} title="Reports are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const res = await listReports();
  if (!res.success) return <div className="space-y-6"><PageHeader title="HR reports" /><EmptyState tone="warning" title="Not available" description={res.error} /></div>;
  const { reports, canSeeRuns, canSeeCosts } = res.data;
  const ctx = await getHrOpsContext();
  const canEdit = !!ctx && canAdministerHrOps(ctx.viewer);
  const [schedules, runs] = canSeeRuns ? await Promise.all([getSchedules(), listReportRuns()]) : [null, null];
  return (
    <div className="space-y-6">
      <PageHeader
        title="HR reports"
        description="Each report is built for you, with only what your role may see. Download any of them as CSV, or print."
        actions={canSeeCosts ? <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment/costs"><IndianRupee className="size-4" /> Recruitment costs</Link></Button> : undefined}
      />
      {reports.length === 0 ? (
        <EmptyState icon={<BarChart3 className="size-6" />} title="No reports for your role" description="Reports are for management, HR, recruiters, auditors and department heads." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {reports.map((r) => (
            <Link key={r.key} href={`/hr-ops/reports/${r.key}`} className="rounded-xl border bg-card p-4 hover:bg-muted/40">
              <div className="flex items-center gap-2">
                <span className="text-copy font-medium">{r.title}</span>
                <StatusPill label={PERIOD[r.period] ?? r.period} hue="indigo" size="xs" />
              </div>
              <p className="mt-1 text-detail text-muted-foreground">{r.purpose}</p>
            </Link>
          ))}
        </div>
      )}

      {schedules?.success && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">Schedules</CardTitle>
            <CardDescription>When each report is delivered and to whom. A delivery is the report&apos;s title and a link; email is only logged outside production.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {schedules.data.map((s) => (
              <ScheduleEditor key={s.id} canEdit={canEdit} s={{ id: s.id, title: s.title, frequency: s.frequency, time: s.time, weekday: s.weekday, monthDay: s.monthDay, workingDaysOnly: s.workingDaysOnly, recipientRoles: s.recipientRoles, recipientUserIds: s.recipientUserIds, channels: s.channels, active: s.active, next: s.next, audience: s.audience }} />
            ))}
          </CardContent>
        </Card>
      )}

      {runs?.success && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[720px] text-body">
            <caption className="px-3 pt-3 text-left text-copy font-medium">Run history (latest 60)</caption>
            <thead className="border-b text-left text-meta text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Report</th>
                <th className="px-3 py-2 font-medium">Period</th>
                <th className="px-3 py-2 font-medium">Run</th>
                <th className="px-3 py-2 font-medium">Result</th>
                <th className="px-3 py-2 font-medium">Sent to</th>
              </tr>
            </thead>
            <tbody>
              {runs.data.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">No runs yet.</td></tr>}
              {runs.data.map((r) => (
                <tr key={r.id} className="border-b align-top last:border-0">
                  <td className="px-3 py-2"><Link className="font-medium hover:underline" href={`/hr-ops/reports/${r.reportKey}?range=${encodeURIComponent(`${r.rangeKind}:${r.rangeKey}`)}`}>{r.title}</Link>{r.scheduleId ? "" : <span className="text-meta text-muted-foreground"> · saved by hand</span>}</td>
                  <td className="px-3 py-2">{r.rangeKey}</td>
                  <td className="px-3 py-2">{fmtIst(r.runFor)}</td>
                  <td className="px-3 py-2">
                    <StatusPill label={r.status === "OK" ? "Reconciled" : "Did not reconcile"} hue={r.status === "OK" ? "emerald" : "red"} size="xs" />
                    {r.reconcileErrors.slice(0, 3).map((e) => <div key={e} className="text-meta text-muted-foreground">{e}</div>)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{r.recipientUserIds.length} person(s)</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
