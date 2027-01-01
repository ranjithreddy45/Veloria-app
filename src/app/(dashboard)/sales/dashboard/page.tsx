import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, CalendarDays, HandCoins, ListChecks, ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { isVenueScopedRole } from "@/lib/roles";
import { sessionAllows } from "@/lib/permission-claims";
import { loadSalesDashboard } from "@/lib/crm/sales-dashboard.server";
import { dayGoal, daysLeftText, overdueHref, paceOf, plural, soldHref } from "@/lib/crm/sales-dashboard";
import { pace as paceOfPerson } from "@/lib/crm/daily-sales-report";
import { shortRupees } from "@/components/finance/collections-parts";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { WeeklyClosures } from "@/components/crm/weekly-closures";
import { GamePlanPanel } from "@/components/crm/arena/game-plan";
import { MissionHero } from "@/components/crm/arena/mission-hero";
import { LatestWins, TeamQuests } from "@/components/crm/arena/team-quests";
import { gameMoney, latestWins, teamQuests } from "@/lib/crm/dashboard-game";
import { gamePlan, nextMoveOf, planListHref } from "@/lib/crm/game-plan";
import { MoneyTiles } from "./_components/money-tiles";
import { TodayPanel } from "./_components/today-panel";
import { TeamRace } from "./_components/team-race";
import { AttentionCard } from "./_components/attention-card";
import { CloseNext } from "./_components/close-next";
import { SourcesCard } from "./_components/sources-card";
import { cn } from "@/lib/utils";

// ============================================================
// Sales dashboard: the screen the owner and the Head of Sales open first
// thing. The target as a mission with four levels, with one sentence on
// where the month stands; the game plan (what gets the team to the target);
// the month in money; then the race with each person's next move, today's
// goal, what needs a push, what is closest to closing, closures by week and
// where the leads came from. When the money is due, how late it is and the
// by-salesperson table are on /collections only (owner, 30 Dec 2026).
//
// Nothing here is counted afresh. The target is the home page's target
// board; sold = each lead once, by its first-ever payment (lib/crm/advances);
// the team rows are the 7 PM report's; the cash tiles are the Collections
// page's; the close list is each person's "Close today" rules, for the
// whole team; the mission, the game plan, the quests and the latest wins are
// the home page's (lib/crm/dashboard-game, lib/crm/game-plan), so the two
// pages can never disagree. Every figure opens the list it was counted from.
// The game layer only shows and suggests: it awards no points or pay.
//
// Sources, the funnel and loss reasons in full stay on Sales → Reports.
// ============================================================

export const metadata: Metadata = { title: "Sales Dashboard" };
export const dynamic = "force-dynamic";

export default async function SalesDashboardPage() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) redirect("/sign-in");
  // Venue-scoped roles (hall managers, venue owners) have their own home.
  if (isVenueScopedRole(user.role)) redirect("/dashboard");

  const canOpenLeads = sessionAllows(session, "leads:read");
  const canOpenPayments = sessionAllows(session, "payments:read");
  const canOpenCollections = sessionAllows(session, "invoices:read");

  const data = await loadSalesDashboard({ ...user, id: user.id, role: user.role ?? "" });
  const { month, board, collections, todayKey, monthStartKey: from, monthEndKey: to, monthName, dayLabel } = data;
  const today = month.todayFor(null);
  const wonUnpaid = month.wonNoPay.length;
  const daysLeft = board?.plan.daysLeft ?? Math.max(0, month.days - month.day + 1);

  // The game layer (30 Dec 2026), read off what the page already loaded.
  const pipes = data.plan;
  const plan = board && pipes ? gamePlan({ plan: board.plan, pipeline: pipes.all, each: board.bookings?.each ?? null, team: pipes.team, money: gameMoney }) : null;
  const nameOf = new Map([...month.people, ...(board?.people ?? [])].map((p) => [p.id, p.name]));
  const moves = pipes ? new Map(month.people.map((p) => [p.id, nextMoveOf(p, pipes.byOwner.get(p.id), gameMoney)])) : null;
  const whole = month.whole;
  const quests = whole && month.people.length > 0 ? teamQuests({ team: whole, racers: month.people, weekTotals: data.weekly?.totals ?? null, money: whole.unit === "value" ? gameMoney : (n) => plural(Math.ceil(n), "booking") }) : [];
  const wins = month.people.length > 0 ? latestWins(data.weekly) : [];

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        classic
        eyebrow={`Sales · ${monthName}`}
        title="Sales dashboard"
        description={board ? "The target, the plan to reach it, the race, then what needs a push. Every figure opens its list." : <Verdict data={data} canOpenLeads={canOpenLeads} canOpenCollections={canOpenCollections} viewerId={user.id} />}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm"><Link href="/leads"><ListChecks className="size-3.5" aria-hidden />Leads</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/sales/reports"><BarChart3 className="size-3.5" aria-hidden />Reports</Link></Button>
            {data.leader && <Button asChild variant="outline" size="sm"><Link href="/sales/accountability"><ShieldCheck className="size-3.5" aria-hidden />Accountability</Link></Button>}
            {canOpenCollections && <Button asChild variant="outline" size="sm"><Link href="/collections"><HandCoins className="size-3.5" aria-hidden />Collections</Link></Button>}
          </div>
        }
      >
        <span className="inline-flex items-center gap-1.5 text-detail font-medium text-muted-foreground">
          <CalendarDays className="size-3.5 text-emerald-600 dark:text-emerald-300" aria-hidden />
          {dayLabel} · day {month.day} of {month.days} · {daysLeftText(daysLeft)}
        </span>
      </PageHeader>

      {board && <MissionHero board={board} canOpenLeads={canOpenLeads} sentence={<Verdict data={data} canOpenLeads={canOpenLeads} canOpenCollections={canOpenCollections} viewerId={user.id} onDark />} />}

      {plan && pipes && (
        <GamePlanPanel
          plan={plan}
          team={pipes.team}
          canOpenLeads={canOpenLeads}
          listHref={(list) => planListHref(list, pipes.team ? pipes.owners : "mine", { from, to: todayKey })}
          ownerName={(id) => (id ? (nameOf.get(id) ?? null) : null)}
        />
      )}

      <MoneyTiles month={month} collections={collections} margin={data.margin} monthName={monthName} from={from} to={to} canOpenLeads={canOpenLeads} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <div className="flex min-w-0 flex-col gap-5 lg:gap-6">
          <TeamRace month={month} headId={month.head?.id ?? null} from={from} to={to} viewerId={user.id} weekly={data.weekly} moves={moves} />
          {data.close && <CloseNext close={data.close} dayLabel={dayLabel} />}
        </div>
        <div className="flex flex-col gap-5 lg:gap-6">
          <TodayPanel today={today} dayLabel={dayLabel} todayKey={todayKey} collectedToday={collections?.collectedToday ?? null} canOpenLeads={canOpenLeads} canOpenPayments={canOpenPayments} goal={dayGoal(whole, today)} />
          <AttentionCard
            pipeline={data.pipeline}
            attention={data.attention}
            wonUnpaid={wonUnpaid}
            overdueMoney={collections?.summary.overdue ?? null}
            overduePayments={collections?.summary.overdueSteps ?? null}
            from={from}
            to={to}
            canOpenLeads={canOpenLeads}
            canOpenCollections={canOpenCollections}
          />
          <TeamQuests quests={quests} />
          <LatestWins wins={wins} today={todayKey} />
          <SourcesCard sources={data.sources} total={month.leadsMonth.length} from={from} to={to} canOpenLeads={canOpenLeads} />
        </div>
      </div>

      {data.weekly && data.weekly.rows.length > 0 && <WeeklyClosures data={data.weekly} viewerId={user.id} />}
    </div>
  );
}

/**
 * One sentence on where the month stands, each phrase a link: the target's
 * pace, how many people are below it, money overdue, and the follow-ups
 * waiting. Reads from the same blocks the cards below draw.
 */
function Verdict({ data, canOpenLeads, canOpenCollections, viewerId, onDark }: { data: Awaited<ReturnType<typeof loadSalesDashboard>>; canOpenLeads: boolean; canOpenCollections: boolean; viewerId: string; onDark?: boolean }) {
  const { board, month, collections, attention, pipeline, monthStartKey: from, monthEndKey: to } = data;
  const parts: { text: string; href: string | null; bad: boolean }[] = [];
  if (board) {
    const p = board.plan;
    const pace = paceOf(p);
    const unit = (n: number) => (p.unit === "value" ? gameMoney(n) : `${Math.ceil(n)} bookings`);
    const href = canOpenLeads ? soldHref(from, to, board.team ? null : viewerId) : null;
    if (pace === "done") parts.push({ text: "Target reached", href, bad: false });
    else if (pace === "behind") parts.push({ text: `${unit(p.behind)} behind pace with ${plural(p.daysLeft, "day")} left`, href, bad: true });
    else parts.push({ text: `On track for the target with ${plural(p.daysLeft, "day")} left`, href, bad: false });
  }
  const expected = month.whole?.expectedPct ?? null;
  const below = month.people.filter((x) => paceOfPerson(x, expected) === "behind").length;
  if (month.people.length > 1) parts.push({ text: below === 0 ? "nobody below pace" : `${below} of ${month.people.length} people below pace`, href: "#team", bad: below > 0 });
  if (collections && canOpenCollections) {
    const o = collections.summary.overdue;
    parts.push({ text: o > 0 ? `${shortRupees(o)} overdue` : "no money overdue", href: "/collections#overdue", bad: o > 0 });
  }
  if (attention) parts.push({ text: attention.waiting > 0 ? `${plural(attention.waiting, "missed follow-up")} waiting` : "no missed follow-ups waiting", href: "/sales/accountability#missed", bad: attention.waiting > 0 });
  else if (pipeline && canOpenLeads) parts.push({ text: pipeline.overdue > 0 ? `${plural(pipeline.overdue, "follow-up")} overdue` : "no follow-ups overdue", href: overdueHref(), bad: pipeline.overdue > 0 });
  if (parts.length === 0) return <>Money first, then who is doing what and what needs a push. Every figure opens its list.</>;
  // On a touch screen the sentence becomes a row of chips, one a phrase, each
  // 32px tall: four links inside three wrapped lines of 14px text are 17px tall
  // to a thumb, and padding them would reach the line above. The commas, the
  // "and" and the full stop are hidden there. A mouse sees the sentence as before.
  const CHIP = "pointer-coarse:inline-block pointer-coarse:rounded-full pointer-coarse:px-3 pointer-coarse:py-1.5 pointer-coarse:leading-5 pointer-coarse:first-letter:uppercase";
  return (
    <span className="pointer-coarse:flex pointer-coarse:flex-wrap pointer-coarse:gap-1.5">
      {parts.map((p, i) => {
        const cls = cn("font-semibold", onDark ? (p.bad ? "text-rose-200" : "text-emerald-200") : p.bad ? "text-rose-600 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300");
        const chip = `${CHIP} ${onDark ? "pointer-coarse:bg-white/12 pointer-coarse:ring-1 pointer-coarse:ring-white/15" : p.bad ? "pointer-coarse:bg-rose-500/10" : "pointer-coarse:bg-emerald-500/10"}`;
        const text = i === 0 ? p.text.charAt(0).toUpperCase() + p.text.slice(1) : p.text;
        return (
          <span key={p.text} className="pointer-coarse:contents">
            {i > 0 && <span className="pointer-coarse:hidden">{i === parts.length - 1 ? " and " : ", "}</span>}
            {p.href ? <Link href={p.href} className={`${cls} hover:underline ${chip}`}>{text}</Link> : <span className={`${cls} ${chip}`}>{text}</span>}
          </span>
        );
      })}
      <span className="pointer-coarse:hidden">.</span>
    </span>
  );
}
