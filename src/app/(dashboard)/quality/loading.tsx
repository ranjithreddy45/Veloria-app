import { Skeleton } from "@/components/ui/skeleton";
import { PageHeaderSkeleton } from "@/components/layout/page-header-skeleton";

export default function QualityLoading() {
  return (
    <div className="space-y-6">
      {/* Header: PageHeader's own shape, with the line above the title that
          the page passes (the period), so the title does not jump when the
          page replaces this. No action cluster. */}
      <PageHeaderSkeleton eyebrow />

      {/* Overall sigma hero */}
      <Skeleton className="h-[140px] w-full rounded-2xl" />

      {/* CTQ grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-3 surface-glass rounded-[22px] p-5">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
            <Skeleton className="h-9 w-20" />
            <Skeleton className="h-1.5 w-full rounded-full" />
            <div className="grid grid-cols-2 gap-3 pt-2">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          </div>
        ))}
      </div>

      {/* Detail */}
      <Skeleton className="h-10 w-full max-w-xl rounded-2xl" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-[340px] w-full rounded-2xl" />
        <Skeleton className="h-[340px] w-full rounded-2xl" />
      </div>
    </div>
  );
}
