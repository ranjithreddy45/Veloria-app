import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CalendarDays } from "lucide-react";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { isVenueScopedRole } from "@/lib/roles";
import { sessionAllows } from "@/lib/permission-claims";
import { loadSalesDashboard } from "@/lib/crm/sales-dashboard.server";
import { daysLeftText } from "@/lib/crm/sales-dashboard";
import { PageHeader } from "@/components/layout/page-header";
import { WeeklyClosures } from "@/components/crm/weekly-closures";
import { TargetHero } from "./_components/target-hero";
import { MoneyTiles } from "./_components/money-tiles";
import { TodayStrip } from "./_components/today-strip";
import { TeamTable } from "./_components/team-table";
import { AttentionCard } from "./_components/attention-card";
import { CloseNext } from "./_components/close-next";
import { SourcesCard } from "./_components/sources-card";
import { CollectionsSection } from "./_components/collections-section";

// ============================================================
// Sales dashboard: the screen the owner and the Head of Sales open first
// thing. Money first (the target, what was sold, what came in, what is
// late), then who is doing what, what needs a push, what is closest to
// closing, and where the leads came from.
//
// Nothing here is counted afresh. The target is the home page's target
// board; sold = each lead once, by its first-ever payment (lib/crm/advances);
// the team table is the 7 PM report's; collections are the Collections
// panel's; the close list is each person's "Close today" rules, for the whole
// team. Every figure opens the list it was counted from.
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

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        eyebrow={`Sales · ${monthName}`}
        title="Sales dashboard"
        description={`Day ${month.day} of ${month.days}. Money first, then who is doing what and what needs a push. Every figure opens its list.`}
      >
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-3 py-1 text-detail font-semibold text-foreground surface-glass">
          <CalendarDays className="size-3.5 text-emerald-600 dark:text-emerald-300" aria-hidden />
          {dayLabel} · {daysLeftText(daysLeft)}
        </span>
      </PageHeader>

      {board && <TargetHero board={board} monthName={monthName} from={from} to={to} viewerId={user.id} />}

      <MoneyTiles month={month} collections={collections} monthName={monthName} from={from} to={to} canOpenLeads={canOpenLeads} />

      <TodayStrip today={today} dayLabel={dayLabel} todayKey={todayKey} collectedToday={collections?.collectedToday ?? null} canOpenLeads={canOpenLeads} canOpenPayments={canOpenPayments} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-6">
        <TeamTable month={month} headId={month.head?.id ?? null} from={from} to={to} viewerId={user.id} />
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
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        {data.close && <CloseNext close={data.close} dayLabel={dayLabel} />}
        {data.weekly && data.weekly.rows.length > 0 && <WeeklyClosures data={data.weekly} viewerId={user.id} />}
      </div>

      {collections && <CollectionsSection data={collections} canOpenPage={canOpenCollections} />}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        <SourcesCard sources={data.sources} total={month.leadsMonth.length} from={from} to={to} canOpenLeads={canOpenLeads} />
        <nav aria-label="More on sales" className="flex flex-col justify-center gap-2 rounded-[22px] border border-dashed border-border px-5 py-5 text-body">
          <p className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">More</p>
          <More href="/sales/reports" label="Reports" note="The funnel, sources over time, loss reasons, employee comparisons" />
          <More href="/sales/teams" label="Teams" note="Wedding, Corporate and Social CRMs" />
          {data.leader && <More href="/sales/accountability" label="Accountability" note="Missed follow-ups, deleted leads, Won without payment" />}
          {canOpenCollections && <More href="/collections" label="Collections" note="Everything owed, by booking, person and venue" />}
          <More href="/leads" label="Leads" note="The work queue" />
        </nav>
      </div>
    </div>
  );
}

function More({ href, label, note }: { href: string; label: string; note: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-xl px-2 py-1.5 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary/60">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-foreground">{label}</span>
        <span className="block truncate text-meta text-muted-foreground">{note}</span>
      </span>
      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
    </Link>
  );
}
