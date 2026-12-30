"use client";

import { usePathname } from "next/navigation";

import { PageHeaderSkeleton } from "@/components/layout/page-header-skeleton";
import { ListSkeleton } from "@/components/shared/list-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * What /leads shows while it loads: the same boxes, at the same heights, as the
 * settled page, so the first lead does not move when it arrives. Phones have no
 * number tiles above the list and get cards; laptops get tiles and a table.
 *
 * The lead, new, import and other pages under /leads share this loading state
 * and get the plain list placeholder instead (see LandingListSkeleton).
 */
export function LeadsSkeleton() {
  const pathname = usePathname();
  if ((pathname ?? "").replace(/\/+$/, "") !== "/leads") return <ListSkeleton />;

  return (
    <div className="space-y-2 sm:space-y-4">
      {/* The eyebrow is one line at every width: on a phone it is the count alone. */}
      <PageHeaderSkeleton actions={2} />
      <div className="flex flex-col gap-3">
        <div className="hidden h-[75px] gap-2 md:grid md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="rounded-2xl" />
          ))}
        </div>
        {/* Whose leads, search and tools: two lines on a phone, one on a laptop. */}
        <div className="space-y-2 md:hidden">
          <Skeleton className="h-[50px] rounded-xl" />
          <Skeleton className="h-[52px] rounded-xl" />
        </div>
        <Skeleton className="hidden h-10 rounded-xl md:block" />
        <div className="flex h-12 items-center gap-1.5 overflow-hidden md:h-9">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-11 w-28 shrink-0 rounded-full md:h-8" />
          ))}
        </div>
        <Skeleton className="hidden h-[33px] rounded-xl md:block" />
        <div className="space-y-2 pt-[30px] md:hidden">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-48 rounded-2xl" />
          ))}
        </div>
        <div className="hidden space-y-px overflow-hidden rounded-2xl md:block">
          <Skeleton className="h-[62px] rounded-none" />
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-[57px] rounded-none" />
          ))}
        </div>
      </div>
    </div>
  );
}
