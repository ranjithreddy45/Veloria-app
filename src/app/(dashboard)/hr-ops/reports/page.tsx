import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, BarChart3, ChevronRight, FileText, IndianRupee } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { getSchedules, listReportRuns, listReports } from "@/actions/hr-ops-reports.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { NumbersTabs } from "../_components/numbers-tabs";
import { ScheduleEditor } from "./_components/schedule-editor";
import { Badge } from "@/components/ui/badge";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_CARD, LOOK_CARD_TITLE, LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "HR reports" };

// ============================================================
// HR reports (spec 11): a plain list of the reports this person may open,
// each with one line on what it shows and "Open". When each is sent
// (management) and what was sent (management and auditors) sit behind
// "Schedules" and "Sent so far". Each report is built for whoever opens it;
// a delivery is only a title and a link.
// ============================================================

const PERIOD: Record<string, string> = { DAY: "Daily", WEEK: "Weekly", MONTH: "Monthly" };
/** How often a report is read, as one of the design's pastel badges. */
const PERIOD_TONE: Record<string, "teal" | "blue" | "gold"> = { DAY: "teal", WEEK: "blue", MONTH: "gold" };

/** One line each, in plain words (the report's own purpose is the fallback). */
const PLAIN: Record<string, string> = {
  daily_activity: "What HR did today: tasks, daily checks, hiring and daily reports.",
  daily_pending_overdue: "What is open, late or waiting on a decision this morning.",
  weekly_hr_performance: "The week by person: tasks, daily checks, updates on time and daily reports.",
  weekly_recruitment: "Open positions, hiring steps, delays and where candidates get stuck.",
  monthly_hr_management: "The month for management: tasks, hiring, people, the monthly score and what needs attention.",
  recruitment_quality: "How good recent hires turned out (day 90, staying on, probation, their own view), by source and recruiter.",
  attrition: "Who left, resignations against headcount, and exit interviews.",
  department_manpower: "Headcount, joiners, exits and open positions by department.",
  hr_compliance: "Statutory filings, payroll inputs, joiner files, KRA closure and grievance closure, one by one.",
  task_delay_accountability: "Late tasks with the reason, time taken off the clock and who confirmed it; decisions that held work up.",
  repeated_process_exceptions: "Things that keep coming back: more time asked again and again, repeated reopens, missed checks and things to double-check. A request to look, not a finding.",
};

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
  if (!res.success) return <div className="space-y-6"><PageHeader title="HR reports" /><NumbersTabs current="reports" /><EmptyState tone="warning" title="Not available" description={res.error} /></div>;
  const { reports, canSeeRuns, canSeeCosts } = res.data;
  const [schedules, runs] = canSeeRuns ? await Promise.all([getSchedules(), listReportRuns()]) : [null, null];
  return (
    <div className="space-y-6">
      <PageHeader
        title="HR reports"
        description="Open an HR accountability report for a period, then download it as CSV or print it. Each report shows only what you may see."
        actions={canSeeCosts ? <Link href="/hr-ops/recruitment/costs" className={LOOK_BUTTON}><IndianRupee className="size-4" /> Hiring costs</Link> : undefined}
      />
      <NumbersTabs current="reports" />
      {reports.length === 0 ? (
        <EmptyState icon={<BarChart3 className="size-6" />} title="No reports for your role" description="Reports are for management, HR, recruiters, auditors and department heads." />
      ) : (
        <SectionCard
          flush
          title="Reports"
          action={
            <span className="text-[12.5px] text-muted-foreground">
              <span className="numeric font-semibold text-foreground">{reports.length}</span> {reports.length === 1 ? "report" : "reports"}
            </span>
          }
          bodyClassName="border-t border-[color:var(--look-rule,var(--border))]"
        >
          {reports.map((r) => (
            // Not <ListRow>: its second line is cut to one line, and these say what the report holds.
            <Link key={r.key} href={`/hr-ops/reports/${r.key}`} className={LOOK_LINE} aria-label={`Open ${r.title}`}>
              <IconTile tone="pink"><FileText /></IconTile>
              <span className="min-w-0 flex-1">
                <span className={LOOK_ROW_NAME}>{r.title}</span>
                <span className={LOOK_ROW_SUB}>{PLAIN[r.key] ?? r.purpose}</span>
              </span>
              <Badge variant={PERIOD_TONE[r.period] ?? "grey"} dot className="shrink-0">{PERIOD[r.period] ?? r.period}</Badge>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-[#a09499]" />
            </Link>
          ))}
        </SectionCard>
      )}

      {schedules?.success && (
        <details className={`group ${LOOK_CARD}`}>
          <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 rounded-[14px] px-[15px] py-3 hover:text-primary group-open:rounded-b-none sm:px-[22px] ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}><ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden /> Schedules</summary>
          <div className="space-y-2 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 sm:px-[22px]">
            <p className="text-detail text-muted-foreground">When each report goes out and to whom. What goes out is the report&apos;s title and a link; outside production, email is only logged.</p>
            {schedules.data.map((s) => (
              <ScheduleEditor key={s.id} canEdit={s.canEdit} s={{ id: s.id, title: s.title, frequency: s.frequency, time: s.time, weekday: s.weekday, monthDay: s.monthDay, workingDaysOnly: s.workingDaysOnly, recipientRoles: s.recipientRoles, recipientUserIds: s.recipientUserIds, channels: s.channels, active: s.active, next: s.next, audience: s.audience }} />
            ))}
          </div>
        </details>
      )}

      {runs?.success && (
        <details className={`group ${LOOK_CARD}`}>
          <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 rounded-[14px] px-[15px] py-3 hover:text-primary group-open:rounded-b-none sm:px-[22px] ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}><ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden /> Sent so far ({runs.data.length})</summary>
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            {runs.data.length === 0 ? (
              <p className="px-[15px] py-4 text-detail text-muted-foreground sm:px-[22px]">Nothing has been sent yet.</p>
            ) : (
              <ul className="divide-y divide-[color:var(--look-rule,var(--border))]">
                {runs.data.map((r) => (
                  <li key={r.id} className="flex flex-col gap-1 px-[15px] py-3 text-detail sm:flex-row sm:items-center sm:gap-3 sm:px-[22px]">
                    <div className="min-w-0 flex-1">
                      <Link className="font-medium hover:underline" href={`/hr-ops/reports/${r.reportKey}?range=${encodeURIComponent(`${r.rangeKind}:${r.rangeKey}`)}`}>{r.title}</Link>
                      <span className="text-muted-foreground"> · {r.rangeKey} · {fmtIst(r.runFor)} · to {r.recipientUserIds.length} {r.recipientUserIds.length === 1 ? "person" : "people"}{r.scheduleId ? "" : " · saved by hand"}</span>
                      {r.reconcileErrors.slice(0, 3).map((e) => <div key={e} className="text-meta text-muted-foreground">{e}</div>)}
                    </div>
                    <StatusPill label={r.status === "OK" ? "Figures add up" : "Figures don't add up"} hue={r.status === "OK" ? "emerald" : "red"} size="xs" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
