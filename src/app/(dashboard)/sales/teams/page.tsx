import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Inbox } from "lucide-react";
import { getSalesTeamDashboard, type TeamDashboardRow } from "@/actions/sales-team.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Face, SectionCard } from "@/components/ui/list-card";
import { BarRows, BigFigure, MicroBars } from "@/components/ui/bar-rows";
import { MetricStrip } from "@/components/ui/metric-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/stat-tile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { LOOK_LINK, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";
import { TeamChip, TeamSwitcher } from "@/components/crm/team-switcher";
import { UNSORTED } from "@/lib/crm/sales-team";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Team Dashboard" };
export const dynamic = "force-dynamic";

// ============================================================
// /sales/teams — the Wedding, Corporate and Social CRMs side by side. A rep
// sees their own team; sales heads and admins see every team (or pick one).
// Every figure is a live count over Lead rows — nothing estimated.
// ============================================================

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const inr = (n: number) => "₹" + Math.round(n || 0).toLocaleString("en-IN");

function fmtMins(m: number | null): string {
  if (m === null) return "—";
  if (m < 60) return `${m} min`;
  if (m < 60 * 24) return `${(m / 60).toFixed(1)} h`;
  return `${(m / 1440).toFixed(1)} d`;
}

/** Where "open this team's leads" goes: managers get the team filter, reps their team tab. */
function leadsHref(key: string, canSwitch: boolean, extra?: Record<string, string>): string {
  const params = new URLSearchParams(canSwitch ? { scope: "all", team: key, ...extra } : { scope: "team", ...extra });
  return `/leads?${params.toString()}`;
}

export default async function TeamDashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const days = Number(first(sp.days)) || 30;
  const res = await getSalesTeamDashboard({ team: first(sp.team), days });

  if (!res.success) {
    return (
      <div className="space-y-5">
        <PageHeader title="Team Dashboard" />
        <SectionCard>
          <p className="py-6 text-center text-body text-muted-foreground">{res.error}</p>
        </SectionCard>
      </div>
    );
  }

  const { rows, canSwitch, days: period } = res.data;
  const single = rows.length === 1 ? rows[0] : null;

  // The team with the most open leads leads the figure card.
  const lead = rows.reduce<TeamDashboardRow | null>((top, r) => (top === null || r.open > top.open ? r : top), null);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Team Dashboard"
        description={
          canSwitch
            ? "Compare response times, unowned leads and wins across teams. Pick a team to see its reps."
            : "Your team's leads, response times and wins."
        }
      >
        {canSwitch && <TeamSwitcher value={single ? single.key : null} />}
        <nav aria-label="Period" className={LOOK_SWITCH}>
          {[7, 30, 90].map((d) => {
            const params = new URLSearchParams();
            const team = first(sp.team);
            if (team) params.set("team", team);
            params.set("days", String(d));
            return (
              <Link
                key={d}
                href={`/sales/teams?${params.toString()}`}
                aria-current={period === d ? "true" : undefined}
                className={`${LOOK_SWITCH_ITEM} ${period === d ? LOOK_SWITCH_ON : ""}`}
              >
                {d} days
              </Link>
            );
          })}
        </nav>
      </PageHeader>

      {rows.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<Inbox className="size-6" />}
            title="You're not in a sales team yet"
            description="Ask your sales head to put you in the Wedding, Corporate or Social team. Until then your leads list shows the leads assigned to you."
          />
        </SectionCard>
      ) : single ? (
        <TeamDetail row={single} canSwitch={canSwitch} days={period} />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(270px,1fr)] lg:items-start">
            <SectionCard title="Open leads by team">
              <BarRows
                label="Open leads by team"
                rows={rows.map((r) => ({
                  key: r.key,
                  label: r.label,
                  value: r.open,
                  href: leadsHref(r.key, canSwitch),
                  title: `Open ${r.label} leads`,
                }))}
              />
            </SectionCard>
            {lead && (
              <SectionCard title={lead.label}>
                <BigFigure value={lead.open.toLocaleString("en-IN")} caption="Open leads now · the most of any team" />
                <MicroBars
                  className="mt-4 mb-5"
                  values={rows.map((r) => ({ key: r.key, label: r.label, value: r.open }))}
                  active={rows.findIndex((r) => r.key === lead.key)}
                />
                <Link href={leadsHref(lead.key, canSwitch)} className={`${LOOK_LINK} min-h-10 text-[13px]`}>
                  Leads
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </SectionCard>
            )}
          </div>

          <SectionCard title="Team response" description={`New leads, first replies and wins in the last ${period} days.`} flush>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Team</TableHead>
                  <TableHead className="text-right">Open</TableHead>
                  <TableHead className="text-right">New ({period} days)</TableHead>
                  <TableHead className="text-right">No owner</TableHead>
                  <TableHead className="text-right">Follow-ups due</TableHead>
                  <TableHead className="text-right">First reply overdue</TableHead>
                  <TableHead className="text-right">Median first reply</TableHead>
                  <TableHead className="text-right">Won ({period} days)</TableHead>
                  <TableHead className="text-right">Won value</TableHead>
                  <TableHead className="w-[34px]">
                    <span className="sr-only">Open team</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell>
                      <Link href={`/sales/teams?team=${r.key}&days=${period}`} className="hover:underline">
                        <TeamChip team={r.key === UNSORTED ? null : r.key} />
                      </Link>
                    </TableCell>
                    <TableCell className="numeric text-right">
                      <Link href={leadsHref(r.key, canSwitch)} className="font-[645] text-foreground hover:underline">
                        {r.open}
                      </Link>
                    </TableCell>
                    <TableCell className="numeric text-right">{r.newInPeriod}</TableCell>
                    <TableCell className={cn("numeric text-right", r.noOwner > 0 && "text-amber-700 dark:text-amber-400")}>
                      {r.noOwner}
                    </TableCell>
                    <TableCell className="numeric text-right">{r.followUpsDue}</TableCell>
                    <TableCell className={cn("numeric text-right", r.awaitingFirstReply > 0 && "text-destructive")}>
                      {r.awaitingFirstReply}
                    </TableCell>
                    <TableCell className="numeric text-right">{fmtMins(r.medianFirstReplyMins)}</TableCell>
                    <TableCell className="numeric text-right">{r.wonInPeriod}</TableCell>
                    <TableCell className="numeric text-right">{inr(r.wonValue)}</TableCell>
                    <TableRowChevron href={`/sales/teams?team=${r.key}&days=${period}`} label={`Open the ${r.label} team`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-3">
            {rows
              .filter((r) => r.key !== UNSORTED)
              .map((r) => (
                <RepsCard key={r.key} row={r} days={period} />
              ))}
          </div>
        </>
      )}
    </div>
  );
}

function TeamDetail({ row, canSwitch, days }: { row: TeamDashboardRow; canSwitch: boolean; days: number }) {
  return (
    <div className="space-y-5">
      {/* Eight numbers of one team: one joined card, four to a row. */}
      <MetricStrip className="sm:grid-flow-row sm:grid-cols-4 sm:gap-y-5 sm:[&>*:nth-child(4n)]:border-r-0!">
        <StatTile label="Open leads" value={row.open} href={leadsHref(row.key, canSwitch)} sub="Open the list" />
        <StatTile label={`New · ${days} days`} value={row.newInPeriod} />
        <StatTile label="No owner" value={row.noOwner} />
        <StatTile label="Follow-ups due" value={row.followUpsDue} />
        <StatTile label="First reply overdue" value={row.awaitingFirstReply} />
        <StatTile
          label="Median first reply"
          value={fmtMins(row.medianFirstReplyMins)}
          sub={`Leads created in the last ${days} days`}
        />
        <StatTile label={`Won · ${days} days`} value={row.wonInPeriod} />
        <StatTile label="Won value" value={inr(row.wonValue)} />
      </MetricStrip>
      <div className="flex flex-wrap gap-2">
        <Link href={leadsHref(row.key, canSwitch)} className={`${LOOK_LINK} min-h-10 text-[13px]`}>
          Open {row.label === "Unsorted" ? "Unsorted" : `the ${row.label} team's`} leads
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {row.key !== UNSORTED && <RepsCard row={row} days={days} />}
    </div>
  );
}

function RepsCard({ row, days }: { row: TeamDashboardRow; days: number }) {
  return (
    <SectionCard title={`${row.label} team, by rep`} action={<TeamChip team={row.key} />}>
        {row.reps.length === 0 ? (
          <p className="py-4 text-center text-[13px] text-muted-foreground">No open leads and no wins in the last {days} days.</p>
        ) : (
          <ul className="divide-y divide-[color:var(--look-rule,var(--border))]">
            {row.reps.map((r) => (
              <li key={r.id ?? "none"} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex min-w-0 items-center gap-[11px]">
                  <Face name={r.name} seed={r.id ?? undefined} />
                  <span className={cn("truncate text-[13.7px] font-[620]", r.id === null && "text-amber-700 dark:text-amber-400")}>{r.name}</span>
                </span>
                <span className="shrink-0 text-[12.5px] text-muted-foreground">
                  <span className="numeric font-semibold text-foreground">{r.open}</span> open ·{" "}
                  <span className="numeric font-semibold text-foreground">{r.wonInPeriod}</span> won
                </span>
              </li>
            ))}
          </ul>
        )}
    </SectionCard>
  );
}
