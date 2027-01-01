import { Skeleton } from "@/components/ui/skeleton";
import { LOOK_CARD, LOOK_LIST_CARD } from "@/lib/ui/workspace-look";
import { PageHeaderSkeleton } from "@/components/layout/page-header-skeleton";

// ============================================================
// List and board skeletons, streamed by a route's `loading.tsx` so the
// shell paints instantly on navigation instead of blocking on the data query.
// ------------------------------------------------------------
// The header is PageHeaderSkeleton: the same boxes the real PageHeader draws
// (title line box, description, and an eyebrow line where the route asks for
// one), so the title does not jump when the page replaces the skeleton.
//
// Only the route knows what its settled header shows, so each route sets its
// action-slot placeholders with `headerActions` (none unless it passes a count),
// `headerMeta` when the header has a meta row under the description,
// `headerEyebrow` when its page passes an eyebrow (the header draws one only
// then), and `headerEyebrowLines={2}` when that eyebrow of counts wraps on a
// phone. A placeholder button that never arrives points the eye at the wrong
// place.
// The body stays generic: action pills live in the header, never in a row
// inside the body.
//
// The list body has the list card's shape (src/components/ui/list-card.tsx):
// one box holding the search row, the heading band, the rows and the page
// controls at the heights the settled DataTable draws them, so nothing jumps.
// A phone gets the search box and row cards, as the settled list does. A route
// whose list has a tab row on top passes `tabs`.
// ============================================================

interface HeaderSkeletonOptions {
  /**
   * Pill placeholders in the header's action slot: how many actions the
   * route's settled header shows. Defaults to 0, like PageHeaderSkeleton: a
   * route whose header has a button says so (contracts, bd/leads and bd/deals
   * pass 1), and one with none (payments, bd/properties) reserves nothing.
   */
  headerActions?: number;
  /**
   * A meta-row placeholder under the description, for a header that passes
   * `actions` and also renders `children` (they become a row of links and
   * notes there).
   */
  headerMeta?: boolean;
  /**
   * Lines the header's eyebrow takes below sm: 2 for an eyebrow of counts that
   * wraps on a phone, so the title box keeps the settled h1's top there.
   */
  headerEyebrowLines?: 1 | 2;
  /**
   * The eyebrow placeholder. Off by default, as PageHeaderSkeleton's is: the
   * header draws an eyebrow only when the page passes one. A route whose
   * settled header has one says so (payments, invoices, bd/leads); passing
   * `headerEyebrowLines` implies it.
   */
  headerEyebrow?: boolean;
}

export interface ListSkeletonProps extends HeaderSkeletonOptions {
  /** Table rows to draw. */
  rows?: number;
  /** The settled list has a tab row at the top of its card. */
  tabs?: boolean;
}

/** Generic list/table page skeleton. */
export function ListSkeleton({
  rows = 8,
  tabs = false,
  headerActions = 0,
  headerMeta = false,
  headerEyebrowLines,
  headerEyebrow,
}: ListSkeletonProps) {
  return (
    <div className="space-y-5">
      <PageHeaderSkeleton
        actions={headerActions}
        meta={headerMeta}
        eyebrow={headerEyebrow}
        eyebrowLines={headerEyebrowLines}
      />

      <div className={LOOK_LIST_CARD} aria-hidden>
        {tabs && (
          <div className="flex h-12 items-center gap-[17px] border-b border-border md:h-[54px] md:gap-6 md:px-[19px]">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-4 w-16 rounded-md" />
            ))}
          </div>
        )}

        {/* Search and tools */}
        <div className="flex flex-wrap items-center gap-2 py-3 md:px-[18px] md:py-[14px]">
          <Skeleton className="h-10 w-full rounded-[10px] md:h-[38px] md:max-w-[410px] md:flex-1" />
          <Skeleton className="h-10 w-28 rounded-[10px] md:ml-auto md:h-[38px]" />
          <Skeleton className="h-10 w-28 rounded-[10px] md:h-[38px]" />
        </div>

        {/* Phone: one card per row */}
        <div className="space-y-2.5 md:hidden">
          {Array.from({ length: Math.min(rows, 4) }, (_, i) => (
            <Skeleton key={i} className="h-[132px] rounded-2xl" />
          ))}
        </div>

        {/* Laptop: the heading band, then the rows */}
        <div className="hidden border-t border-border md:block">
          <div className="flex h-[39px] items-center gap-4 border-b border-border bg-muted/30 px-[19px]">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-20" />
            <Skeleton className="ml-auto h-3 w-16" />
          </div>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex h-[55px] items-center gap-4 border-b border-border px-[19px] last:border-0">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="size-7 rounded-md" />
            </div>
          ))}
        </div>

        {/* Page controls */}
        <div className="flex items-center gap-2 py-3 md:gap-3.5 md:border-t md:border-border md:px-5 md:py-3.5">
          <Skeleton className="mr-auto h-3.5 w-24" />
          <Skeleton className="h-10 w-24 rounded-lg md:h-[34px]" />
          <Skeleton className="size-10 rounded-lg md:size-[34px]" />
          <Skeleton className="size-10 rounded-lg md:size-[34px]" />
        </div>
      </div>
    </div>
  );
}

export interface BoardSkeletonProps extends HeaderSkeletonOptions {
  /** Board columns to draw. */
  columns?: number;
}

/** Kanban/board skeleton (pipeline + BD deal board). */
export function BoardSkeleton({
  columns = 5,
  headerActions = 0,
  headerMeta = false,
  headerEyebrowLines,
  headerEyebrow,
}: BoardSkeletonProps) {
  return (
    <div className="space-y-5">
      <PageHeaderSkeleton
        actions={headerActions}
        meta={headerMeta}
        eyebrow={headerEyebrow}
        eyebrowLines={headerEyebrowLines}
      />
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: columns }).map((_, c) => (
          <div key={c} className="w-72 shrink-0 space-y-3">
            <Skeleton className="h-6 w-40" />
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className={`${LOOK_CARD} space-y-2 p-3`}>
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
