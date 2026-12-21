import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getHrDashboard, listSavedViews } from "@/actions/hr-ops-dashboard.actions";
import { RANKING_RULE, canSeeHrDashboard } from "@/lib/hr-ops/dashboards";
import { filterQuery } from "@/lib/hr-ops/dashboard-query";
import { RATING_LABEL } from "@/lib/hr-ops/scorecard";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { AttentionEmpty, AttentionItems } from "./_components/attention-list";
import { DashboardLinks } from "./_components/dashboard-links";
import { FilterBar } from "./_components/filter-bar";
import { MetricGrid, MetricTable } from "./_components/metric-tiles";
import { SavedViews } from "./_components/saved-views";

export const metadata: Metadata = { title: "HR dashboard" };

// ============================================================
// The HR management dashboard (spec 10.1): the 30-second read first —
// headline figures, then what needs attention, then the detail. Every number
// opens exactly the records it counts (AC 17). Behind the "dashboards"
// switch; while it is off — or for someone who doesn't read it — HR-ops
// lands on the task list as before.
// ============================================================

export default async function HrOpsHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) redirect("/hr-ops/tasks");
  // A5: HR executives, recruiters and others who don't read the HR dashboard land on their task list, as before.
  const ctx = await getHrOpsContext();
  if (ctx && !canSeeHrDashboard(ctx.viewer)) redirect("/hr-ops/tasks");
  const sp = await searchParams;
  const res = await getHrDashboard(sp);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR dashboard" actions={<DashboardLinks current="/hr-ops" />} />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { model, options, canSeeAttention } = res.data;
  const f = model.filter;
  const views = await listSavedViews("home");
  const query = filterQuery(f.range, { companyIds: f.companyIds, departmentIds: f.departmentIds, locations: f.locations, people: f.people, priorities: f.priorities });
  return (
    <div className="space-y-6">
      <PageHeader title="HR dashboard" description="What HR did, what is late and what needs a decision. Every number opens the records it counts." actions={<DashboardLinks current="/hr-ops" />} />
      <FilterBar path="/hr-ops" filter={f} options={options} />
      <SavedViews page="home" path="/hr-ops" views={views.success ? views.data : []} query={query} />
      {res.data.rangeFallback && <p className="text-detail text-muted-foreground">That period wasn&apos;t understood, so {f.range.label} is shown.</p>}

      <MetricGrid metrics={model.headline} filter={f} />

      {canSeeAttention && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">Needs attention first</CardTitle>
            <CardDescription>{RANKING_RULE} <Link href="/hr-ops/attention" className="underline">See everything</Link></CardDescription>
          </CardHeader>
          <CardContent>
            {model.attentionFirst.length ? <AttentionItems items={model.attentionFirst} readOnly /> : <AttentionEmpty message={model.attentionMessage ?? "Nothing needs management attention right now."} />}
          </CardContent>
        </Card>
      )}

      <MetricTable metrics={model.detail} filter={f} />

      {model.performance.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">Performance against KPIs</CardTitle>
            <CardDescription>From the stored monthly scorecard (spec 8). Scores inform; they never trigger pay or disciplinary action on their own.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {model.performance.map((p) => (
              <div key={p.employeeId} className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-detail">
                <Link href={`/hr-ops/scorecard?employee=${p.employeeId}`} className="font-medium hover:underline">{p.label}</Link>
                <span>{p.current ? `${p.current.periodKey}: ${p.current.score ?? "no score"}${p.current.rating ? ` · ${RATING_LABEL[p.current.rating]}` : p.current.shadow ? " · shadow month" : ""}` : "No snapshot yet"}</span>
                {p.previous && <span className="text-muted-foreground">Before: {p.previous.periodKey} {p.previous.score ?? "no score"}</span>}
                {p.indicators.some((i) => i.needsAttention) && <span className="text-muted-foreground">{p.indicators.filter((i) => i.needsAttention).length} discipline indicator(s) need attention</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <p className="text-meta text-muted-foreground">Figures as of {f.asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST. Point-in-time figures describe the records now; the others cover {f.range.label} and are compared with the period before.</p>
    </div>
  );
}
