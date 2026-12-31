"use client";

import * as React from "react";
import { UsersIcon, BuildingIcon, TrophyIcon, UserIcon, ClipboardCheckIcon } from "lucide-react";

import { TabsContent } from "@/components/ui/tabs";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import {
  type TeamMemberPerformance,
  type VenuePerformanceData,
  type LeaderboardEntry,
  type DailyAccountabilityRow,
} from "@/actions/performance.actions";
import { TeamPerformanceTable } from "./team-performance-table";
import { VenuePerformanceGrid } from "./venue-performance-grid";
import { Leaderboard } from "./leaderboard";
import { IndividualPerformance } from "./individual-performance";
import { DailyAccountabilityTable } from "./daily-accountability-table";

// ============================================================
// Props
// ============================================================

interface PerformanceDashboardProps {
  initialTeamData: TeamMemberPerformance[];
  initialVenueData: VenuePerformanceData[];
  initialLeaderboard: LeaderboardEntry[];
  initialDailyAccountability: DailyAccountabilityRow[];
  teamMembers: { id: string; name: string | null; role: string }[];
}

// ============================================================
// Performance Dashboard
// ============================================================

export function PerformanceDashboard({
  initialTeamData,
  initialVenueData,
  initialLeaderboard,
  initialDailyAccountability,
  teamMembers,
}: PerformanceDashboardProps) {
  return (
    <RememberedTabs
      name="performance-dashboard:tab"
      values={["team", "accountability", "venues", "leaderboard", "individual"]}
      defaultValue="team"
      className="space-y-6"
    >
      <ListTabsList className="md:px-0">
        <ListTabsTrigger value="team">
          <UsersIcon className="size-4" />
          Team
        </ListTabsTrigger>
        <ListTabsTrigger value="accountability">
          <ClipboardCheckIcon className="size-4" />
          Daily accountability
        </ListTabsTrigger>
        <ListTabsTrigger value="venues">
          <BuildingIcon className="size-4" />
          Venues
        </ListTabsTrigger>
        <ListTabsTrigger value="leaderboard">
          <TrophyIcon className="size-4" />
          Leaderboard
        </ListTabsTrigger>
        <ListTabsTrigger value="individual">
          <UserIcon className="size-4" />
          Individual
        </ListTabsTrigger>
      </ListTabsList>

      <TabsContent value="team">
        <TeamPerformanceTable data={initialTeamData} />
      </TabsContent>

      <TabsContent value="accountability">
        <DailyAccountabilityTable data={initialDailyAccountability} />
      </TabsContent>

      <TabsContent value="venues">
        <VenuePerformanceGrid data={initialVenueData} />
      </TabsContent>

      <TabsContent value="leaderboard">
        <Leaderboard initialData={initialLeaderboard} />
      </TabsContent>

      <TabsContent value="individual">
        <IndividualPerformance teamMembers={teamMembers} />
      </TabsContent>
    </RememberedTabs>
  );
}
