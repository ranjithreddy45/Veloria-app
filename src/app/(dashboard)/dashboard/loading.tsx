import { Skeleton } from "@/components/ui/skeleton";

const CARD = "rounded-[22px] border border-border bg-card p-4 sm:p-6";

// The Overview tab in outline (heading, tabs, up next + target, work queue +
// race and schedule, the figures), so nothing jumps when the real page streams in.
export default function DashboardLoading() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-5" aria-busy="true" aria-label="Loading your dashboard">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="mt-2 h-9 w-full max-w-[420px] sm:h-11" />
        </div>
        <div className="flex gap-2.5">
          <Skeleton className="h-11 w-[72px] rounded-xl sm:w-40" />
          <Skeleton className="h-11 w-32 rounded-xl" />
        </div>
      </div>
      <div className="flex h-12 items-center gap-5 border-b border-border">
        {["w-16", "w-10", "w-14", "w-16", "w-12"].map((w, i) => (
          <Skeleton key={i} className={`h-4 ${w}`} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Skeleton className="h-[264px] rounded-[22px] lg:col-span-7" />
        <Skeleton className="h-[264px] rounded-[22px] max-lg:order-3 lg:col-span-5" />
        <div className={`${CARD} max-lg:order-2 lg:col-span-7`}>
          <Skeleton className="h-5 w-36" />
          <div className="mt-5 flex flex-col gap-2.5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-[54px] w-full rounded-xl" />
            ))}
          </div>
        </div>
        <div className={`${CARD} max-lg:order-4 lg:col-span-5`}>
          <Skeleton className="h-5 w-24" />
          <div className="mt-5 flex flex-col gap-2.5">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-[68px] w-full rounded-xl" />
            ))}
          </div>
        </div>
        <Skeleton className="h-[120px] rounded-[22px] max-lg:order-5 lg:col-span-12" />
      </div>
    </div>
  );
}
