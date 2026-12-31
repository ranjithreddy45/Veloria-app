import "server-only";
import { istDayKey } from "@/lib/crm/ist-month";
import { loadSalesMonth, type SalesMonth } from "@/lib/crm/daily-sales-report.server";
import type { Pipeline } from "@/lib/crm/game-plan";
import { loadPipelines, loadTeamClose, type TeamCloseLead } from "@/lib/crm/sales-game.server";
import { loadTargetBoard, type TargetBoard } from "@/lib/crm/sales-targets.server";
import { loadWeeklyClosures } from "@/lib/crm/weekly-closures.server";
import type { WeeklyClosures } from "@/lib/crm/weekly-closures";
import { loadCollections, type CollectionsData, type CollectionsUser } from "@/lib/finance/collections.server";
import { accountabilityForReport } from "@/lib/sales-ops/board.server";
import { loadSalesMargin } from "@/lib/finance/sales-margin.server";
import type { MarginSummary } from "@/lib/finance/sales-margin";
import { isStaffRole } from "@/lib/roles";
import { leadsSales } from "@/lib/sales-ops/access.server";
import { LEAD_SOURCE_LABELS } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { OPEN_STATUSES } from "@/lib/crm/sales-dashboard";

// ============================================================
// Everything the Sales dashboard shows, read once per page view. Reads only.
// ------------------------------------------------------------
// Nothing here counts anything of its own. Each block comes from the helper
// that already owns that number elsewhere in the app, so the dashboard can
// never disagree with the 7 PM report, the home page's target board, the
// Closures-by-week table or the Collections panel:
//   - the month, today and each person: loadSalesMonth (the 7 PM report)
//   - the target board: loadTargetBoard (the home page)
//   - closures by week: loadWeeklyClosures (the home page)
//   - money: loadCollections (the Collections panel and page), scoped to the
//     viewer the same way (a salesperson sees their own bookings only)
//   - what waits for the Head of Sales: accountabilityForReport, only for the
//     Head of Sales and management, and only while the switch is on
//   - the leads nearest to closing: the same rules as "Close today"
//   - the game plan and each person's next move: the home page's game plan
//     (lib/crm/game-plan), over the same people, so both pages say the same
//   - margin on the month's closes: loadSalesMargin, for every team member
//     (owner, 29 Dec 2026: the margin is kept transparent inside the team;
//     customers never see it, and only Finance records the costs)
// The pipeline counts (open, overdue, untouched, quoted) use the exact
// conditions the leads page applies to `due=overdue` and `due=untouched`, so
// each opens the list it counted. A block that fails is left out (null); the
// page still opens.
// ============================================================

export interface PipelineCounts {
  open: number;
  overdue: number;
  untouched: number;
  quoted: number;
}

export interface SourceRow {
  source: string;
  label: string;
  count: number;
}

export interface SalesDashboardData {
  now: Date;
  todayKey: string;
  monthStartKey: string;
  monthEndKey: string;
  /** "December" */
  monthName: string;
  /** "Mon 28 Dec" */
  dayLabel: string;
  month: SalesMonth;
  board: TargetBoard | null;
  weekly: WeeklyClosures | null;
  collections: CollectionsData | null;
  pipeline: PipelineCounts | null;
  sources: SourceRow[];
  close: { items: TeamCloseLead[]; waiting: number; done: number } | null;
  /** Only for the Head of Sales and management while sales accountability is on. */
  attention: { waiting: number; acted: number; late: number; deleted: number } | null;
  /** The viewer leads sales: the Head of Sales or management. */
  leader: boolean;
  /**
   * The open leads the game plan is read from. `owners` = whose plan `all`
   * is (the people with a target for a lead manager, else the viewer);
   * `byOwner` also holds everyone in the race, for their next move.
   */
  plan: { team: boolean; owners: string[]; all: Pipeline; byOwner: Map<string, Pipeline> } | null;
  /** Margin at quote on this month's closes. Every staff viewer; null only for a non-staff role. */
  margin: MarginSummary | null;
}

type Viewer = CollectionsUser & { id: string; role: string };

const quiet = <T,>(label: string, p: Promise<T>): Promise<T | null> =>
  p.catch((e) => {
    console.error(`[SALES_DASHBOARD] ${label} could not be loaded`, e);
    return null;
  });

export async function loadSalesDashboard(viewer: Viewer, now: Date = new Date()): Promise<SalesDashboardData> {
  const month = await loadSalesMonth(now);
  const leader = await leadsSales(viewer).catch(() => false);
  const seesMargin = isStaffRole(viewer.role);
  const [board, weekly, collections, pipeline, sources, close, attention, margin] = await Promise.all([
    quiet("target board", loadTargetBoard(viewer, now)),
    quiet("weekly closures", loadWeeklyClosures(now)),
    quiet("collections", loadCollections(viewer, now)),
    quiet("pipeline", pipelineCounts(now)),
    quiet("sources", sourcesOfMonth(month)).then((s) => s ?? []),
    quiet("close list", loadTeamClose(now, 6)),
    leader ? quiet("accountability", accountabilityForReport(now)).then((a) => a ?? null) : Promise.resolve(null),
    seesMargin ? quiet("margin", loadSalesMargin(month.closes)) : Promise.resolve(null),
  ]);
  const teamPlan = !!board?.team && board.people.length > 0;
  const owners = teamPlan ? board!.people.map((x) => x.id) : board ? [viewer.id] : [];
  const everyone = [...new Set([...owners, ...month.people.map((p) => p.id)])];
  const pipes = everyone.length > 0 ? await quiet("game plan", loadPipelines(everyone, now, owners)) : null;
  const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" }).format(now);
  const dayLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(now).replace(",", "");
  return {
    now,
    todayKey: istDayKey(now),
    monthStartKey: istDayKey(month.monthStart),
    // The month's last day: the window ends at the next month's first midnight.
    monthEndKey: istDayKey(new Date(month.monthEnd.getTime() - 1)),
    monthName,
    dayLabel,
    month,
    board,
    weekly,
    collections,
    pipeline,
    sources,
    close,
    attention,
    leader,
    plan: pipes && { team: teamPlan, owners, ...pipes },
    margin,
  };
}

/** The same conditions the leads page applies to due=overdue and due=untouched. */
async function pipelineCounts(now: Date): Promise<PipelineCounts> {
  const open = { deletedAt: null, status: { in: [...OPEN_STATUSES] } };
  const [all, overdue, untouched, quoted] = await Promise.all([
    prisma.lead.count({ where: open }),
    prisma.lead.count({ where: { ...open, followUpDate: { not: null, lt: now } } }),
    prisma.lead.count({ where: { ...open, lastTouchedAt: null } }),
    prisma.lead.count({ where: { deletedAt: null, status: { in: ["PROPOSAL_SENT", "NEGOTIATION"] } } }),
  ]);
  return { open: all, overdue, untouched, quoted };
}

/** This month's new leads by source, busiest first. Counted from the leads the month already loaded. */
async function sourcesOfMonth(month: SalesMonth): Promise<SourceRow[]> {
  const ids = month.leadsMonth.map((l) => l.id);
  if (ids.length === 0) return [];
  const rows = await prisma.lead.groupBy({ by: ["source"], where: { id: { in: ids } }, _count: { _all: true } });
  return rows
    .map((r) => ({ source: r.source, label: LEAD_SOURCE_LABELS[r.source] ?? r.source, count: r._count._all }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
