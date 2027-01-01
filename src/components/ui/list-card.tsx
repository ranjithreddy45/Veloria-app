// ============================================================
// The list card and the section card: the two boxes a page is built from.
// ------------------------------------------------------------
// Every class comes from src/lib/ui/workspace-look.ts (the owner's design of
// 1 Jan 2027). No "use client" and no hooks, so every piece works in a server
// page and in a client component alike.
//
// A LIST is ONE card. Its children stack with no gaps, in this order:
//
//   <ListCard>
//     <ListTabs label="Invoices" end={<ViewSwitch />}>
//       <ListTab href="/invoices" active count={140}>All</ListTab>
//       <ListTab href="/invoices?status=OVERDUE" count={8}>Overdue</ListTab>
//     </ListTabs>
//     <ListToolbar end={<button className={listToolClass()}>Export</button>}>
//       <ListSearch placeholder="Search invoices" value={q} onChange={(e) => setQ(e.target.value)} />
//       <button className={listToolClass(statusChosen)}>Status</button>
//     </ListToolbar>
//     <ListBody>
//       <Table>…</Table>
//     </ListBody>
//     <ListPager summary={listRange(page, 25, total)} page={page} pageCount={pages} onPage={setPage} />
//   </ListCard>
//
// Tabs, three ways (pick by what the tab does):
//   ListTab href="…"      a link; the open one gets aria-current="page".
//   ListTab onClick={…}   a button that narrows the list; aria-pressed.
//   ListTabsList + ListTabsTrigger   a real tablist: put them inside the
//                         existing <Tabs> root in place of TabsList /
//                         TabsTrigger (TabsContent stays as it is).
//
// A page that uses the shared <DataTable> needs none of this: DataTable draws
// itself as the list card. Hand it `tabs={<ListTabs>…</ListTabs>}` for the tab
// row and `toolbarStart` for filters. Inside a ListCard or SectionCard a
// DataTable goes flat, so there is never a card in a card.
//
// Everything else on a page sits in a section card:
//
//   <SectionCard title="Collections" action={<Link href="/collections" className={LOOK_LINK}>All events</Link>}>
//     …
//   </SectionCard>
//
// Rows that open something, inside a section card (pass `flush`):
//
//   <SectionCard title="Due next" flush>
//     <ListRow href="/finance/payment-runs" title="Upcoming payment run" sub="Prepare the next supplier batch." />
//     <ListRow href="/finance/obligations" lead={<Face name="Asha Rao" />} title="Asha Rao" sub="2 claims" />
//   </SectionCard>
//
// Text sizes here are written as text-[13px], which is safe inside cn(). Do
// not pass the app's named sizes (text-meta, text-body…) through `className`
// together with a text colour: tailwind-merge drops one of the two.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";
import {
  LOOK_CARD,
  LOOK_CARD_BODY,
  LOOK_CARD_HEAD,
  LOOK_CARD_PAD,
  LOOK_CARD_TITLE,
  LOOK_COUNT,
  LOOK_COUNT_OFF,
  LOOK_COUNT_ON,
  LOOK_FACE,
  LOOK_ICON_TILE,
  LOOK_LINE,
  LOOK_LIST_CARD,
  LOOK_LIST_CARD_FLUSH_PHONE,
  LOOK_PAGER,
  LOOK_ROW_NAME,
  LOOK_ROW_SUB,
  LOOK_SEARCH,
  LOOK_TAB,
  LOOK_TAB_OFF,
  LOOK_TAB_ON,
  LOOK_TAB_ROW,
  LOOK_TONES,
  LOOK_TOOL,
  LOOK_TOOL_ON,
  LOOK_TOOLBAR,
  lookToneFor,
  type LookTone,
} from "@/lib/ui/workspace-look";

export { LOOK_TOOL, LOOK_TOOL_ON };

/**
 * The class of a filter or tool button in a list toolbar (a dropdown trigger,
 * Export, Columns). `on` = its choice is narrowing the list right now.
 */
export function listToolClass(on?: boolean, className?: string): string {
  return cn(LOOK_TOOL, on && LOOK_TOOL_ON, className);
}

// ---- The card ---------------------------------------------------------------

/**
 * The one card a list lives in: a white card at every width; a wide table
 * scrolls sideways inside it. `flushOnPhone` is for a list that turns its rows
 * into separate cards on a phone: below md it then sits on the page with no
 * outer card. `data-frame` tells a DataTable inside it to drop its own frame.
 */
export function ListCard({
  className,
  flushOnPhone = false,
  ...props
}: React.ComponentProps<"div"> & { flushOnPhone?: boolean }) {
  return (
    <div
      data-slot="list-card"
      data-frame=""
      className={cn(LOOK_LIST_CARD, flushOnPhone && LOOK_LIST_CARD_FLUSH_PHONE, className)}
      {...props}
    />
  );
}

// ---- Tabs ---------------------------------------------------------------------

const TAB_SCROLLER =
  "flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] sm:gap-2 [&::-webkit-scrollbar]:hidden";
const TAB_ROW_WITH_END =
  "flex min-w-0 items-center gap-3 border-b border-[color:var(--look-rule,var(--border))] px-[10px] pt-[10px] pb-[9px] sm:px-[22px] sm:pt-4 sm:pb-[13px]";
const TAB_END = "flex shrink-0 items-center gap-2";

/** The small count beside a tab's word. Numbers get Indian digit grouping. */
export function ListCount({
  value,
  active,
  className,
}: {
  value: number | string;
  active?: boolean;
  className?: string;
}) {
  return (
    <span className={cn(LOOK_COUNT, active ? LOOK_COUNT_ON : LOOK_COUNT_OFF, className)}>
      {typeof value === "number" ? value.toLocaleString("en-IN") : value}
    </span>
  );
}

function hasLinkTab(children: React.ReactNode): boolean {
  return React.Children.toArray(children).some(
    (child) => React.isValidElement<{ href?: unknown }>(child) && child.props.href != null,
  );
}

export interface ListTabsProps {
  /** What the tabs choose between, for screen readers ("Invoices by status"). */
  label: string;
  /** Sits at the right end of the row and never scrolls away: a List / Board switch, a link. */
  end?: React.ReactNode;
  /**
   * "nav" for tabs that are links, "group" for tabs that are buttons. Worked
   * out from the tabs when left unset.
   */
  as?: "nav" | "group";
  className?: string;
  children: React.ReactNode;
}

/** The tab row at the top of the list card. Scrolls sideways on its own when the tabs do not fit. */
export function ListTabs({ label, end, as, className, children }: ListTabsProps) {
  const nav = (as ?? (hasLinkTab(children) ? "nav" : "group")) === "nav";
  const Row = nav ? "nav" : "div";
  const row = { "aria-label": label, role: nav ? undefined : "group" } as const;
  if (end == null) {
    return (
      <Row data-slot="list-tabs" {...row} className={cn(LOOK_TAB_ROW, className)}>
        {children}
      </Row>
    );
  }
  return (
    <div data-slot="list-tabs" className={cn(TAB_ROW_WITH_END, className)}>
      <Row {...row} className={TAB_SCROLLER}>
        {children}
      </Row>
      <div className={TAB_END}>{end}</div>
    </div>
  );
}

interface ListTabOwnProps {
  /** This tab is the open one. */
  active?: boolean;
  /** The number beside the word. Leave out (or pass null) for no count. */
  count?: number | string | null;
  /** A small icon before the word, already rendered and coloured. */
  icon?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}
type ListTabLinkProps = ListTabOwnProps & { href: string } & Omit<
    React.ComponentProps<typeof Link>,
    "href" | "className" | "children"
  >;
type ListTabButtonProps = ListTabOwnProps & { href?: undefined } & Omit<
    React.ComponentProps<"button">,
    "className" | "children"
  >;
export type ListTabProps = ListTabLinkProps | ListTabButtonProps;

/**
 * One tab. With `href` it is a link (the tab is kept in the address); without
 * it, a button for onClick. Extra props go to the link or the button.
 */
export function ListTab(props: ListTabProps) {
  const active = props.active ?? false;
  const cls = cn(LOOK_TAB, active ? LOOK_TAB_ON : LOOK_TAB_OFF, props.className);
  const inner = (
    <>
      {props.icon}
      {props.children}
      {props.count != null && <ListCount value={props.count} active={active} />}
    </>
  );
  if (props.href !== undefined) {
    const { active: _a, count: _c, icon: _i, className: _k, children: _ch, ...link } = props;
    void [_a, _c, _i, _k, _ch];
    return (
      <Link data-slot="list-tab" aria-current={active ? "page" : undefined} {...link} className={cls}>
        {inner}
      </Link>
    );
  }
  const { active: _a, count: _c, icon: _i, className: _k, children: _ch, href: _h, ...button } = props;
  void [_a, _c, _i, _k, _ch, _h];
  return (
    <button data-slot="list-tab" type="button" aria-pressed={active} {...button} className={cls}>
      {inner}
    </button>
  );
}

const TRIGGER =
  "group/tab font-[570] text-[#71636c] dark:text-muted-foreground data-[state=active]:bg-accent data-[state=active]:text-primary dark:data-[state=active]:text-primary disabled:pointer-events-none disabled:opacity-50";
const TRIGGER_COUNT = "group-data-[state=active]/tab:text-primary!";

/**
 * A real tablist in the list card's look. Use inside the existing <Tabs> root
 * in place of TabsList; `end` is the right-hand slot, as on ListTabs.
 */
export function ListTabsList({
  end,
  className,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & { end?: React.ReactNode }) {
  if (end == null) {
    return (
      <TabsPrimitive.List data-slot="list-tabs" className={cn(LOOK_TAB_ROW, className)} {...props}>
        {children}
      </TabsPrimitive.List>
    );
  }
  return (
    <div data-slot="list-tabs" className={cn(TAB_ROW_WITH_END, className)}>
      <TabsPrimitive.List className={TAB_SCROLLER} {...props}>
        {children}
      </TabsPrimitive.List>
      <div className={TAB_END}>{end}</div>
    </div>
  );
}

/** One tab of a ListTabsList. Takes the same `value` a TabsTrigger does, plus an optional count and icon. */
export function ListTabsTrigger({
  count,
  icon,
  className,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & {
  count?: number | string | null;
  icon?: React.ReactNode;
}) {
  return (
    <TabsPrimitive.Trigger data-slot="list-tab" className={cn(LOOK_TAB, TRIGGER, className)} {...props}>
      {icon}
      {children}
      {count != null && <ListCount value={count} className={TRIGGER_COUNT} />}
    </TabsPrimitive.Trigger>
  );
}

// ---- Search and filters -----------------------------------------------------------

export interface ListToolbarProps extends React.ComponentProps<"div"> {
  /** The right-hand tools (Export, Columns, a "…" menu). They drop to their own line on a phone. */
  end?: React.ReactNode;
}

/**
 * The row of search and filters. Children are the left side (the search box
 * first, then filter buttons); `end` is the right side. Both wrap.
 */
export function ListToolbar({ end, className, children, ...props }: ListToolbarProps) {
  return (
    <div data-slot="list-toolbar" className={cn(LOOK_TOOLBAR, className)} {...props}>
      {children}
      {end != null && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:w-full md:ml-auto">{end}</div>
      )}
    </div>
  );
}

export interface ListSearchProps extends Omit<React.ComponentProps<"input">, "type"> {
  /** Classes for the box around the input: its width. The input itself takes `inputClassName`. */
  className?: string;
  inputClassName?: string;
}

/**
 * The search box of a list. A plain input: pass `value` + `onChange` (or
 * `defaultValue` + `name` inside a form), and any other input prop. Give it an
 * aria-label when the placeholder is its only name.
 */
export function ListSearch({ className, inputClassName, placeholder = "Search", ...props }: ListSearchProps) {
  return (
    <div data-slot="list-search" className={cn("relative w-full min-w-0 md:max-w-[320px] md:flex-1", className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#766975] dark:text-muted-foreground"
        aria-hidden
      />
      <input
        type="search"
        enterKeyHint="search"
        placeholder={placeholder}
        aria-label={props["aria-label"] ?? placeholder}
        {...props}
        // 16px on a phone, or the page zooms in when the box is tapped.
        className={cn("text-base text-foreground", LOOK_SEARCH, inputClassName)}
      />
    </div>
  );
}

// ---- Rows and the strip under them ---------------------------------------------------

/**
 * Wraps the rows (a <Table>, a list of rows, an empty state). Draws the line
 * between the toolbar and the rows, and keeps the card's round corners when
 * it is the first or the last thing in the card.
 */
export function ListBody({ className, ...props }: React.ComponentProps<"div">) {
  // A body that was asked to scroll sideways (a wide table on a phone) clips to
  // the round corners by itself. The first/last `overflow-hidden` would win
  // over its plain `overflow-x-auto` and cut the table off, so it is left out.
  const scrollsSideways = /(?:^|\s)overflow-(?:x-)?(?:auto|scroll)(?:\s|$)/.test(className ?? "");
  return (
    <div
      data-slot="list-body"
      className={cn(
        // The line above the rows. A table's heading row draws its own, so
        // the line is dropped when a table is the first thing inside.
        "min-w-0 border-t border-[color:var(--look-rule,var(--border))] first:rounded-t-[12px] first:border-t-0 last:rounded-b-[12px] has-[>[data-slot=table-container]:first-child]:border-t-0 sm:first:rounded-t-[14px] sm:last:rounded-b-[14px]",
        !scrollsSideways && "first:overflow-hidden last:overflow-hidden",
        className,
      )}
      {...props}
    />
  );
}

/** A previous / next step button in the pager: 40px on a phone, 34px on a laptop. */
export const LIST_STEP =
  "inline-grid size-10 shrink-0 place-items-center rounded-[9px] border border-input bg-card text-foreground shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] outline-none transition-colors hover:border-primary/35 hover:bg-accent hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 md:size-[34px]";

/** "1–25 of 140" for the left end of the pager. `page` counts from 1. */
export function listRange(page: number, pageSize: number, total: number): string {
  if (total <= 0) return "0 results";
  const from = Math.min((Math.max(page, 1) - 1) * pageSize + 1, total);
  const to = Math.min(from + pageSize - 1, total);
  return `${from.toLocaleString("en-IN")}–${to.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`;
}

/** Any content in the strip under the rows (a total, a note, a "Load more"). */
export function ListFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="list-footer" className={cn(LOOK_PAGER, className)} {...props} />;
}

export interface ListPagerProps {
  /** The left end: "1–25 of 140" (see listRange). */
  summary?: React.ReactNode;
  /** The open page, counting from 1, and how many pages there are. */
  page: number;
  pageCount: number;
  /** Turn the page from a client component… */
  onPage?: (page: number) => void;
  /** …or give each page an address and the steps become links. */
  hrefFor?: (page: number) => string;
  /** Greys both steps out while a new page loads. */
  pending?: boolean;
  /** For screen readers: "Pages of invoices". */
  label?: string;
  /** Extra controls between the summary and the steps: a rows-per-page select. */
  children?: React.ReactNode;
  className?: string;
}

/** The strip under the rows: summary on the left, previous / next on the right. */
export function ListPager({
  summary,
  page,
  pageCount,
  onPage,
  hrefFor,
  pending = false,
  label = "Pages",
  children,
  className,
}: ListPagerProps) {
  const pages = Math.max(pageCount, 1);
  const step = (to: number, name: string, icon: React.ReactNode) => {
    const off = pending || to < 1 || to > pages;
    if (hrefFor && !off) {
      return (
        <Link href={hrefFor(to)} scroll={false} className={LIST_STEP} aria-label={name} title={name}>
          {icon}
        </Link>
      );
    }
    return (
      <button type="button" className={LIST_STEP} aria-label={name} title={name} disabled={off} onClick={() => onPage?.(to)}>
        {icon}
      </button>
    );
  };
  return (
    <nav data-slot="list-pager" aria-label={label} className={cn(LOOK_PAGER, className)}>
      <span className="mr-auto whitespace-nowrap tabular-nums">{summary}</span>
      {children}
      {step(page - 1, "Previous page", <ChevronLeft className="size-4" aria-hidden />)}
      <span className="whitespace-nowrap tabular-nums">
        <span className="max-sm:sr-only">Page </span>
        {page.toLocaleString("en-IN")} / {pages.toLocaleString("en-IN")}
      </span>
      {step(page + 1, "Next page", <ChevronRight className="size-4" aria-hidden />)}
    </nav>
  );
}

// ---- The section card ------------------------------------------------------------------

export interface SectionCardProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** The card's heading. Leave out for a card with no heading row. */
  title?: React.ReactNode;
  /** One quiet line under the title. */
  description?: React.ReactNode;
  /** A small coloured icon before the title, already rendered: <Wallet className="text-emerald-600" />. */
  icon?: React.ReactNode;
  /** The right end of the heading row: a link, a button, a select. */
  action?: React.ReactNode;
  /** No padding around the children: for a table or a list that runs edge to edge. */
  flush?: boolean;
  bodyClassName?: string;
}

/** A white card with a heading row, for everything on a page that is not the list. */
export function SectionCard({
  title,
  description,
  icon,
  action,
  flush = false,
  className,
  bodyClassName,
  children,
  ...props
}: SectionCardProps) {
  const head = title != null || action != null;
  return (
    <section data-slot="section-card" data-frame="" className={cn(LOOK_CARD, "min-w-0", className)} {...props}>
      {head && (
        <header className={LOOK_CARD_HEAD}>
          <div className="flex min-w-0 items-center gap-2">
            {icon != null && (
              <span aria-hidden className="flex shrink-0 items-center [&>svg]:size-[18px]">
                {icon}
              </span>
            )}
            <div className="min-w-0">
              {title != null && <h2 className={LOOK_CARD_TITLE}>{title}</h2>}
              {description != null && (
                <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{description}</p>
              )}
            </div>
          </div>
          {action != null && <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div>}
        </header>
      )}
      <div
        data-slot="section-card-body"
        className={cn(
          "min-w-0",
          !flush && (head ? LOOK_CARD_BODY : LOOK_CARD_PAD),
          flush && "overflow-hidden rounded-b-[12px] sm:rounded-b-[14px]",
          flush && !head && "rounded-t-[12px] sm:rounded-t-[14px]",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

// ---- Rows that open something, and initials -----------------------------------------------

/** Up to two initials of a name: "Diya Nair" → "DN", "Orion Labs" → "OL", "Ranjith" → "R". */
export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export interface FaceProps {
  /** The person's or company's name: gives the initials and, unless `tone` is set, the colour. */
  name: string | null | undefined;
  /** A steady key for the colour when names can repeat (an id, an email). */
  seed?: string;
  /** One of the design's pastel families. Left out, the name picks one and keeps it. */
  tone?: LookTone;
  className?: string;
}

/** The pastel initials circle beside a person's name (34px). Decorative: the name is written next to it. */
export function Face({ name, seed, tone, className }: FaceProps) {
  return (
    <span aria-hidden data-slot="face" className={cn(LOOK_FACE, LOOK_TONES[tone ?? lookToneFor(seed ?? name)], className)}>
      {initialsOf(name)}
    </span>
  );
}

/** A pastel square for an icon at the start of a row: <IconTile tone="gold"><Clock /></IconTile>. */
export function IconTile({
  tone = "pink",
  className,
  children,
}: {
  tone?: LookTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span aria-hidden data-slot="icon-tile" className={cn(LOOK_ICON_TILE, LOOK_TONES[tone], className)}>
      {children}
    </span>
  );
}

export interface ListRowProps {
  /** Before the words: <Face>, <IconTile>, a thumbnail. */
  lead?: React.ReactNode;
  /** The bold first line. */
  title: React.ReactNode;
  /** The soft second line. */
  sub?: React.ReactNode;
  /** Right of the words, before the mark: an amount, a badge, a date. */
  end?: React.ReactNode;
  /** The mark at the row's end: "arrow" (↗) for a row that goes to another page, "chevron" (›) for one that opens a record, false for none. */
  mark?: "arrow" | "chevron" | false;
  /** The row is a link… */
  href?: string;
  /** …or a button. With neither it is a plain row: no hover, and no mark unless asked for. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** For screen readers, when the two lines do not say what the row opens. */
  "aria-label"?: string;
  className?: string;
}

/** One row in a card that opens something: an icon or initials, two lines of words, a mark at the end. */
export function ListRow({ lead, title, sub, end, mark, href, onClick, className, ...aria }: ListRowProps) {
  const opens = href !== undefined || onClick !== undefined;
  const shown = mark ?? (opens ? "arrow" : false);
  const inner = (
    <>
      {lead}
      <span className="min-w-0 flex-1">
        <span className={cn(LOOK_ROW_NAME, "truncate")}>{title}</span>
        {sub != null && <span className={cn(LOOK_ROW_SUB, "truncate")}>{sub}</span>}
      </span>
      {end != null && <span className="flex shrink-0 items-center gap-2 text-[13px]">{end}</span>}
      {shown === "arrow" && <ArrowUpRight aria-hidden className="size-4 shrink-0 text-[#a09499]" />}
      {shown === "chevron" && <ChevronRight aria-hidden className="size-4 shrink-0 text-[#a09499]" />}
    </>
  );
  const cls = cn(LOOK_LINE, !opens && "hover:bg-transparent", className);
  if (href !== undefined) {
    return (
      <Link data-slot="list-row" href={href} className={cls} {...aria}>
        {inner}
      </Link>
    );
  }
  if (onClick !== undefined) {
    return (
      <button data-slot="list-row" type="button" onClick={onClick} className={cls} {...aria}>
        {inner}
      </button>
    );
  }
  return (
    <div data-slot="list-row" className={cls} {...aria}>
      {inner}
    </div>
  );
}
