// ============================================================
// The list card and the section card: the two boxes a page is built from.
// ------------------------------------------------------------
// Every class comes from src/lib/ui/workspace-look.ts (the look of /leads and
// /dashboard). No "use client" and no hooks, so every piece works in a server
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
//   <SectionCard title="Collections" icon={<Wallet className="text-emerald-600" />}
//     action={<Link href="/collections" className={LOOK_BUTTON}>Open</Link>}>
//     …
//   </SectionCard>
//
// Text sizes here are written as text-[13px], which is safe inside cn(). Do
// not pass the app's named sizes (text-meta, text-body…) through `className`
// together with a text colour: tailwind-merge drops one of the two.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";
import {
  LOOK_CARD,
  LOOK_CARD_HEAD,
  LOOK_CARD_TITLE,
  LOOK_COUNT,
  LOOK_COUNT_OFF,
  LOOK_COUNT_ON,
  LOOK_LIST_CARD,
  LOOK_PAGER,
  LOOK_SEARCH,
  LOOK_TAB,
  LOOK_TAB_OFF,
  LOOK_TAB_ON,
  LOOK_TAB_ROW,
  LOOK_TOOL,
  LOOK_TOOL_ON,
  LOOK_TOOLBAR,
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
 * The one card a list lives in. On a phone the list sits flush on the page,
 * as on /leads; from a tablet up it is one white card. `data-frame` tells a
 * DataTable inside it to drop its own frame.
 */
export function ListCard({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="list-card" data-frame="" className={cn(LOOK_LIST_CARD, className)} {...props} />;
}

// ---- Tabs ---------------------------------------------------------------------

const TAB_SCROLLER =
  "flex min-w-0 flex-1 items-center gap-[17px] overflow-x-auto overscroll-x-contain [scrollbar-width:none] md:gap-6 [&::-webkit-scrollbar]:hidden";
const TAB_ROW_WITH_END = "flex min-w-0 items-center gap-3 border-b border-border md:px-[19px]";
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
  "group/tab font-medium text-muted-foreground data-[state=active]:font-bold data-[state=active]:text-primary data-[state=active]:after:absolute data-[state=active]:after:inset-x-0 data-[state=active]:after:bottom-0 data-[state=active]:after:h-[3px] data-[state=active]:after:rounded-t-md data-[state=active]:after:bg-current disabled:pointer-events-none disabled:opacity-50";
const TRIGGER_COUNT =
  "group-data-[state=active]/tab:bg-primary/10! group-data-[state=active]/tab:text-primary!";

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
    <div data-slot="list-search" className={cn("relative w-full min-w-0 md:max-w-[410px] md:flex-1", className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-[17px] -translate-y-1/2 text-muted-foreground"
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
  return (
    <div
      data-slot="list-body"
      className={cn(
        "min-w-0 md:border-t md:border-border md:first:overflow-hidden md:first:rounded-t-[16px] md:first:border-t-0 md:last:overflow-hidden md:last:rounded-b-[16px]",
        className,
      )}
      {...props}
    />
  );
}

/** A previous / next step button in the pager: 40px on a phone, 34px on a laptop. */
export const LIST_STEP =
  "inline-grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground shadow-[0_1px_2px_#34202808] outline-none transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 md:size-[34px]";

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
                <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{description}</p>
              )}
            </div>
          </div>
          {action != null && <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div>}
        </header>
      )}
      <div
        data-slot="section-card-body"
        className={cn("min-w-0", !flush && (head ? "px-5 pb-5" : "p-5"), flush && "overflow-hidden rounded-b-[16px]", flush && !head && "rounded-t-[16px]", bodyClassName)}
      >
        {children}
      </div>
    </section>
  );
}
