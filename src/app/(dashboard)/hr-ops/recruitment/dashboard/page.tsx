import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { getRecruitmentDashboard, listSavedViews } from "@/actions/hr-ops-dashboard.actions";
import { filterQuery } from "@/lib/hr-ops/dashboard-query";
import { fmtIst } from "@/lib/hr-ops/labels";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { DashboardLinks } from "../../_components/dashboard-links";
import { FilterBar } from "../../_components/filter-bar";
import { MetricGrid, MetricTable } from "../../_components/metric-tiles";
import { RefCount } from "../../_components/ref-cell";
import { SavedViews } from "../../_components/saved-views";

export const metadata: Metadata = { title: "Recruitment dashboard" };

// ============================================================
// The recruitment dashboard (spec 10.2): open positions and their deadlines,
// the funnel for the period, performance by source, delays and stuck
// candidates. Cost per hire shows only to management, the HR head and
// auditors. Every number opens its records; a department head sees the
// counts for their department but not the candidate lists (D151).
// ============================================================

export default async function RecruitmentDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Recruitment dashboard" />
        <EmptyState icon={<Briefcase className="size-6" />} title="Dashboards are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const sp = await searchParams;
  const res = await getRecruitmentDashboard(sp);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Recruitment dashboard" actions={<DashboardLinks current="/hr-ops/recruitment/dashboard" />} />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { model, options } = res.data;
  const f = model.filter;
  const views = await listSavedViews("recruitment");
  const query = filterQuery(f.range, { companyIds: f.companyIds, departmentIds: f.departmentIds, locations: f.locations, people: f.people });
  const candidatesOpen = model.detail.find((m) => m.key === "rec_candidates_sourced")?.drillable ?? false;
  const path = "/hr-ops/recruitment/dashboard";
  return (
    <div className="space-y-6">
      <PageHeader title="Recruitment dashboard" description="Open positions, the hiring funnel for the period, sources and delays. Every number opens the records it counts." actions={<DashboardLinks current={path} />} />
      <FilterBar path={path} filter={f} options={options} showPriority={false} />
      <SavedViews page="recruitment" path={path} views={views.success ? views.data : []} query={query} />
      <MetricGrid metrics={model.headline} filter={f} />

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[860px] text-body">
          <caption className="px-3 pt-3 text-left text-copy font-medium">Open positions (past a deadline first)</caption>
          <thead className="border-b text-left text-meta text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Position</th>
              <th className="px-3 py-2 font-medium">Band</th>
              <th className="px-3 py-2 font-medium">Owner</th>
              <th className="px-3 py-2 font-medium">Days open</th>
              <th className="px-3 py-2 font-medium">Next deadline</th>
              <th className="px-3 py-2 font-medium">Past a deadline</th>
            </tr>
          </thead>
          <tbody>
            {model.openPositions.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-4 text-muted-foreground">No open positions for this filter.</td></tr>
            )}
            {model.openPositions.map((r) => (
              <tr key={r.ref.id} className="border-b last:border-0 hover:bg-muted/40">
                <td className="px-3 py-2"><Link className="font-medium hover:underline" href={`/hr-ops/recruitment/${r.ref.id}`}>{r.title}</Link><div className="text-meta text-muted-foreground">{r.positions} position{r.positions === 1 ? "" : "s"}</div></td>
                <td className="px-3 py-2">{r.band}</td>
                <td className="px-3 py-2">{r.owner}</td>
                <td className="px-3 py-2 tabular-nums">{r.daysOpen}</td>
                <td className="px-3 py-2">{r.nextDeadline ? `${r.nextDeadline.label}: ${fmtIst(r.nextDeadline.dueAt)}` : "All met"}</td>
                <td className="px-3 py-2">{r.overdue.length ? <div className="flex flex-wrap gap-1">{r.overdue.map((k) => <StatusPill key={k} label={`Late: ${k.replace("_DUE", "").toLowerCase()}`} hue="red" size="xs" />)}</div> : <span className="text-muted-foreground">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[720px] text-body">
          <caption className="px-3 pt-3 text-left text-copy font-medium">Performance by source ({f.range.label})</caption>
          <thead className="border-b text-left text-meta text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Source</th>
              <th className="px-3 py-2 font-medium">Candidates added</th>
              <th className="px-3 py-2 font-medium">Shortlisted</th>
              <th className="px-3 py-2 font-medium">Offers accepted</th>
              <th className="px-3 py-2 font-medium">Joined</th>
              <th className="px-3 py-2 font-medium">Joined ÷ added</th>
            </tr>
          </thead>
          <tbody>
            {model.bySource.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-muted-foreground">No candidates added in this period.</td></tr>}
            {model.bySource.map((s) => (
              <tr key={s.source} className="border-b align-top last:border-0">
                <td className="px-3 py-2 font-medium">{s.source}</td>
                <td className="px-3 py-2"><RefCount refs={s.sourced} open={candidatesOpen} /></td>
                <td className="px-3 py-2"><RefCount refs={s.shortlisted} open={candidatesOpen} /></td>
                <td className="px-3 py-2"><RefCount refs={s.offersAccepted} open={candidatesOpen} /></td>
                <td className="px-3 py-2"><RefCount refs={s.joined} open={candidatesOpen} /></td>
                <td className="px-3 py-2 tabular-nums">{s.conversion == null ? "No data" : `${s.conversion}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!candidatesOpen && <p className="px-3 pb-3 text-meta text-muted-foreground">Counts only for your role: candidate lists open for company-wide hiring roles.</p>}
      </div>

      <MetricTable metrics={model.detail} filter={f} title="Funnel, delays and time to hire" />
      <p className="text-meta text-muted-foreground">Figures as of {f.asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.</p>
    </div>
  );
}
