import type { Metadata } from "next";
import { auth } from "@/../auth";
import { getPipelineStages, getPipelineStats } from "@/actions/pipeline.actions";
import { PageHeader } from "@/components/layout/page-header";
import { HelpHint } from "@/components/layout/help-hint";
import { QuickActions } from "@/components/ui/quick-actions";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { hasPermission } from "@/lib/permissions";
import { sessionAllows } from "@/lib/permission-claims";
import { PipelineBoard } from "./_components/pipeline-board";
import { ScoreAllDealsButton } from "./_components/score-all-deals-button";
import { SyncLeadsButton } from "./_components/sync-leads-button";
import { TeamSwitcher, TeamChip } from "@/components/crm/team-switcher";
import { managesLeads } from "@/lib/crm/lead-filters";
import { isVenueScopedRole } from "@/lib/roles";

export const metadata: Metadata = { title: "Sales Pipeline" };

// Indian number formatting utility
function formatIndianCurrency(value: number): string {
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(2)} Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(2)} L`;
  if (value >= 1000) return `₹${(value / 1000).toFixed(0)} K`;
  return `₹${value.toLocaleString("en-IN")}`;
}

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // ?team= is a manager's pick; a rep in a sales team is held to their own
  // team's deals by the server whatever the URL says.
  const sp = await searchParams;
  const requestedTeam = Array.isArray(sp.team) ? sp.team[0] : sp.team;
  const [stagesResult, statsResult, session] = await Promise.all([
    getPipelineStages({ team: requestedTeam }),
    getPipelineStats({ team: requestedTeam }),
    auth(),
  ]);
  const team = stagesResult.success ? stagesResult.team : null;
  const canSwitchTeam = managesLeads(session?.user?.role ?? "");

  const stages = stagesResult.success ? stagesResult.data : [];
  const stats = statsResult.success ? statsResult.data : null;

  const totalDeals = stats?.totalDeals ?? 0;
  // The same figure the page has always shown: the value of every deal, won
  // and lost included. Swapping it for open-only deals changes the number,
  // which is the owner's call, not a restyle's.
  const totalValue = stats?.totalValue ?? 0;
  const wonDeals = stats?.wonDeals ?? 0;
  const winRate = stats?.conversionRate ?? 0;
  const weightedForecast = stats?.weightedForecast ?? 0;
  // Sum the value of all "won" stages from the per-stage breakdown.
  const wonValue =
    stats?.stageStats
      ?.filter((s) => s.isWonStage)
      .reduce((sum, s) => sum + s.totalValue, 0) ?? 0;

  // The header's two actions are client buttons that run a server action in
  // place, so each is shown only to someone that action accepts: Sync leads
  // runs backfillLeadPipeline (pipeline:update) and Score deals runs
  // aiScoreAllDeals (ai:admin). Both actions check the static role matrix,
  // so the static check is required as well as the override-aware one the
  // rest of the page's gating uses; a permission granted only through an
  // override would otherwise show a button whose click gets an
  // "Insufficient permissions" toast.
  const role = session?.user?.role ?? "";
  // CRM venue scope: Sync leads is a company-wide backfill, refused to a venue-scoped user.
  const canSyncLeads =
    sessionAllows(session, "pipeline:update") && hasPermission(role, "pipeline:update") && !isVenueScopedRole(role);
  const canScoreDeals = sessionAllows(session, "ai:admin") && hasPermission(role, "ai:admin");

  // R6 exception (the second, after Vendors): this cluster has no primary pill.
  // A deal is an existing lead placed INTO a stage, and AddDealDialog takes
  // that stage from the column it is opened from, so the page's create is the
  // stage-aware "New deal" at the foot of every open column
  // (_components/pipeline-column.tsx). A header "New deal" would either repeat
  // those buttons with the same label and dialog (R8: one action, once per
  // page state) or have to pick a stage for the user and silently file every
  // new deal under the first one. Vendors keeps its create in the tab toolbar
  // because it depends on the tab; Pipeline keeps it in the columns because it
  // depends on the stage. What is left are the two run-in-place verbs, both
  // secondary and both wearing the Pipeline chip (loading.tsx reserves one
  // pill to match). Do not add a header create pill without removing the
  // column buttons.
  const headerActions = (
    <QuickActions
      leading={[
        canSyncLeads && <SyncLeadsButton key="sync-leads" />,
        canScoreDeals && <ScoreAllDealsButton key="score-deals" />,
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-4 sm:gap-5 lg:h-[calc(100vh-10.75rem)] lg:min-h-[700px]">
      <PageHeader
        title="Pipeline"
        help={
          <HelpHint title="What is a Deal?">
            <p>
              A <strong>Deal</strong> is a qualified opportunity you&rsquo;re
              actively working to close — a Lead that got serious. Each deal sits
              in one <em>stage</em> of this Kanban (New Inquiry → … → Event
              Executed).
            </p>
            <p>
              Drag a deal between columns to update its stage; its value and win
              probability update automatically. A won deal becomes a confirmed{" "}
              <strong>Booking</strong>.
            </p>
            <p className="text-foreground/70">
              Flow: Contact → Lead (enquiry) → <strong>Deal</strong> (pipeline) →
              Booking (confirmed event).
            </p>
          </HelpHint>
        }
        description="Move deals through the stages and track the weighted value. Drag a deal to change its stage."
        actions={headerActions}
      />

      {/* The headline numbers, as one joined strip (they were a line above the title). */}
      <MetricStrip>
        <StatTile label="Pipeline value" value={formatIndianCurrency(totalValue)} sub="All deals, won and lost included" />
        <StatTile
          label="Weighted forecast"
          value={formatIndianCurrency(weightedForecast)}
          sub="Value × chance of closing"
        />
        <StatTile label="Deals" value={totalDeals} sub={wonDeals > 0 ? `${wonDeals} won` : "None won yet"} />
        <StatTile
          label="Win rate"
          value={`${winRate}%`}
          sub={wonValue > 0 ? `${formatIndianCurrency(wonValue)} won` : "Won deals out of all deals"}
        />
      </MetricStrip>

      {canSwitchTeam ? (
        <TeamSwitcher value={team} />
      ) : team ? (
        <p className="flex items-center gap-2 text-detail text-muted-foreground">
          <TeamChip team={team} /> Your team&rsquo;s deals
        </p>
      ) : null}

      <div className="h-[72vh] min-h-[440px] overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1">
        {/* Keyed by team: the board holds its own drag state, so a team switch remounts it. */}
        <PipelineBoard key={team ?? "all"} initialStages={stages} />
      </div>
    </div>
  );
}
