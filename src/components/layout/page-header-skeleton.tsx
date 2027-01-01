import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PAGE_HEADER_CLASSES as C, PAGE_HEADING_CLASSES as L } from "@/components/layout/page-header";

// ============================================================
// PageHeaderSkeleton: PageHeader's shape while a route loads.
// ------------------------------------------------------------
// Built from PageHeader's own exported class strings (eyebrow, row, title
// block, title row, description and meta boxes, action slot), so the placeholder and the
// settled header cannot drift: the title box lands where the h1 will, at
// every width.
//
// The new look has no module chip and no automatic line above the title, so
// by default this draws a title box, one description line and nothing else.
// A route whose settled header differs says so:
//   eyebrow         the page passes an `eyebrow` (one line, 18px);
//   eyebrowLines    2 for an eyebrow of counts that wraps on a phone
//                   (bookings, contacts, pipeline); passing it implies an
//                   eyebrow;
//   description     false for a header with no description;
//   meta            a meta row under the description;
//   actions         how many buttons the settled header shows. Only reserve
//                   pills that really arrive; a placeholder button that never
//                   does reads as jank.
//
// `classic` draws the skeleton of the classic PageHeader (module chip, an
// eyebrow on every header), unchanged, for a route whose page passes
// `classic` to PageHeader.
// ============================================================

export interface PageHeaderSkeletonProps {
  /** Pill placeholders in the action slot. 0 (the default) for a header with no actions. */
  actions?: number;
  /** A meta-row placeholder under the description (pages that pass `children` with `actions`). */
  meta?: boolean;
  /**
   * The eyebrow placeholder. Off by default, as the header draws an eyebrow
   * only when the page passes one; on when `eyebrowLines` is given. (Classic:
   * on by default, since every classic header has an eyebrow.)
   */
  eyebrow?: boolean;
  /**
   * How many lines the eyebrow takes below sm. 2 for an eyebrow of counts that
   * wraps on a phone (a `flex-wrap gap-y-1` row). From sm up the eyebrow is
   * one line either way.
   */
  eyebrowLines?: 1 | 2;
  /** The description line. On by default; false for a header that has none. */
  description?: boolean;
  /** The classic header's skeleton (see PageHeader's `classic`). */
  classic?: boolean;
  className?: string;
}

export function PageHeaderSkeleton({
  actions = 0,
  meta = false,
  eyebrow,
  eyebrowLines,
  description = true,
  classic = false,
  className,
}: PageHeaderSkeletonProps) {
  const pills = Math.max(0, Math.floor(actions));

  if (classic) {
    return (
      <ClassicSkeleton
        pills={pills}
        meta={meta}
        eyebrow={eyebrow ?? true}
        eyebrowLines={eyebrowLines ?? 1}
        className={className}
      />
    );
  }

  const hasEyebrow = eyebrow ?? eyebrowLines !== undefined;
  const hasTextBelow = description || meta;

  // data-part marks the pieces for tests/e2e/header-geometry.spec.ts, as in PageHeader.
  return (
    <div aria-busy="true" data-slot="page-header-skeleton" className={cn(L.root, className)}>
      <span className="sr-only">Loading…</span>
      {hasEyebrow &&
        (eyebrowLines === 2 ? (
          // Below sm: two 13px lines at line-height 1.375 (18px each) and the
          // eyebrow row's 4px gap, 40px in all. From sm up: one line.
          <div data-part="eyebrow" className={`${L.eyebrow} flex h-10 flex-col justify-center gap-1.5 sm:h-[18px]`}>
            <Skeleton className="h-2.5 w-40 rounded-full" />
            <Skeleton className="h-2.5 w-24 rounded-full sm:hidden" />
          </div>
        ) : (
          // h-[18px] is the eyebrow's line box (13px text at line-height 1.375).
          <div data-part="eyebrow" className={`${L.eyebrow} flex h-[18px] items-center`}>
            <Skeleton className="h-2.5 w-40 rounded-full" />
          </div>
        ))}
      <div data-part="row" className={L.row}>
        <div className={hasTextBelow ? `${L.block} ${L.blockWithText}` : L.block}>
          <div className={L.titleRow}>
            {/* The h1's line box: 30px type below sm, 33 to 46px with the
                window from sm up, at line-height 1.1. data-skeleton-part marks
                it for header-geometry.spec.ts, which checks that it sits where
                the settled h1 lands. */}
            <Skeleton
              data-skeleton-part="title"
              className="h-[33px] w-40 max-w-full rounded-lg sm:h-[calc(clamp(33px,2.6vw,46px)*1.1)] sm:w-56"
            />
          </div>
          {description && (
            // One description line (13px type below sm, 14px above, at line-height 1.45).
            <div className={`${L.description} flex h-[19px] items-center sm:h-5`}>
              <Skeleton className="h-3 w-96 max-w-full rounded-full" />
            </div>
          )}
          {meta && (
            <div className={L.meta}>
              <Skeleton className="h-8 w-40 rounded-lg" />
            </div>
          )}
        </div>
        {pills > 0 && (
          // flex-wrap here because the placeholders sit directly in the slot;
          // in the real header the pill list inside the slot does the wrapping.
          <div data-part="actions" className={cn(L.actions, "flex-wrap")}>
            {Array.from({ length: pills }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-32 rounded-[10px] pointer-coarse:h-11" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Classic
// ---------------------------------------------------------------------------
// The skeleton as it was before the new look, for the classic PageHeader:
// a module-chip placeholder at sm and above (hidden below sm, like the chip),
// and an eyebrow on every header. The title box's top is the eyebrow's height
// plus the column's 8px gap, so the eyebrow placeholder must be as tall as the
// real eyebrow (11px text at line-height 1.45; two lines and a 4px gap for an
// eyebrow of counts on a phone).

function ClassicSkeleton({
  pills,
  meta,
  eyebrow,
  eyebrowLines,
  className,
}: {
  pills: number;
  meta: boolean;
  eyebrow: boolean;
  eyebrowLines: 1 | 2;
  className?: string;
}) {
  return (
    <div
      aria-busy="true"
      data-slot="page-header-skeleton"
      className={cn(pills > 0 ? C.rootWithActions : C.root, className)}
    >
      <span className="sr-only">Loading…</span>
      <div className={C.titleColumn}>
        {eyebrow &&
          (eyebrowLines === 2 ? (
            // Below sm: two 11px lines at line-height 1.45 (16px each) and the
            // eyebrow row's 4px gap, 36px in all. From sm up: one line.
            <div className="flex h-9 flex-col justify-center gap-1 sm:h-4">
              <Skeleton className="h-2.5 w-40 rounded-full" />
              <Skeleton className="h-2.5 w-24 rounded-full sm:hidden" />
            </div>
          ) : (
            // h-4 is the eyebrow's line box (11px text at line-height 1.45).
            <div className="flex h-4 items-center">
              <Skeleton className="h-2.5 w-40 rounded-full" />
            </div>
          ))}
        <div className={C.titleRow}>
          <Skeleton className={cn("hidden shrink-0 sm:block", C.chipBox, C.chip)} />
          {/* The h1's line box: 26px type below sm, 34px at sm and above. */}
          <Skeleton data-skeleton-part="title" className="h-8 w-56 max-w-full rounded-xl sm:h-10 sm:w-72" />
        </div>
        {/* One description line (13px/14px type at leading-relaxed). */}
        <div className="flex h-5 items-center sm:h-6">
          <Skeleton className="h-3.5 w-96 max-w-full rounded-full" />
        </div>
        {meta && (
          <div className={C.meta}>
            <Skeleton className="h-8 w-40 rounded-lg" />
          </div>
        )}
      </div>
      {pills > 0 && (
        // flex-wrap here because the placeholders sit directly in the slot;
        // in the real header the pill list inside the slot does the wrapping.
        <div className={cn(C.actions, "flex-wrap")}>
          {Array.from({ length: pills }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-36 rounded-xl pointer-coarse:h-11" />
          ))}
        </div>
      )}
    </div>
  );
}
