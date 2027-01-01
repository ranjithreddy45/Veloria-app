import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Briefcase, ChevronRight, Users } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOOK_LINE, LOOK_LINK, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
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
import { SectionCard } from "@/components/ui/list-card";

export const metadata: Metadata = { title: "Recruitment dashboard" };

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

const DESCRIPTION = "See open positions, where candidates come from and where hiring is held up.";

const LATE_WORD: Record<string, string> = { SHORTLIST_DUE: "first shortlist", OFFER_DUE: "offer acceptance", JOIN_DUE: "joining" };

export default async function RecruitmentDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Recruitment dashboard" description={DESCRIPTION} />
        <EmptyState icon={<Briefcase className="size-6" />} title="Team numbers are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const sp = await searchParams;
  const res = await getRecruitmentDashboard(sp);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Recruitment dashboard" description={DESCRIPTION} />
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
  // The funnel adds up the same per-source counts the table below shows: no new numbers.
  const sum = (pick: (s: (typeof model.bySource)[number]) => unknown[]) => model.bySource.reduce((n, s) => n + pick(s).length, 0);
  const funnel = [
    { label: "Added", n: sum((s) => s.sourced), bar: "bg-primary" },
    { label: "Shortlisted", n: sum((s) => s.shortlisted), bar: "bg-[#c2718c]" },
    { label: "Offers accepted", n: sum((s) => s.offersAccepted), bar: "bg-[#4c9486]" },
    { label: "Joined", n: sum((s) => s.joined), bar: "bg-primary" },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Recruitment dashboard" description={DESCRIPTION} />
      <NumbersTabs current="hiring" />
      <FilterBar path={path} filter={f} options={options} showPriority={false}>
        <SavedViews page="recruitment" path={path} views={views.success ? views.data : []} query={query} />
      </FilterBar>
      <MetricGrid metrics={top} filter={f} meanings={Object.fromEntries(TOP.map((t) => [t.key, t.meaning]))} />

      {funnel[0].n > 0 && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] lg:gap-5">
          <SectionCard title="Hiring funnel" description={`Candidates added in ${f.range.label}, and how far they got.`}>
            <ul className="space-y-[18px] pt-1">
              {funnel.map((step) => (
                <li key={step.label} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_2.5rem] items-center gap-3 text-[13px] sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3rem]">
                  <span className="font-[570] text-foreground">{step.label}</span>
                  <span className="h-[11px] overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span className={`block h-full rounded-full ${step.bar}`} style={{ width: `${Math.max(step.n ? 3 : 0, Math.round((step.n / funnel[0].n) * 100))}%` }} />
                  </span>
                  <b className="text-right font-[680] tabular-nums text-foreground">{step.n.toLocaleString("en-IN")}</b>
                </li>
              ))}
            </ul>
          </SectionCard>
          <SectionCard title="Candidates added">
            <p className="font-serif text-[39px] font-[510] leading-[1.06] tracking-[-0.04em] text-primary tabular-nums">{funnel[0].n.toLocaleString("en-IN")}</p>
            <p className="mt-2 text-[13px] text-muted-foreground">{f.range.label} · {model.bySource.length} source{model.bySource.length === 1 ? "" : "s"}</p>
            <p className="mt-1 text-[13px] text-muted-foreground">{funnel[3].n.toLocaleString("en-IN")} joined{funnel[0].n ? ` (${Math.round((funnel[3].n / funnel[0].n) * 100)}% of those added)` : ""}.</p>
            <Link href="/hr-ops/recruitment" className={`mt-3 min-h-10 ${LOOK_LINK}`}>Hiring requests <ArrowRight className="size-4" aria-hidden /></Link>
          </SectionCard>
        </div>
      )}

      <SectionCard title="Open positions" description="Late ones first." flush>
        {model.openPositions.length === 0 ? (
          <EmptyState className="py-9" icon={<Briefcase className="size-5" />} title="No open positions for these filters" description="Change the period or the filters above, or raise a hiring request for a new position." />
        ) : (
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {model.openPositions.map((r) => (
              <li key={r.ref.id}>
                <Link href={`/hr-ops/recruitment/${r.ref.id}`} className={`${LOOK_LINE} max-sm:flex-wrap`}>
                  <span className="min-w-0 flex-1">
                    <span className={LOOK_ROW_NAME}>
                      {r.title} <span className="font-normal text-muted-foreground">— open {r.daysOpen} day{r.daysOpen === 1 ? "" : "s"}</span>
                    </span>
                    <span className={LOOK_ROW_SUB}>
                      {r.positions} position{r.positions === 1 ? "" : "s"} · band {r.band} · {r.owner}
                      {r.nextDeadline ? ` · next: ${LATE_WORD[r.nextDeadline.kind] ?? r.nextDeadline.label.toLowerCase()} by ${fmtIst(r.nextDeadline.dueAt)}` : " · all deadlines met"}
                    </span>
                  </span>
                  {r.overdue.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {r.overdue.map((k) => <StatusPill key={k} label={`Late: ${LATE_WORD[k] ?? k.toLowerCase()}`} hue="red" size="xs" />)}
                    </span>
                  )}
                  <ChevronRight className="size-4 shrink-0 text-[#a09499]" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Candidate sources" description={`Where candidates come from · ${f.range.label}`} flush>
        {model.bySource.length === 0 ? (
          <EmptyState className="py-9" icon={<Users className="size-5" />} title="No candidates added in this period" description="Pick a longer period above to see where candidates came from." />
        ) : (
          <Table className="min-w-[620px]">
            <TableHeader>
              <TableRow>
                <TableHead>Source</TableHead>
                <TableHead>Added</TableHead>
                <TableHead>Shortlisted</TableHead>
                <TableHead>Offers accepted</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead>Joined of added</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {model.bySource.map((s) => (
                <TableRow key={s.source} className="align-top">
                  <TableCell className="align-top"><b>{s.source}</b></TableCell>
                  <TableCell className="align-top whitespace-normal"><RefCount refs={s.sourced} open={candidatesOpen} crm={crm} /></TableCell>
                  <TableCell className="align-top whitespace-normal"><RefCount refs={s.shortlisted} open={candidatesOpen} crm={crm} /></TableCell>
                  <TableCell className="align-top whitespace-normal"><RefCount refs={s.offersAccepted} open={candidatesOpen} crm={crm} /></TableCell>
                  <TableCell className="align-top whitespace-normal"><RefCount refs={s.joined} open={candidatesOpen} crm={crm} /></TableCell>
                  <TableCell className="align-top tabular-nums">{s.conversion == null ? "—" : `${s.conversion}%`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!candidatesOpen && <p className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3 text-meta text-muted-foreground sm:px-[22px]">Counts only for your role: candidate lists open for company-wide hiring roles.</p>}
      </SectionCard>

      <MetricTable metrics={rest} filter={f} />
      <p className="text-meta text-muted-foreground">As of {f.asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.</p>
    </div>
  );
}
