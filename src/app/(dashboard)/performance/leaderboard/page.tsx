import type { Metadata } from "next";
import Link from "next/link";
import { TrophyIcon, ArrowLeftIcon, UserIcon, BuildingIcon } from "lucide-react";

import { getPerformanceLeaderboard } from "@/actions/performance-score.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { BarRows } from "@/components/ui/bar-rows";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, IconTile, SectionCard } from "@/components/ui/list-card";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import {
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { BADGE_TYPE_LABELS } from "@/lib/constants";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";

export const metadata: Metadata = {
  title: "Performance Leaderboard",
};

// ============================================================
// One side of the board (staff or vendors)
// ------------------------------------------------------------
// The design's page: the top three as cards, then one ranking table, and
// beside it the leader's own figures. Every number comes from the score rows
// the page already loads (overall score, on-time rate, quality score, tasks).
// ============================================================

interface BoardRow {
  id: string;
  name: string;
  score: number;
  badges: Array<{ type: string; title: string }>;
  href: string;
  onTime: number;
  quality: number;
  tasksDone: number;
  tasksAssigned: number;
}

function Board({ rows, isVendor }: { rows: BoardRow[]; isVendor: boolean }) {
  const what = isVendor ? "Vendor" : "Staff";
  if (rows.length === 0) {
    return (
      <SectionCard>
        <EmptyState
          icon={<TrophyIcon />}
          title={isVendor ? "No vendor scores yet" : "No staff scores yet"}
          description="Scores for this month show here once they are worked out on the All Scores page."
          action={
            <Link href="/performance/scores" className={LOOK_BUTTON}>
              Open All Scores
            </Link>
          }
        />
      </SectionCard>
    );
  }
  const leader = rows[0]!;
  const taskRate = leader.tasksAssigned > 0 ? Math.round((leader.tasksDone / leader.tasksAssigned) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* The top three */}
      <div className="grid gap-3 sm:grid-cols-3 lg:gap-4">
        {rows.slice(0, 3).map((r, i) => (
          <Link
            key={r.id}
            href={r.href}
            className={`flex min-w-0 items-center gap-3 px-[15px] py-4 outline-none transition-colors hover:border-[color:var(--look-hover-edge,var(--border))] focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:px-[22px] sm:py-5 ${LOOK_CARD}`}
          >
            <IconTile tone={i === 0 ? "gold" : "grey"}>
              <TrophyIcon />
            </IconTile>
            <span className="min-w-0 flex-1">
              <span className="block text-[10.5px] font-[650] uppercase tracking-[0.11em] text-muted-foreground">Rank {i + 1}</span>
              <span className="block truncate text-[15px] font-[650] tracking-[-0.015em] text-foreground">{r.name}</span>
            </span>
            <span className="shrink-0 text-[21px] font-[700] tabular-nums tracking-[-0.03em] text-[#1d7a5f] dark:text-[#8fdcc3]">
              {r.score.toFixed(1)}%
            </span>
          </Link>
        ))}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <SectionCard title={`${what} rankings`} flush>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Rank</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Score</TableHead>
                <TableHead className="hidden sm:table-cell">Progress</TableHead>
                <TableHead className="w-[34px]">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.id}>
                  <TableCell className="tabular-nums">{i + 1}</TableCell>
                  <TableCell className="whitespace-normal">
                    <RowTitle
                      lead={
                        isVendor ? (
                          <IconTile tone="grey">
                            <BuildingIcon />
                          </IconTile>
                        ) : (
                          <Face name={r.name} seed={r.id} />
                        )
                      }
                      href={r.href}
                      sub={
                        r.badges.length > 0 ? (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {r.badges.map((b, idx) => (
                              <Badge key={idx} variant="gold">
                                {BADGE_TYPE_LABELS[b.type] || b.title}
                              </Badge>
                            ))}
                          </span>
                        ) : undefined
                      }
                    >
                      {r.name}
                    </RowTitle>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    <b>{r.score.toFixed(1)}%</b>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <div
                      className="h-[5px] w-32 overflow-hidden rounded-full bg-[#f1ecee] dark:bg-white/10"
                      role="img"
                      aria-label={`${r.score.toFixed(1)} percent`}
                    >
                      <div
                        className="h-full rounded-full bg-[#853453] dark:bg-[#c0587f]"
                        style={{ width: `${Math.max(0, Math.min(100, r.score))}%` }}
                      />
                    </div>
                  </TableCell>
                  <TableRowChevron href={r.href} label={`Open ${r.name}`} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>

        {/* The leader's own figures */}
        <SectionCard title={leader.name} description="Rank 1 this month">
          <BarRows
            label={`${leader.name}: score parts`}
            max={100}
            rows={[
              { key: "overall", label: "Overall", value: leader.score, display: `${leader.score.toFixed(1)}%` },
              { key: "ontime", label: "On time", value: leader.onTime, display: `${Math.round(leader.onTime)}%` },
              { key: "quality", label: "Quality", value: leader.quality, display: `${Math.round(leader.quality)}%` },
              {
                key: "tasks",
                label: "Tasks done",
                value: taskRate,
                display: `${leader.tasksDone}/${leader.tasksAssigned}`,
              },
            ]}
          />
        </SectionCard>
      </div>
    </div>
  );
}

// ============================================================
// Page Component
// ============================================================

export default async function PerformanceLeaderboardPage() {
  const [staffResult, vendorResult] = await Promise.all([
    getPerformanceLeaderboard({ type: "user" }),
    getPerformanceLeaderboard({ type: "vendor" }),
  ]);

  const staffData = staffResult.success ? staffResult.data : { scores: [], badges: [] };
  const vendorData = vendorResult.success ? vendorResult.data : { scores: [], badges: [] };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const staffScores: any[] = staffData?.scores ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const staffBadges: any[] = staffData?.badges ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vendorScores: any[] = vendorData?.scores ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vendorBadges: any[] = vendorData?.badges ?? [];

  function getBadgesForUser(userId: string, badgeList: typeof staffBadges) {
    return badgeList
      .filter((b) => b.userId === userId)
      .map((b) => ({ type: b.type, title: b.title }));
  }

  function getBadgesForVendor(vendorId: string, badgeList: typeof vendorBadges) {
    return badgeList
      .filter((b) => b.vendorId === vendorId)
      .map((b) => ({ type: b.type, title: b.title }));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toRow = (score: any, isVendor: boolean): BoardRow => ({
    id: score.id,
    name: (isVendor ? score.vendor?.name : score.user?.name) || "Unknown",
    score: Number(score.overallScore ?? 0),
    badges: isVendor ? getBadgesForVendor(score.vendorId, vendorBadges) : getBadgesForUser(score.userId, staffBadges),
    href: isVendor ? `/performance/vendors/${score.vendorId}` : `/performance/${score.userId}`,
    onTime: Number(score.onTimeRate ?? 0),
    quality: Number(score.qualityScore ?? 0),
    tasksDone: Number(score.totalTasksCompleted ?? 0),
    tasksAssigned: Number(score.totalTasksAssigned ?? 0),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leaderboard"
        description="Compare staff and vendors by overall score for the current period."
      >
        <Link href="/performance/scores" className={LOOK_BUTTON}>
          <ArrowLeftIcon className="size-4" />
          All Scores
        </Link>
      </PageHeader>

      <RememberedTabs name="performance-leaderboard:tab" values={["staff", "vendors"]} defaultValue="staff">
        <TabsList>
          <TabsTrigger value="staff">
            <UserIcon className="mr-2 size-4" />
            Staff
          </TabsTrigger>
          <TabsTrigger value="vendors">
            <BuildingIcon className="mr-2 size-4" />
            Vendors
          </TabsTrigger>
        </TabsList>

        <TabsContent value="staff" className="mt-4">
          <Board rows={staffScores.map((s) => toRow(s, false))} isVendor={false} />
        </TabsContent>

        <TabsContent value="vendors" className="mt-4">
          <Board rows={vendorScores.map((s) => toRow(s, true))} isVendor />
        </TabsContent>
      </RememberedTabs>
    </div>
  );
}
