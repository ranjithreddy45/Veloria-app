import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import {
  getTeamPerformance,
  getVenuePerformance,
  getLeaderboard,
  getTeamMembers,
  getDailyAccountabilityScorecard,
} from "@/actions/performance.actions";
import { getMyIncentiveWallet } from "@/actions/incentive-calc.actions";
import { sessionAllows } from "@/lib/permission-claims";
import { loadTargetBoard } from "@/lib/crm/sales-targets.server";
import { PerformanceDashboard } from "./_components/performance-dashboard";
import { TargetIncentiveWalletCard } from "./_components/target-incentive-wallet-card";

export const metadata: Metadata = { title: "Performance" };

// ============================================================
// Performance Dashboard Page
// ============================================================

export default async function PerformancePage() {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");

  if (!hasPermission(session.user.role as string, "performance:read")) {
    redirect("/not-authorized");
  }

  const [teamResult, venueResult, leaderboardResult, accountabilityResult, membersResult, walletResult] =
    await Promise.all([
      getTeamPerformance(),
      getVenuePerformance(),
      getLeaderboard({ metric: "revenue", period: "month" }),
      getDailyAccountabilityScorecard(),
      getTeamMembers(),
      getMyIncentiveWallet(),
    ]);

  const teamData = teamResult.success ? teamResult.data : [];
  const venueData = venueResult.success ? venueResult.data : [];
  const leaderboardData = leaderboardResult.success
    ? leaderboardResult.data
    : [];
  const dailyAccountability = accountabilityResult.success
    ? accountabilityResult.data
    : [];
  const teamMembers = membersResult.success ? membersResult.data : [];
  const wallet = walletResult.success ? walletResult.data : null;
  const board = session?.user?.id && sessionAllows(session, "leads:read") ? await loadTargetBoard({ id: session.user.id, role: session.user.role ?? "" }).catch(() => null) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        aura
        eyebrow="Operations · Insights"
        title="Performance"
        help={<PageHelp id="performance" />}
        description="Track team performance, venue metrics, and leaderboards across your operations."
      />
      <TargetIncentiveWalletCard wallet={wallet} board={board} />
      <PerformanceDashboard
        initialTeamData={teamData}
        initialVenueData={venueData}
        initialLeaderboard={leaderboardData}
        initialDailyAccountability={dailyAccountability}
        teamMembers={teamMembers}
      />
    </div>
  );
}
