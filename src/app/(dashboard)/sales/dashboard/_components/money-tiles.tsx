import Link from "next/link";
import { AlertCircle, Hourglass, Trophy, Wallet } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { collectionsLinks, shortRupees } from "@/components/finance/collections-parts";
import type { CollectionsData } from "@/lib/finance/collections.server";
import type { SalesMonth } from "@/lib/crm/daily-sales-report.server";
import { plural, soldHref } from "@/lib/crm/sales-dashboard";
import { Count, MoneyCount } from "./money-count";

// ============================================================
// The cash row, in the app's own StatTile: bookings closed, collected, still
// to collect, overdue. Closed = each lead once, in the month of its first-ever
// payment. The three cash tiles are the Collections panel's own figures in
// the viewer's scope. Every tile opens the rows it was summed from.
// ============================================================

const TILE = "block h-full rounded-[22px] outline-none focus-visible:ring-2 focus-visible:ring-primary/60";

export function MoneyTiles({ month, collections, monthName, from, to, canOpenLeads }: { month: SalesMonth; collections: CollectionsData | null; monthName: string; from: string; to: string; canOpenLeads: boolean }) {
  const soldValue = month.closes.reduce((n, a) => n + a.value, 0);
  const links = collections ? collectionsLinks(collections.todayKey, collections.scope) : null;
  const s = collections?.summary;
  const closed = (
    <StatTile
      label="Bookings closed"
      value={<Count value={month.closes.length} />}
      accent="gold"
      icon={<Trophy className="size-4" />}
      trend={month.todayCloses.length > 0 ? { tone: "up", text: `${month.todayCloses.length} today` } : undefined}
      sub={`${shortRupees(soldValue)} in ${monthName} · each lead once, by its first payment`}
      className="h-full"
    />
  );
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {canOpenLeads ? <Link href={soldHref(from, to)} className={TILE} aria-label="Bookings closed this month: open them">{closed}</Link> : closed}
      {collections && s && links && (
        <>
          <Link href={links.collected} className={TILE} aria-label="Collected this month: open the payments">
            <StatTile
              label={`Collected · ${monthName}`}
              value={<MoneyCount value={collections.collectedMonth} />}
              accent="emerald"
              icon={<Wallet className="size-4" />}
              trend={collections.collectedToday > 0 ? { tone: "up", text: `${shortRupees(collections.collectedToday)} today` } : undefined}
              sub={collections.scope === "own" ? "Payments on your bookings" : "Payments received this month"}
              className="h-full"
            />
          </Link>
          <Link href={links.outstanding} className={TILE} aria-label="Still to collect: open the bookings that owe">
            <StatTile
              label="Still to collect"
              value={<MoneyCount value={s.outstanding} />}
              accent="amber"
              icon={<Hourglass className="size-4" />}
              sub={`${plural(s.outstandingInvoices, "booking")} · ${shortRupees(s.dueNext30)} due in 30 days`}
              className="h-full"
            />
          </Link>
          <Link href={links.overdue} className={TILE} aria-label="Overdue now: open the late payments">
            <StatTile
              label="Overdue now"
              value={<MoneyCount value={s.overdue} />}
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
