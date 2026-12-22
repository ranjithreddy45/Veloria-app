// ============================================================
// Dashboard Collections panel: a compact version of /collections.
// Server component; the dashboard page passes it through the `targets` slot.
// Management, Finance and the Head of Sales see everyone ("Collections", with
// a by-salesperson table); a salesperson sees only their own bookings ("My
// collections"). loadCollections decides which; null never reaches here.
// ============================================================

import Link from "next/link";
import { HandCoins } from "lucide-react";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { AgeingBands, CollectionsTiles, GroupTable, WeekStrip, ageHref, collectionsLinks, weekHref } from "@/components/finance/collections-parts";

/** Rows shown in the dashboard's salesperson table; the page shows them all. */
const PEOPLE_ROWS = 8;

export function CollectionsPanel({ data, canOpenPage }: { data: CollectionsData; canOpenPage: boolean }) {
  const title = data.scope === "own" ? "My collections" : "Collections";
  const people = data.people.slice(0, PEOPLE_ROWS);
  // Every tile, bar, band and name opens the rows it was summed from (owner,
  // 22 Dec 2026), on /collections or the payments list.
  const links = canOpenPage ? collectionsLinks(data.todayKey, data.scope) : undefined;
  return (
    <section aria-label={title} className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
          <HandCoins className="size-4.5 text-emerald-500" aria-hidden />
          {title}
        </h2>
        {canOpenPage && (
          <Link href="/collections" className="text-detail font-semibold text-primary hover:underline">
            See all
          </Link>
        )}
      </div>

      <CollectionsTiles todayKey={data.todayKey} collectedMonth={data.collectedMonth} summary={data.summary} tileClassName="sm:p-4" links={links} />

      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <WeekStrip weeks={data.summary.weeks} hrefOf={canOpenPage ? weekHref : undefined} />
          </div>
          <div className="lg:col-span-5">
            <AgeingBands ageing={data.summary.ageing} hrefOf={canOpenPage ? ageHref : undefined} />
          </div>
        </div>

        {data.scope === "all" && (
          <div className="mt-5 border-t border-border pt-3">
            <h3 className="text-sm font-bold text-foreground">By salesperson</h3>
            <GroupTable
              rows={people}
              firstColumn="Salesperson"
              hrefOf={canOpenPage ? (r) => (r.key ? `/collections?person=${encodeURIComponent(r.key)}` : null) : undefined}
            />
            {data.people.length > PEOPLE_ROWS && (
              <p className="mt-2 text-meta text-muted-foreground">
                Showing {PEOPLE_ROWS} of {data.people.length}.{" "}
                {canOpenPage && (
                  <Link href="/collections" className="font-medium text-primary hover:underline">
                    See everyone
                  </Link>
                )}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
