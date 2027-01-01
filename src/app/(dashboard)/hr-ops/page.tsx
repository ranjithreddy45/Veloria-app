import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { UserPlus, Users } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { Face, ListRow, SectionCard } from "@/components/ui/list-card";
import { getHrDashboard, listSavedViews } from "@/actions/hr-ops-dashboard.actions";
import { RECRUIT_READ, canSeeHrDashboard, type MetricKey, type MetricValue, type PerformanceSummary } from "@/lib/hr-ops/dashboards";
import { holdsAnywhere } from "@/lib/hr-ops/access";
import { hasPermission } from "@/lib/permissions";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { filterQuery } from "@/lib/hr-ops/dashboard-query";
import { RATING_LABEL } from "@/lib/hr-ops/scorecard";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { FilterBar } from "./_components/filter-bar";
import { MetricGrid, MetricTable } from "./_components/metric-tiles";
import { NumbersTabs } from "./_components/numbers-tabs";
import { SavedViews } from "./_components/saved-views";
import { WhereStuck } from "./_components/where-stuck";

export const metadata: Metadata = { title: "HR dashboard" };

// ============================================================
// Team numbers (the HR dashboard, spec 10.1): the four numbers that matter,
// then where things are stuck, then every other figure behind "Show all
// figures". Every number opens exactly the records it counts (AC 17). Behind
// the "dashboards" switch; while it is off, or for someone who doesn't read
// it, HR-ops lands on the task list as before.
// ============================================================

/** The four big numbers, in reading order, with their one-line meaning. */
const TOP: { key: MetricKey; meaning: string }[] = [
  { key: "tasks_overdue", meaning: "Past the deadline and not done." },
  { key: "tasks_due_today", meaning: "Tasks with today's deadline." },
  { key: "tasks_on_time_rate", meaning: "Of the tasks done, how many were on time." },
  { key: "tasks_awaiting_approval", meaning: "Sent for checking, or asking for more time." },
];

function scoreLine(p: PerformanceSummary): string {
  const c = p.current;
  if (!c) return "No monthly score yet";
  const score = c.score == null ? "no score yet" : `${c.score} points`;
  const rating = c.rating ? ` · ${RATING_LABEL[c.rating]}` : c.shadow ? " · Trial month (not counted yet)" : "";
  return `${c.periodKey}: ${score}${rating}`;
}

export default async function HrOpsHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) redirect("/hr-ops/tasks");
  // A5: HR executives, recruiters and others who don't read the HR dashboard land on their task list, as before.
  const ctx = await getHrOpsContext();
  if (ctx && !canSeeHrDashboard(ctx.viewer)) redirect("/hr-ops/tasks");
  const sp = await searchParams;
  const res = await getHrDashboard(sp);
  const description = "See late work, pending checks and the decisions holding up the team.";
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR dashboard" description={description} />
        <NumbersTabs current="overview" />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { model, options, canSeeAttention } = res.data;
  const f = model.filter;
  const [views, session] = await Promise.all([listSavedViews("home"), auth()]);
  const crm = crmAccessFrom(session);
  const query = filterQuery(f.range, { companyIds: f.companyIds, departmentIds: f.departmentIds, locations: f.locations, people: f.people, priorities: f.priorities });
  const all = [...model.headline, ...model.detail];
  const top = TOP.map((t) => all.find((m) => m.key === t.key)).filter((m): m is MetricValue => !!m);
  const topKeys = new Set(top.map((m) => m.key));
  const rest = all.filter((m) => !topKeys.has(m.key));
  const meanings = Object.fromEntries(TOP.map((t) => [t.key, t.meaning]));
  // Two ways out, as in the design; each only for someone whose menu already holds that page.
  const canDirectory = hasPermission(session?.user?.role ?? "", "hr:read");
  const canHiring = !!ctx && holdsAnywhere(ctx.viewer, RECRUIT_READ);
  const actions = canDirectory || canHiring ? (
    <div className="flex flex-wrap items-center gap-2">
      {canDirectory && <Link href="/people" className={LOOK_BUTTON}><Users className="size-4" aria-hidden /> Directory</Link>}
      {canHiring && <Link href="/hr-ops/recruitment" className={LOOK_BUTTON_MAIN}><UserPlus className="size-4" aria-hidden /> Hiring requests</Link>}
    </div>
  ) : undefined;
  return (
    <div className="space-y-6">
      <PageHeader
        title="HR dashboard"
        eyebrow={f.asOf.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}
        description={description}
        actions={actions}
      />
      <NumbersTabs current="overview" />
      <FilterBar path="/hr-ops" filter={f} options={options}>
        <SavedViews page="home" path="/hr-ops" views={views.success ? views.data : []} query={query} />
      </FilterBar>
      {res.data.rangeFallback && <p className="text-detail text-muted-foreground">That period wasn&apos;t understood, so {f.range.label} is shown.</p>}

      <MetricGrid metrics={top} filter={f} meanings={meanings} />

      <WhereStuck model={model} canSeeAttention={canSeeAttention} crm={crm} />

      <MetricTable metrics={rest} filter={f} />

      {model.performance.length > 0 && (
        <SectionCard title="HR scorecard" description="The score kept each month. It helps decisions; it never changes pay or starts any action on its own." flush>
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            {model.performance.map((p) => {
              const flagged = p.indicators.filter((i) => i.needsAttention).length;
              return (
                <ListRow
                  key={p.employeeId}
                  href={`/hr-ops/scorecard?employee=${p.employeeId}`}
                  lead={<Face name={p.label} seed={p.employeeId} />}
                  title={p.label}
                  sub={`${scoreLine(p)}${p.previous ? ` · Month before: ${p.previous.score ?? "no score"}` : ""}`}
                  end={flagged > 0 ? <Badge variant="gold" dot>{flagged} to look at</Badge> : undefined}
                  mark="chevron"
                  aria-label={`${p.label}: ${scoreLine(p)}${flagged > 0 ? `, ${flagged} discipline measure${flagged === 1 ? "" : "s"} to look at` : ""}. Open the scorecard.`}
                />
              );
            })}
          </div>
        </SectionCard>
      )}
      <p className="text-meta text-muted-foreground">As of {f.asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST. &ldquo;Right now&rdquo; numbers describe the records as they are now; the rest cover {f.range.label}.</p>
    </div>
  );
}
