"use client"

import * as React from "react"
import Link from "next/link"
import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look"

// The app's table look (owner's design, 1 Jan 2027; src/lib/ui/workspace-look.ts):
//   headings   small capitals (11.25px) on a faint band, a line above and below;
//   rows       divided by one hairline, 52px at least; a row whose first cell
//              has two lines (<RowTitle>) comes to 64px;
//   cells      13px, a shade softer than the ink; names and money in <b> or
//              <RowTitle> are full ink;
//   edges      the first and last cell line up with the card's 22px padding;
//   the end    a row that opens something ends in <TableRowChevron>.
// A Table draws no box of its own: put it in a ListCard (<ListBody>) or a
// SectionCard, see src/components/ui/list-card.tsx. A wide table scrolls
// sideways inside that card, on a phone too.
//
// The colours are the --look-* variables of the staff content area
// (globals.css, "Interactive design"); outside it they fall back to the theme
// tokens. The portals use table-classic.tsx, not this file.

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        // The cell size lives here, not on the cells: a cell that names its
        // own size (text-meta, text-detail…) keeps it.
        className={cn("w-full caption-bottom text-[13px]", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-y [&_tr]:border-[color:var(--look-rule,var(--border))] [&_tr]:hover:bg-transparent", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      // Cell colour and weight are inherited from here, so a cell's own
      // colour or weight class wins without a fight.
      className={cn("font-[490] text-[color:var(--look-cell,var(--foreground))] [&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "hover:bg-[color:var(--look-hover,var(--muted))] data-[state=selected]:bg-primary/5 border-b border-[color:var(--look-rule,var(--border))] transition-premium",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        // text-[11.25px], not text-meta: tailwind-merge takes a named size for a
        // colour and would drop the colour beside it.
        "h-[41px] px-3 text-left align-middle text-[11.25px] font-[650] uppercase tracking-[0.038em] whitespace-nowrap text-[#756972] dark:text-muted-foreground bg-[color:var(--look-band,transparent)] first:pl-[15px] last:pr-[15px] sm:first:pl-[22px] sm:last:pr-[22px] [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-[52px] px-3 py-3 align-middle whitespace-nowrap first:pl-[15px] last:pr-[15px] sm:first:pl-[22px] sm:last:pr-[22px] [&_b]:font-[645] [&_b]:text-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-sm", className)}
      {...props}
    />
  )
}

/**
 * The first cell's words: a bold name over a soft second line (an id, a venue,
 * a phone). Put an initials circle or a small picture in `lead`. With two
 * lines the row comes to the design's 64px.
 *
 *   <TableCell><RowTitle lead={<Face name={c.name} />} sub={c.phone}>{c.name}</RowTitle></TableCell>
 */
function RowTitle({
  lead,
  sub,
  href,
  className,
  children,
}: {
  /** Before the words: an initials circle, an icon tile, a thumbnail. */
  lead?: React.ReactNode
  /** The soft second line. */
  sub?: React.ReactNode
  /** Makes the name a link. */
  href?: string
  className?: string
  children: React.ReactNode
}) {
  const name =
    href !== undefined ? (
      // tap-exempt + ::before: the link keeps its one line of type, and its
      // tap area is the whole two-line block plus 11px above and below (41px
      // at least). The ::before hangs off the block below, not off the link,
      // so the link's own truncation does not clip it.
      <Link
        href={href}
        className={cn(
          LOOK_ROW_NAME,
          "tap-exempt truncate outline-none before:absolute before:inset-x-0 before:-inset-y-[11px] hover:text-primary focus-visible:underline",
        )}
      >
        {children}
      </Link>
    ) : (
      <span className={cn(LOOK_ROW_NAME, "truncate")}>{children}</span>
    )
  return (
    <span data-slot="row-title" className={cn("flex min-w-0 items-center gap-[11px] text-left", className)}>
      {lead}
      <span className="relative min-w-0 max-w-[270px]">
        {name}
        {sub != null && <span className={cn(LOOK_ROW_SUB, "truncate")}>{sub}</span>}
      </span>
    </span>
  )
}

/**
 * The last cell of a row that opens something: a small chevron. With `href`
 * it is a link of its own (give it a `label`, "Open Rishi's birthday");
 * without, a quiet mark for a row that is already clickable.
 */
function TableRowChevron({
  href,
  label = "Open",
  className,
}: {
  href?: string
  label?: string
  className?: string
}) {
  const box =
    "relative inline-grid size-7 place-items-center rounded-[7px] text-[#8d8288] transition-colors before:absolute before:-inset-2 dark:text-muted-foreground"
  return (
    <td data-slot="table-cell" className={cn("w-[34px] py-0 pl-3 pr-[15px] text-right align-middle sm:pr-[22px]", className)}>
      {href !== undefined ? (
        <Link href={href} aria-label={label} title={label} className={cn(box, "tap-exempt hover:bg-accent hover:text-primary")}>
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : (
        <span aria-hidden className={box}>
          <ChevronRight className="size-4" />
        </span>
      )}
    </td>
  )
}

/**
 * The same chevron without its own cell: for a table that draws its cells
 * itself (a <DataTable> column, the "actions" column beside a row menu).
 *
 *   { id: "actions", cell: ({ row }) => <RowOpen href={`/invoices/${row.original.id}`} label="Open invoice" /> }
 */
function RowOpen({ href, label = "Open", className }: { href: string; label?: string; className?: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      data-slot="row-open"
      className={cn(
        "tap-exempt relative inline-grid size-7 shrink-0 place-items-center rounded-[7px] text-[#8d8288] outline-none transition-colors before:absolute before:-inset-2 hover:bg-accent hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/60 dark:text-muted-foreground",
        className,
      )}
    >
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  )
}

export {
  Table,
  RowTitle,
  RowOpen,
  TableRowChevron,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
