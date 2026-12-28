import Link from "next/link";
import { AlertCircle, Hourglass, Trophy, Wallet } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { collectionsLinks, shortRupees } from "@/components/finance/collections-parts";
import type { CollectionsData } from "@/lib/finance/collections.server";
import type { SalesMonth } from "@/lib/crm/daily-sales-report.server";
import { plural, soldHref } from "@/lib/crm/sales-dashboard";
import { formatINR } from "@/lib/utils";

// ============================================================
// The money row: what was sold, what came in, what is still owed and what is
// late. Sold = each lead once, in the month of its first-ever payment (the
// 7 PM report's "closed", the home page's "Sold this month"). The three cash
// tiles are the Collections panel's own figures, in the viewer's own scope.
// Every tile opens the rows it was summed from.
// ============================================================

const TILE = "block h-full rounded-[22px] outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/60";

export function MoneyTiles({ month, collections, monthName, from, to, canOpenLeads }: { month: SalesMonth; collections: CollectionsData | null; monthName: string; from: string; to: string; canOpenLeads: boolean }) {
  const soldValue = month.closes.reduce((n, a) => n + a.value, 0);
  const todayValue = month.todayCloses.reduce((n, a) => n + a.value, 0);
  const links = collections ? collectionsLinks(collections.todayKey, collections.scope) : null;
  const s = collections?.summary;
  const sold = (
    <StatTile
      label={`Sold · ${monthName}`}
      value={<span title={formatINR(soldValue)}>{shortRupees(soldValue)}</span>}
      accent="gold"
      icon={<Trophy className="size-4" />}
      trend={month.todayCloses.length > 0 ? { tone: "up", text: `${plural(month.todayCloses.length, "booking")} closed today, ${shortRupees(todayValue)}` } : undefined}
      sub={`${plural(month.closes.length, "booking")} · each lead once, by its first payment`}
      className="h-full"
    />
  );
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {canOpenLeads ? <Link href={soldHref(from, to)} className={TILE} aria-label="Sold this month: open the bookings">{sold}</Link> : sold}
      {collections && s && links && (
        <>
          <Link href={links.collected} className={TILE} aria-label="Collected this month: open the payments">
            <StatTile
              label={`Collected · ${monthName}`}
              value={<span title={formatINR(collections.collectedMonth)}>{shortRupees(collections.collectedMonth)}</span>}
              accent="emerald"
              icon={<Wallet className="size-4" />}
              trend={collections.collectedToday > 0 ? { tone: "up", text: `${shortRupees(collections.collectedToday)} received today` } : undefined}
              sub={collections.scope === "own" ? "Payments on your bookings" : "Payments received this month"}
              className="h-full"
            />
          </Link>
          <Link href={links.outstanding} className={TILE} aria-label="Still to collect: open the bookings that owe">
            <StatTile
              label="Still to collect"
              value={<span title={formatINR(s.outstanding)}>{shortRupees(s.outstanding)}</span>}
              accent="amber"
              icon={<Hourglass className="size-4" />}
              sub={`${plural(s.outstandingInvoices, "booking")} with money owed · ${shortRupees(s.dueNext30)} due in 30 days`}
              className="h-full"
            />
          </Link>
          <Link href={links.overdue} className={TILE} aria-label="Overdue now: open the late payments">
            <StatTile
              label="Overdue now"
              value={<span title={formatINR(s.overdue)}>{shortRupees(s.overdue)}</span>}
              accent="rose"
              icon={<AlertCircle className="size-4" />}
              trend={s.overdue > 0 ? { tone: "up", intent: "bad", text: `${plural(s.overdueSteps, "payment")} late · ${shortRupees(s.overdueAfterEvent)} after the event` } : { tone: "neutral", text: "Nothing is late" }}
              className="h-full"
            />
          </Link>
        </>
      )}
    </div>
  );
}
