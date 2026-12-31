"use client";

import { usePathname } from "next/navigation";

import { ListSkeleton } from "@/components/shared/list-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * What /leads shows while it loads: the same boxes, at the same heights, as the
 * settled page, so the first lead does not move when it arrives. Phones get
 * lead cards; laptops get one box holding the tabs, the tools and the table.
 *
 * The lead, new, import and other pages under /leads share this loading state
 * and get the plain list placeholder instead (see LandingListSkeleton).
 */
export function LeadsSkeleton() {
  const pathname = usePathname();
  if ((pathname ?? "").replace(/\/+$/, "") !== "/leads") return <ListSkeleton />;

  return (
    <div className="space-y-3 sm:space-y-5" aria-busy="true">
      <div className="flex h-10 items-center gap-1.5 sm:gap-3">
        <Skeleton className="h-8 w-[74px] rounded-lg sm:w-[88px]" />
        <Skeleton className="h-[37px] w-[130px] rounded-[10px] sm:ml-8 sm:w-[164px]" />
        <div className="ml-auto flex gap-1.5 sm:gap-2.5">
          <Skeleton className="size-10 rounded-[10px] sm:w-[142px]" />
          <Skeleton className="hidden h-10 w-[98px] rounded-[10px] sm:block" />
          <Skeleton className="size-10 rounded-[10px] sm:w-[114px]" />
          <Skeleton className="h-10 w-[30px] rounded-[10px]" />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="@container/stats">
          <div className="grid grid-cols-2 gap-[9px] @min-[720px]/stats:grid-cols-[1fr_1fr_1fr_1.18fr] @min-[720px]/stats:gap-3 @min-[1000px]/stats:gap-[15px]">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-[95px] rounded-[13px] @min-[720px]/stats:h-[118px] @min-[720px]/stats:rounded-2xl @min-[1000px]/stats:h-[127px]" />
            ))}
          </div>
        </div>

        <div className="space-y-3 md:hidden">
          <Skeleton className="h-10 rounded-[10px]" />
          <div className="flex gap-2">
            <Skeleton className="h-10 flex-1 rounded-[10px]" />
            <Skeleton className="h-10 w-20 rounded-[10px]" />
            <Skeleton className="size-10 rounded-[10px]" />
          </div>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[174px] rounded-2xl" />
          ))}
        </div>

        <div className="hidden overflow-hidden rounded-[17px] border border-border bg-card md:block">
          <div className="flex h-[60px] items-center gap-5 border-b border-border px-5">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-5 w-20 rounded-md" />
            ))}
            <Skeleton className="ml-auto h-9 w-36 rounded-[10px]" />
          </div>
          <div className="flex h-[66px] items-center gap-2.5 border-b border-border px-[18px]">
            <Skeleton className="h-[38px] w-[410px] max-w-[40%] rounded-[10px]" />
            <Skeleton className="ml-auto h-[37px] w-32 rounded-[10px]" />
            <Skeleton className="h-[37px] w-[90px] rounded-[10px]" />
            <Skeleton className="h-[37px] w-[90px] rounded-[10px]" />
          </div>
          <div className="h-10 border-b border-border bg-muted/40" />
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="flex h-[70px] items-center gap-3 border-b border-border px-5 last:border-b-0">
              <Skeleton className="size-9 shrink-0 rounded-full" />
              <Skeleton className="h-4 w-[18%]" />
              <Skeleton className="ml-[4%] h-4 w-[18%]" />
              <Skeleton className="ml-[4%] h-6 w-20 rounded-full" />
              <Skeleton className="ml-auto h-8 w-[104px] rounded-[10px]" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
