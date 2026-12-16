import type { Metadata } from "next";
import { auth } from "@/../auth";
import { getPipelineStages, getPipelineStats } from "@/actions/pipeline.actions";
import { PageHeader } from "@/components/layout/page-header";
import { HelpHint } from "@/components/layout/help-hint";
import { QuickActions } from "@/components/ui/quick-actions";
import { hasPermission } from "@/lib/permissions";
import { sessionAllows } from "@/lib/permission-claims";
import { PipelineBoard } from "./_components/pipeline-board";
import { ScoreAllDealsButton } from "./_components/score-all-deals-button";
import { SyncLeadsButton } from "./_components/sync-leads-button";
import { TeamSwitcher, TeamChip } from "@/components/crm/team-switcher";
import { canSeeAllLeads } from "@/lib/crm/lead-filters";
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
  const canSwitchTeam = canSeeAllLeads(session?.user?.role ?? "");

  const stages = stagesResult.success ? stagesResult.data : [];
  const stats = statsResult.success ? statsResult.data : null;

  const totalValue = stats?.totalValue ?? 0;
  const totalDeals = stats?.totalDeals ?? 0;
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
    <div className="flex h-[calc(100vh-7rem)] flex-col gap-5">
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
        eyebrow={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Sales · Kanban</span>
            <span className="h-3 w-px bg-border" />
            <span className="text-foreground/80">
              <span className="font-semibold tabular-nums">{totalDeals}</span> deals
            </span>
            <span className="h-3 w-px bg-border" />
            <span className="text-foreground/80">
              <span className="font-semibold tabular-nums">{formatIndianCurrency(totalValue)}</span> open
            </span>
            {weightedForecast > 0 && (
              <>
                <span className="h-3 w-px bg-border" />
                <span className="text-indigo-600 dark:text-indigo-400">
                  <span className="font-semibold tabular-nums">{formatIndianCurrency(weightedForecast)}</span> forecast
                </span>
              </>
            )}
            {wonValue > 0 && (
              <>
                <span className="h-3 w-px bg-border" />
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  <span className="font-semibold tabular-nums">{formatIndianCurrency(wonValue)}</span> won
                </span>
              </>
            )}
          </div>
        }
        description="Drag deals through stages — values and probability auto-update."
        actions={headerActions}
      />

      {canSwitchTeam ? (
        <TeamSwitcher value={team} />
      ) : team ? (
        <p className="flex items-center gap-2 text-detail text-muted-foreground">
          <TeamChip team={team} /> Your team&rsquo;s deals
        </p>
      ) : null}

      <div className="flex-1 overflow-hidden">
        {/* Keyed by team: the board holds its own drag state, so a team switch remounts it. */}
        <PipelineBoard key={team ?? "all"} initialStages={stages} />
      </div>
    </div>
  );
}
