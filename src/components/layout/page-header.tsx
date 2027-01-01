import type React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Hue } from "@/lib/ui/hues";
import type { ModuleKey } from "@/config/modules";
import { ModuleChip, ModuleEyebrow } from "@/components/layout/module-chip";
import { MorphIn } from "@/components/motion/morph-in";
import { LOOK_DESCRIPTION, LOOK_EYEBROW, LOOK_HEADING_ROW, LOOK_TITLE } from "@/lib/ui/workspace-look";

// ============================================================
// PageHeader: the one header every page under src/app/(dashboard) uses.
// ------------------------------------------------------------
// The look is the owner's design file of 1 Jan 2027, written down in
// src/lib/ui/workspace-look.ts:
//
//   eyebrow                       only when the page passes one, as written
//   Title [?]           [buttons]  one row; the buttons are centred on the
//   description                    title block
//   meta row                      `children`, only when `actions` is passed
//
// - A large serif title (Newsreader). No dot after it, no module chip and no
//   automatic line above it.
// - The eyebrow sits above the row, so the buttons line up with the title
//   block whether or not the page has one.
// - The title block is as wide as the title. The description and the meta row
//   take the block's width without widening it, so a long description never
//   pushes the buttons onto a second row.
// - When the buttons do not fit beside the title they move below it as one
//   row; they are never clipped and the page never scrolls sideways.
// - On a phone the header stacks: title, description, then the buttons in a
//   row that wraps, starting at the left edge.
//
// `classic` draws the header as it was before the new look, class for class:
// module chip, automatic eyebrow and all. The customer, vendor and venue-owner
// portals pass it, so they do not move by a pixel. So do /sales/dashboard and
// the Sales sprint pages: the owner designed those before the new look and
// asked for them to stay as they are.
// Everything from PAGE_HEADER_CLASSES down to the classic branch of PageHeader
// is that old header; change it only together with those pages.
//
// Classic only: the module chip is NOT chosen by the page. ModuleChip resolves
// it from the current route through src/config/modules.ts, longest prefix
// first; `module` forces another module's chip, `module={false}` none. A
// classic header always has an eyebrow: its own or, when it passes none, its
// module's name (ModuleEyebrow).
//
// Colours: --primary is wine. Chip colours live only in src/lib/ui/hues.ts.
// ============================================================

/**
 * @deprecated The header chip's hue comes from src/config/modules.ts; the
 * `accent` prop is ignored. Kept as an alias so existing call sites still
 * type-check until the call-site cleanup removes them.
 */
export type HeaderAccent = Hue;

/**
 * The CLASSIC header's class strings (see `classic`), exported so
 * PageHeaderSkeleton's classic branch draws exactly the same boxes and the two
 * cannot drift. Full literals (Tailwind only generates classes it can read in
 * the source).
 */
export const PAGE_HEADER_CLASSES = {
  // min-w-0 on the wrapper AND the title column: without it a long unbroken
  // title (or a wide action button) sets the flex basis and pushes the whole
  // page into a horizontal scroll on a 375px screen. sm:flex-wrap plus a
  // minimum title width: a dense action row (lead detail has nine controls)
  // must wrap BELOW the title, never crush it into letter-by-letter breaks.
  root: "relative flex min-w-0 flex-col gap-4 pb-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between",
  // With an action cluster the cluster centres on the title block instead of
  // sitting on its baseline.
  rootWithActions:
    "relative flex min-w-0 flex-col gap-4 pb-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between",
  titleColumn: "min-w-0 space-y-2 sm:min-w-[280px] sm:flex-1",
  eyebrow: "text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground",
  // items-start: the 40px chip lines up with the h1's first line (39px at
  // sm and above) and stays there when a long title wraps.
  titleRow: "flex min-w-0 items-start gap-2.5",
  // The chip's own spacing, on top of the row gap (which also spaces the help
  // "?"), so chip-to-title is 14px.
  chip: "mr-1",
  // The chip's box: IconChip size "lg".
  chipBox: "size-10 rounded-xl",
  title: "large-title min-w-0 break-words text-h2 leading-tight text-foreground sm:text-h1",
  // self-center keeps the "?" centred on the title, as it was before the row
  // switched to items-start for the chip.
  help: "shrink-0 self-center",
  description: "max-w-2xl text-body leading-relaxed text-muted-foreground sm:text-copy",
  // `children` when the page also passes `actions`.
  meta: "flex flex-wrap items-center gap-2 empty:hidden",
  // `children` when the page passes no `actions` (unchanged right-side slot).
  // Actions wrap AND each child may shrink, so a header with three buttons
  // stacks into rows instead of running off a 375px screen.
  children: "relative flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto",
  // The action cluster. shrink-0 keeps it on one line beside the title; when
  // it does not fit beside a 280px title column, the root's flex-wrap moves the
  // whole cluster below the title block. max-w-full caps it at the content
  // width so it can never be clipped or scroll sideways.
  actions: "flex max-w-full shrink-0 items-center gap-2",
  // When nothing in the slot is clickable (every pill filtered out by
  // permissions, a menu that rendered nothing) the slot disappears instead of
  // leaving an empty box and its gap.
  actionsAutoHide: "[&:not(:has(a,button))]:hidden",
} as const;

const C = PAGE_HEADER_CLASSES;

/**
 * The header's class strings in the new look, exported so PageHeaderSkeleton
 * draws exactly the same boxes. Built from src/lib/ui/workspace-look.ts. Text
 * sizes are joined with a space, never passed through cn() beside a colour.
 */
export const PAGE_HEADING_CLASSES = {
  root: "relative min-w-0",
  // Above the row, at the content edge.
  eyebrow: `${LOOK_EYEBROW} mb-1.5`,
  // LOOK_HEADING_ROW centres the buttons on the title block, as the design does.
  row: LOOK_HEADING_ROW,
  // Kept for PageHeaderSkeleton and older callers: the row is centred with or
  // without text under the title, so this adds nothing.
  rowTop: "",
  // flex-auto: the block's natural width is its title, and it takes the room
  // that is left. On a phone it is a full row of its own, so the buttons
  // always start a new row under the description.
  block: "min-w-0 max-sm:basis-full sm:flex-auto",
  // With a description or a meta row the block keeps room for readable lines;
  // a crowd of buttons wraps below it rather than squeezing it.
  blockWithText: "sm:min-w-[280px]",
  // The help "?" must not be pushed off-screen by a long title, so the title
  // takes the min-w-0/wrap and the hint stays shrink-0.
  titleRow: "flex min-w-0 items-center gap-2",
  title: LOOK_TITLE,
  help: "shrink-0",
  // w-0 min-w-full: as wide as the block, but adds nothing to the block's own
  // natural width (a percentage minimum counts as zero there), so the block
  // stays as wide as its title. The <p> is that full-width box; the text
  // inside keeps LOOK_DESCRIPTION's own line length.
  description: "mt-1 w-0 min-w-full",
  descriptionText: `block ${LOOK_DESCRIPTION}`,
  // `children` when the page also passes `actions`.
  meta: "mt-2.5 flex w-0 min-w-full flex-wrap items-center gap-2 empty:hidden",
  // `children` when the page passes no `actions`: the page's own buttons.
  // They wrap, and each may shrink, so three buttons stack into rows instead
  // of running off a 390px screen. Right-aligned beside the title; from the
  // left edge when they sit under it on a phone.
  children: "flex min-w-0 max-w-full flex-wrap items-center gap-2 empty:hidden sm:justify-end",
  // The action cluster. shrink-0 keeps it on one line beside the title; when
  // it does not fit the row's flex-wrap moves the whole cluster below, where
  // max-w-full caps it at the content width so its own list can wrap.
  actions: "flex max-w-full shrink-0 items-center gap-2",
  // When nothing in the slot is clickable (every pill filtered out by
  // permissions, a menu that rendered nothing) the slot disappears instead of
  // leaving an empty box and its gap.
  actionsAutoHide: "[&:not(:has(a,button))]:hidden",
} as const;

const L = PAGE_HEADING_CLASSES;

interface PageHeaderProps {
  title: string;
  /** Supporting copy under the title. ReactNode (not just string) so callers can
   * inline links/emphasis instead of flattening rich content to a template string. */
  description?: React.ReactNode;
  /**
   * One quiet line above the title: where you are, a date, a few counts. Shown
   * as written, in sentence case, and only when the page passes it. (A
   * `classic` header draws it in small capitals and, when it is omitted, puts
   * the module's name there.)
   */
  eyebrow?: React.ReactNode;
  /**
   * Classic only: the module whose chip to show, or `false` for none. The new
   * look has no chip, so the prop is accepted and ignored there.
   */
  module?: ModuleKey | false;
  /**
   * The page's action cluster, normally `<QuickActions … />`. It sits right of
   * the title, level with it, and moves below it as one row when it does not
   * fit. When it is passed, `children` render as a meta row under the
   * description instead of beside the actions.
   */
  actions?: React.ReactNode;
  /**
   * Draw the header as it was before the new look (module chip, automatic
   * eyebrow, the old type), class for class. Only for the pages the owner had
   * already signed off with that header.
   */
  classic?: boolean;
  /** @deprecated Ignored. The header has no icon of the page's choosing. */
  icon?: LucideIcon;
  /** @deprecated Ignored. The header has no accent colour of the page's choosing. */
  accent?: HeaderAccent;
  /**
   * Without `actions`: right-side controls (unchanged behaviour).
   * With `actions`: a meta row under the description.
   */
  children?: React.ReactNode;
  /** Optional help hint rendered as a "?" next to the title. */
  help?: React.ReactNode;
  /** @deprecated No-op. The header always sits on the plain canvas. */
  aura?: boolean;
  /**
   * Shared-element morph id: when the previous page was left by clicking an
   * element with the same data-morph (a list row's title), the title glides
   * from there into this heading. See lib/ui/morph.ts.
   */
  morphId?: string;
  className?: string;
}

export function PageHeader({
  title,
  description,
  eyebrow,
  module: moduleKey,
  actions,
  classic = false,
  children,
  help,
  morphId,
  className,
}: PageHeaderProps) {
  const hasActions = Boolean(actions);
  const heading = morphId ? <MorphIn id={morphId}>{title}</MorphIn> : title;

  if (classic) {
    return (
      <div className={cn(hasActions ? C.rootWithActions : C.root, className)}>
        <div className={C.titleColumn}>
          {eyebrow ? (
            <div className={C.eyebrow}>{eyebrow}</div>
          ) : (
            <ModuleEyebrow module={moduleKey} title={title} className={C.eyebrow} />
          )}
          {/* The help "?" must not be pushed off-screen by a long title, so the
              title takes the min-w-0/wrap and the hint stays shrink-0. */}
          <div className={C.titleRow}>
            <ModuleChip module={moduleKey} className={C.chip} />
            <h1 className={C.title}>{heading}</h1>
            {help && <span className={C.help}>{help}</span>}
          </div>
          {description && <p className={C.description}>{description}</p>}
          {hasActions && children && <div className={C.meta}>{children}</div>}
        </div>
        {hasActions ? (
          <div className={cn(C.actions, C.actionsAutoHide)}>{actions}</div>
        ) : (
          children && <div className={C.children}>{children}</div>
        )}
      </div>
    );
  }

  const hasMeta = hasActions && Boolean(children);
  const hasTextBelow = Boolean(description) || hasMeta;

  // data-part marks the pieces for tests/e2e/header-geometry.spec.ts.
  return (
    <div data-slot="page-header" className={cn(L.root, className)}>
      {eyebrow && (
        <div data-part="eyebrow" className={L.eyebrow}>
          {eyebrow}
        </div>
      )}
      <div data-part="row" className={L.row}>
        <div className={hasTextBelow ? `${L.block} ${L.blockWithText}` : L.block}>
          <div className={L.titleRow}>
            <h1 className={L.title}>{heading}</h1>
            {help && <span className={L.help}>{help}</span>}
          </div>
          {description && (
            <p className={L.description}>
              <span className={L.descriptionText}>{description}</span>
            </p>
          )}
          {hasMeta && <div className={L.meta}>{children}</div>}
        </div>
        {hasActions ? (
          <div data-part="actions" className={`${L.actions} ${L.actionsAutoHide}`}>
            {actions}
          </div>
        ) : (
          children && (
            <div data-part="actions" className={L.children}>
              {children}
            </div>
          )
        )}
      </div>
    </div>
  );
}
