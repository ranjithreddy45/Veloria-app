import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { getRecruitmentDashboard, listSavedViews } from "@/actions/hr-ops-dashboard.actions";
import type { MetricKey, MetricValue } from "@/lib/hr-ops/dashboards";
import { filterQuery } from "@/lib/hr-ops/dashboard-query";
import { fmtIst } from "@/lib/hr-ops/labels";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { FilterBar } from "../../_components/filter-bar";
import { MetricGrid, MetricTable } from "../../_components/metric-tiles";
import { NumbersTabs } from "../../_components/numbers-tabs";
import { RefCount } from "../../_components/ref-cell";
import { SavedViews } from "../../_components/saved-views";

export const metadata: Metadata = { title: "Hiring numbers" };

// ============================================================
// Hiring numbers (the recruitment dashboard, spec 10.2): four main numbers,
// open positions with their deadlines, candidates by source, then every other
// figure behind "Show all figures". Cost per hire shows only to management,
// the HR head and auditors. Every number opens its records; a department
// head sees the counts for their department but not the candidate lists
// (D151).
// ============================================================

const TOP: { key: MetricKey; meaning: string }[] = [
  { key: "rec_open_positions", meaning: "Approved and not yet filled." },
  { key: "rec_overdue_positions", meaning: "Open positions that missed a hiring deadline." },
  { key: "rec_joined", meaning: "People who joined in this period." },
  { key: "rec_time_to_hire", meaning: "Days from approval to joining, on average." },
];

const LATE_WORD: Record<string, string> = { SHORTLIST_DUE: "first shortlist", OFFER_DUE: "offer acceptance", JOIN_DUE: "joining" };

export default async function RecruitmentDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Hiring numbers" />
        <EmptyState icon={<Briefcase className="size-6" />} title="Team numbers are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const sp = await searchParams;
  const res = await getRecruitmentDashboard(sp);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Hiring numbers" />
        <NumbersTabs current="hiring" />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { model, options } = res.data;
  const f = model.filter;
  const [views, session] = await Promise.all([listSavedViews("recruitment"), auth()]);
  const crm = crmAccessFrom(session);
  const query = filterQuery(f.range, { companyIds: f.companyIds, departmentIds: f.departmentIds, locations: f.locations, people: f.people });
  const all = [...model.headline, ...model.detail];
  const candidatesOpen = all.find((m) => m.key === "rec_candidates_sourced")?.drillable ?? false;
  const top = TOP.map((t) => all.find((m) => m.key === t.key)).filter((m): m is MetricValue => !!m);
  const topKeys = new Set(top.map((m) => m.key));
  const rest = all.filter((m) => !topKeys.has(m.key));
  const path = "/hr-ops/recruitment/dashboard";
  return (
    <div className="space-y-6">
      <PageHeader title="Hiring numbers" description="Open positions, how hiring is moving this period, where candidates come from and what is late." />
      <NumbersTabs current="hiring" />
      <FilterBar path={path} filter={f} options={options} showPriority={false}>
        <SavedViews page="recruitment" path={path} views={views.success ? views.data : []} query={query} />
      </FilterBar>
      <MetricGrid metrics={top} filter={f} meanings={Object.fromEntries(TOP.map((t) => [t.key, t.meaning]))} />

      <section className="rounded-xl border bg-card">
        <h2 className="px-4 pt-3 text-copy font-medium">Open positions</h2>
        <p className="px-4 pb-2 text-meta text-muted-foreground">Late ones first.</p>
        {model.openPositions.length === 0 ? (
          <p className="border-t px-4 py-4 text-detail text-muted-foreground">No open positions for these filters.</p>
        ) : (
          <ul className="divide-y border-t">
            {model.openPositions.map((r) => (
              <li key={r.ref.id}>
                <Link href={`/hr-ops/recruitment/${r.ref.id}`} className="flex flex-col gap-1 px-4 py-3 text-detail hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-body font-medium">
                      {r.title} <span className="font-normal text-muted-foreground">— open {r.daysOpen} day{r.daysOpen === 1 ? "" : "s"}</span>
                    </p>
                    <p className="text-meta text-muted-foreground">
                      {r.positions} position{r.positions === 1 ? "" : "s"} · band {r.band} · {r.owner}
                      {r.nextDeadline ? ` · next: ${LATE_WORD[r.nextDeadline.kind] ?? r.nextDeadline.label.toLowerCase()} by ${fmtIst(r.nextDeadline.dueAt)}` : " · all deadlines met"}
                    </p>
                  </div>
                  {r.overdue.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {r.overdue.map((k) => <StatusPill key={k} label={`Late: ${LATE_WORD[k] ?? k.toLowerCase()}`} hue="red" size="xs" />)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border bg-card">
        <h2 className="px-4 pt-3 text-copy font-medium">Where candidates come from</h2>
        <p className="px-4 pb-2 text-meta text-muted-foreground">{f.range.label}</p>
        {model.bySource.length === 0 ? (
          <p className="border-t px-4 py-4 text-detail text-muted-foreground">No candidates added in this period.</p>
        ) : (
          <div className="overflow-x-auto border-t">
            <table className="w-full min-w-[560px] text-body">
              <thead className="border-b text-left text-meta text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Source</th>
                  <th className="px-3 py-2 font-medium">Added</th>
                  <th className="px-3 py-2 font-medium">Shortlisted</th>
                  <th className="px-3 py-2 font-medium">Offers accepted</th>
                  <th className="px-3 py-2 font-medium">Joined</th>
                  <th className="px-3 py-2 font-medium">Joined of added</th>
                </tr>
              </thead>
              <tbody>
                {model.bySource.map((s) => (
                  <tr key={s.source} className="border-b align-top last:border-0">
                    <td className="px-3 py-2 font-medium">{s.source}</td>
                    <td className="px-3 py-2"><RefCount refs={s.sourced} open={candidatesOpen} crm={crm} /></td>
                    <td className="px-3 py-2"><RefCount refs={s.shortlisted} open={candidatesOpen} crm={crm} /></td>
                    <td className="px-3 py-2"><RefCount refs={s.offersAccepted} open={candidatesOpen} crm={crm} /></td>
                    <td className="px-3 py-2"><RefCount refs={s.joined} open={candidatesOpen} crm={crm} /></td>
                    <td className="px-3 py-2 tabular-nums">{s.conversion == null ? "—" : `${s.conversion}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!candidatesOpen && <p className="px-4 pb-3 text-meta text-muted-foreground">Counts only for your role: candidate lists open for company-wide hiring roles.</p>}
      </section>

      <MetricTable metrics={rest} filter={f} />
      <p className="text-meta text-muted-foreground">As of {f.asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.</p>
    </div>
  );
}
