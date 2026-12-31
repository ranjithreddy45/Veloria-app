// ============================================================
// Dashboard Collections row: the five headline figures of /collections.
// Server component; the dashboard page passes it through the `targets` slot.
// Management, Finance and the Head of Sales see everyone ("Collections"); a
// salesperson sees only their own bookings ("My collections"). loadCollections
// decides which; null never reaches here.
//
// Owner, 30 Dec 2026: the due-date bars, the late-money bands and the
// by-salesperson table are off the dashboard, and off the Sales dashboard. They
// live on /collections, which has its own menu entry under Billing.
// ============================================================

import Link from "next/link";
import { HandCoins } from "lucide-react";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { CollectionsTiles, collectionsLinks } from "@/components/finance/collections-parts";

export function CollectionsPanel({ data, canOpenPage }: { data: CollectionsData; canOpenPage: boolean }) {
  const title = data.scope === "own" ? "My collections" : "Collections";
  // Every tile opens the rows it was summed from (owner, 22 Dec 2026), on
  // /collections or the payments list.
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
            {data.scope === "own" ? "Due dates and late payments" : "Due dates, late payments and salespeople"}
          </Link>
        )}
      </div>

      <CollectionsTiles todayKey={data.todayKey} collectedMonth={data.collectedMonth} summary={data.summary} tileClassName="sm:p-4" links={links} />
    </section>
  );
}
