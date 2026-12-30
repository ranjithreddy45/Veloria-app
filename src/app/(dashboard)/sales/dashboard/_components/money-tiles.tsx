import Link from "next/link";
import { AlertCircle, Hourglass, Percent, Trophy, Wallet } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { collectionsLinks, shortRupees } from "@/components/finance/collections-parts";
import { gameMoney } from "@/lib/crm/dashboard-game";
import type { CollectionsData } from "@/lib/finance/collections.server";
import type { SalesMonth } from "@/lib/crm/daily-sales-report.server";
import type { MarginSummary } from "@/lib/finance/sales-margin";
import { plural, soldHref } from "@/lib/crm/sales-dashboard";
import { Count, MoneyCount } from "./money-count";

// ============================================================
// The cash row, in the app's own StatTile: bookings closed, collected, still
// to collect, overdue. Closed = each lead once, in the month of its first-ever
// payment. The three cash tiles are the Collections panel's own figures in
// the viewer's scope. Every tile opens the rows it was summed from.
// Margin (Finance, Admins and Super Admins only): what the customer pays
// before GST less the vendor cost on the quotation, over the closed bookings
// whose cost is fully known. The rest are counted on the tile, never guessed.
// ============================================================

const TILE = "block h-full rounded-[22px] outline-none focus-visible:ring-2 focus-visible:ring-primary/60";

export function MoneyTiles({ month, collections, margin, monthName, from, to, canOpenLeads }: { month: SalesMonth; collections: CollectionsData | null; margin: MarginSummary | null; monthName: string; from: string; to: string; canOpenLeads: boolean }) {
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
      sub={`${gameMoney(soldValue)} in ${monthName} · each lead once, by its first payment`}
      className="h-full"
    />
  );
  const marginTile = margin ? <MarginTile margin={margin} monthName={monthName} /> : null;
  return (
    // Five tiles need the width of a desktop: three across on a laptop, five from 1280px.
    <div className={margin ? "grid grid-cols-2 gap-3 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2 lg:grid-cols-3 lg:gap-4 xl:grid-cols-5" : "grid grid-cols-2 gap-3 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2 lg:grid-cols-4 lg:gap-4"}>
      {canOpenLeads ? <Link href={soldHref(from, to)} className={TILE} aria-label="Bookings closed this month: open them">{closed}</Link> : closed}
      {marginTile && (
        <Link href={`/finance/costs?month=${from.slice(0, 7)}`} className={TILE} aria-label="Margin this month: open each booking's margin and the costs still to record">
          {marginTile}
        </Link>
      )}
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

/**
 * The team's view of the month (every staff member sees it): margin at quote over the closes whose vendor
 * cost is fully known. A booking with a hall, food, decor or custom line, or a
 * package line with no vendor price, has no known cost and is left out.
 */
function MarginTile({ margin, monthName }: { margin: MarginSummary; monthName: string }) {
  const unknown = margin.bookings - margin.costed;
  const none = margin.costed === 0;
  return (
    <StatTile
      label={`Margin · ${monthName}`}
      value={none ? "—" : <MoneyCount value={margin.margin} />}
      accent="teal"
      icon={<Percent className="size-4" />}
      pct={none || margin.pct == null ? undefined : margin.pct}
      trend={
        none
          ? { tone: "neutral", text: margin.bookings === 0 ? "Nothing closed yet" : `No full vendor cost on any of the ${plural(margin.bookings, "booking")}` }
          : unknown > 0
            ? { tone: "neutral", text: `${unknown} of ${margin.bookings} have no cost yet` }
            : { tone: "up", text: "Every booking costed" }
      }
      sub={
        none
          ? "Before GST · vendor cost from the quotation"
          : `${margin.pct ?? 0}% of ${shortRupees(margin.revenue)} on the ${plural(margin.costed, "costed booking")} · before GST`
      }
      className="h-full"
    />
  );
}
