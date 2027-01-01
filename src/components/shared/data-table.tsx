"use client";

import * as React from "react";
import {
  type ColumnDef,
  type ColumnFiltersState,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { LIST_STEP, ListSearch } from "@/components/ui/list-card";
import {
  LOOK_LIST_CARD,
  LOOK_LIST_CARD_FLUSH_PHONE,
  LOOK_PAGER,
  LOOK_THEAD_ROW,
  LOOK_TOOL,
  LOOK_TOOLBAR,
} from "@/lib/ui/workspace-look";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ============================================================
// DataTable Props
// ============================================================

/**
 * Rows-per-page choices.
 *
 * Every list in this app was fixed at 10, so 24 leads meant three pages of
 * clicking to see a book that fits on one screen. The server already sends up
 * to 500 rows to these tables, so the larger sizes cost nothing extra — they
 * page through data that is ALREADY in the browser.
 *
 * 500 is the ceiling deliberately: it matches the server-side fetch ceiling, so
 * the selector can never promise more rows than were actually loaded.
 */
const PAGE_SIZE_OPTIONS = [10, 50, 100, 200, 300, 400, 500] as const;

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  searchKey?: string;
  searchPlaceholder?: string;
  /** Right-hand tools, before Columns: Export, saved views. */
  toolbarExtra?: React.ReactNode;
  /**
   * Left-hand tools, straight after the search box: the page's filters (a
   * FacetFilterRail, a status dropdown). Buttons here and in `toolbarExtra`
   * take the toolbar's button shape on their own.
   */
  toolbarStart?: React.ReactNode;
  /**
   * The tab row at the top of the card: hand it a <ListTabs> (or a
   * <ListTabsList>) from components/ui/list-card.
   */
  tabs?: React.ReactNode;
  /** Shown in place of "No results." when there is nothing to list. */
  empty?: React.ReactNode;
  /** Extra classes for the card itself. */
  className?: string;
  enableRowSelection?: boolean;
  onSelectionChange?: (selectedRows: TData[]) => void;
  getRowId?: (row: TData) => string;
  /**
   * Below `md`, render each row as a stacked card instead of a table row.
   * Defaults ON so all ~50 tables in the app become usable on a phone without
   * touching a single call site — side-scrolling a 12-column table on a 375px
   * screen is the worst offender in the whole UI. Opt out only where a table is
   * already narrow enough (2–3 columns) that the grid reads fine as-is.
   */
  mobileCards?: boolean;
  /** Starting rows-per-page. Stays 10 so no existing table changes behaviour. */
  defaultPageSize?: number;
  /**
   * The values the search box should match, per row.
   *
   * The box previously filtered a SINGLE column (`getColumn(searchKey)`), so on
   * Leads it searched only the identity column and on Enquiry only the name —
   * typing a phone number or an email found nothing. Worse, on Leads the phone
   * and email are not columns at all, so no column-based filter could ever have
   * reached them.
   *
   * This reads the underlying ROW instead, so a caller can offer search over
   * fields the table never renders. When omitted, the old single-column
   * behaviour is kept so the other tables are untouched.
   */
  searchFields?: (row: TData) => (string | null | undefined)[];
  /**
   * The rows left after the search box and column filters — what the table
   * actually shows (all pages). Lets a parent make its totals, tabs and
   * export agree with the table.
   */
  onFilteredRowsChange?: (rows: TData[]) => void;
  /**
   * The table remembers its search text, sort, rows-per-page and hidden
   * columns per person and per page, so a list reopens the way it was left
   * (see use-remembered-state). Tables are told apart by their columns; give
   * a name here only when two tables on one page share the same columns and
   * must not share a search box. Pass `false` for a table that should always
   * start clean: a picker inside a dialog, a one-off preview.
   */
  memoryKey?: string | false;
}

/** A short, stable name for a table, from the ids of its columns. */
function columnSignature(columns: ReadonlyArray<{ id?: string; accessorKey?: unknown }>): string {
  const ids = columns.map(columnIdOf).join(",");
  let hash = 5381;
  for (let i = 0; i < ids.length; i++) hash = ((hash << 5) + hash + ids.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

/** The ids a saved sort / filter / hidden-column entry is allowed to name. */
function columnIds(columns: ReadonlyArray<{ id?: string; accessorKey?: unknown; header?: unknown }>): Set<string> {
  return new Set(columns.map(columnIdOf).filter(Boolean));
}

/**
 * A column's id exactly as the table derives it: the given id, else the
 * accessor key with dots turned into underscores, else a plain-text header.
 */
function columnIdOf(c: { id?: string; accessorKey?: unknown; header?: unknown }): string {
  if (c.id) return c.id;
  if (typeof c.accessorKey === "string") return c.accessorKey.replaceAll(".", "_");
  return typeof c.header === "string" ? c.header : "";
}

// ============================================================
// Mobile card helpers
// ============================================================

/** Columns that are chrome, not data — they get their own slot on the card. */
const STRUCTURAL_COLUMN_IDS = new Set(["select", "actions"]);

/** "eventDate" / "event_date" -> "Event Date". Same convention the Columns
 *  visibility menu already uses, so labels read identically in both places. */
function prettifyColumnId(id: string): string {
  return id
    .replace(/([A-Z])/g, " $1")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * The label to print above a value on a mobile card.
 *
 * We deliberately do NOT render the column's `header`: it is usually a
 * `DataTableColumnHeader` element (a sort button), which makes no sense as a
 * card label. So: an explicit `meta.label` wins, a plain-string header is used
 * verbatim, and everything else falls back to a prettified column id. That
 * keeps the card derivation automatic for every existing caller.
 */
function mobileLabelFor(column: {
  id: string;
  columnDef: { header?: unknown; meta?: unknown };
}): string {
  const meta = column.columnDef.meta as { label?: string } | undefined;
  if (meta?.label) return meta.label;
  const header = column.columnDef.header;
  if (typeof header === "string" && header.trim()) return header;
  return prettifyColumnId(column.id);
}

/** "Event Date" -> "Event date": the words a column id turns into, in sentence case. */
function sentenceCase(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

/**
 * A column's name where there is no heading cell to read it from: the mobile
 * card and the Columns menu. An explicit `meta.label` or a plain-text header
 * is used as written; a name made up from the column id is put in sentence
 * case.
 */
function columnLabel(column: { id: string; columnDef: { header?: unknown; meta?: unknown } }): string {
  const meta = column.columnDef.meta as { label?: string } | undefined;
  const header = column.columnDef.header;
  if (meta?.label || (typeof header === "string" && header.trim())) return mobileLabelFor(column);
  return sentenceCase(prettifyColumnId(column.id));
}

// ============================================================
// The list-card look (src/lib/ui/workspace-look.ts)
// ------------------------------------------------------------
// The table IS the list card: tabs, then search and tools, then the rows,
// then the page controls, in one box. Inside another box (a Card, a ListCard,
// a SectionCard) it drops its own frame, so there is never a card in a card.
// The "!" is needed: the frame is set at md and would otherwise win.
// ============================================================

const FRAME = `${LOOK_LIST_CARD} in-data-[slot=card]:rounded-none! in-data-[slot=card]:border-0! in-data-[slot=card]:bg-transparent! in-data-[slot=card]:shadow-none! in-data-[frame]:rounded-none! in-data-[frame]:border-0! in-data-[frame]:bg-transparent! in-data-[frame]:shadow-none!`;

/**
 * With one card per row on a phone (`mobileCards`), the table has no outer
 * card below md: the row cards sit on the page, and the search, the tabs and
 * the page controls run to the page's own edge.
 */
const PHONE_FLUSH = `${LOOK_LIST_CARD_FLUSH_PHONE} max-md:[&>[data-slot=list-toolbar]]:px-0 max-md:[&>[data-slot=list-tabs]]:px-0 max-md:[&>[data-slot=list-pager]]:border-t-0 max-md:[&>[data-slot=list-pager]]:px-0`;

/** A Card pads its own content, so the rows of the table run to that edge. */
const IN_CARD_EDGE = "in-data-[slot=card]:px-0!";

/**
 * Buttons a page hands to the toolbar (Export, saved views, filter toggles)
 * take the toolbar's shape here, so every list reads the same without each
 * page restyling its own. Colour is only set on the plain outlined ones; a
 * filled button keeps its colour.
 */
const TOOL_SLOT =
  "[&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:h-10! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:gap-2! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:rounded-[9px]! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:px-3! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:text-[13px]! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:font-[535]! md:[&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:h-[38px]! [&_:is(button,a)[data-variant][data-size][data-size^=icon]]:size-10! [&_:is(button,a)[data-variant][data-size][data-size^=icon]]:rounded-[9px]! md:[&_:is(button,a)[data-variant][data-size][data-size^=icon]]:size-[38px]! [&_:is(button,a)[data-variant][data-size]>svg]:mr-0! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:border-border! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:bg-card! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:shadow-[0_1px_2px_#34202808]! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:backdrop-blur-none! [&_:is(button,a)[data-variant][data-size][data-variant=outline]:hover]:border-primary! [&_:is(button,a)[data-variant][data-size][data-variant=outline]:hover]:bg-primary/5! [&_:is(button,a)[data-variant][data-size][data-variant=outline]:hover]:text-primary! [&_[data-slot=select-trigger]]:h-10! [&_[data-slot=select-trigger]]:rounded-[9px]! md:[&_[data-slot=select-trigger]]:h-[38px]!";

/** Rows per page: a plain select in the pager's own size. */
const ROWS_SELECT =
  "h-10 rounded-[9px] border border-input bg-card px-2 text-[12px] tabular-nums text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-[34px]";

// ============================================================
// Selection Column Helper
// ============================================================

export function getSelectionColumn<TData>(): ColumnDef<TData, unknown> {
  return {
    id: "select",
    header: ({ table }) => (
      <Checkbox
        checked={
          table.getIsAllPageRowsSelected() ||
          (table.getIsSomePageRowsSelected() && "indeterminate")
        }
        onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
        aria-label="Select all"
        className="translate-y-[2px]"
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        checked={row.getIsSelected()}
        onCheckedChange={(value) => row.toggleSelected(!!value)}
        aria-label="Select row"
        className="translate-y-[2px]"
      />
    ),
    enableSorting: false,
    enableHiding: false,
  };
}

// ============================================================
// DataTable Component
// ============================================================

export function DataTable<TData, TValue>({
  columns,
  data,
  searchKey,
  searchPlaceholder = "Search...",
  toolbarExtra,
  toolbarStart,
  tabs,
  empty,
  className,
  enableRowSelection = false,
  onSelectionChange,
  onFilteredRowsChange,
  getRowId,
  mobileCards = true,
  defaultPageSize = 10,
  searchFields,
  memoryKey,
}: DataTableProps<TData, TValue>) {
  // ---- Remembered view (search, sort, rows per page, hidden columns) ------
  // Fixed at mount, like the storage key itself. A saved entry that names a
  // column this table no longer has is dropped whole rather than half-applied.
  const [{ slot, ids: knownColumnIds }] = React.useState(() => {
    const cols = columns as ReadonlyArray<{ id?: string; accessorKey?: unknown }>;
    return {
      slot: `table:${typeof memoryKey === "string" && memoryKey ? memoryKey : columnSignature(cols)}`,
      ids: columnIds(cols),
    };
  });
  const remember = memoryKey !== false;

  const [sorting, setSorting] = useRememberedState<SortingState>(`${slot}:sort`, [], {
    enabled: remember,
    accept: (v) => v.every((s) => !!s && typeof s.id === "string" && knownColumnIds.has(s.id)),
  });
  const [columnFilters, setColumnFilters] = useRememberedState<ColumnFiltersState>(`${slot}:filters`, [], {
    enabled: remember,
    accept: (v) => v.every((f) => !!f && typeof f.id === "string" && knownColumnIds.has(f.id)),
  });
  const [columnVisibility, setColumnVisibility] = useRememberedState<VisibilityState>(`${slot}:columns`, {}, {
    enabled: remember,
    accept: (v) => Object.entries(v).every(([id, shown]) => knownColumnIds.has(id) && typeof shown === "boolean"),
  });
  const [pageSize, setPageSize] = useRememberedState<number>(`${slot}:rows`, defaultPageSize, {
    enabled: remember,
    accept: (v) => (PAGE_SIZE_OPTIONS as readonly number[]).includes(v),
  });
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  // Declared here, ABOVE useReactTable, because the table's state object reads
  // it. A previous edit failed to insert this line and the reference survived
  // the build — TypeScript checking is disabled in next.config, so a plain
  // ReferenceError shipped to production and broke every page with a table.
  const [globalFilter, setGlobalFilter] = useRememberedState<string>(`${slot}:search`, "", {
    enabled: remember,
  });

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    enableRowSelection,
    ...(getRowId && { getRowId }),
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      rowSelection,
      ...(searchFields ? { globalFilter } : {}),
    },
    // Passed unconditionally (not via a conditional spread): spreading a
    // `{...} | {}` union into the options object broke TypeScript's inference
    // of the table's TData generic, which surfaced as a bogus error on
    // `columns`. When searchFields is unset the filter fn simply matches all.
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: (row, _columnId, value) => {
      if (!searchFields) return true;
      const q = String(value ?? "").trim().toLowerCase();
      if (!q) return true;
      // Digits-only comparison for phone matching: someone searching
      // "9008123456" must find a contact stored as "+91 90081-23456".
      const digits = q.replace(/\D/g, "");
      return searchFields(row.original as TData).some((f) => {
        if (!f) return false;
        const v = String(f).toLowerCase();
        if (v.includes(q)) return true;
        if (digits.length >= 4) {
          const vd = v.replace(/\D/g, "");
          // Suffix match so a local number finds its +91 form and back.
          if (vd && (vd.endsWith(digits) || digits.endsWith(vd))) return true;
        }
        return false;
      });
    },
    initialState: {
      pagination: {
        pageSize,
      },
    },
  });

  // Rows-per-page restored after the first render (a full page load applies
  // the saved value one tick late) or changed from the footer.
  const currentPageSize = table.getState().pagination.pageSize;
  React.useEffect(() => {
    if (currentPageSize !== pageSize) table.setPageSize(pageSize);
  }, [pageSize, currentPageSize, table]);

  // The view is remembered between visits, so there has to be one obvious way
  // to put it back: shown only while something differs from a fresh table.
  const viewChanged =
    remember &&
    (globalFilter !== "" ||
      columnFilters.length > 0 ||
      sorting.length > 0 ||
      Object.values(columnVisibility).some((shown) => shown === false) ||
      pageSize !== defaultPageSize);
  const resetView = () => {
    setGlobalFilter("");
    setColumnFilters([]);
    setSorting([]);
    setColumnVisibility({});
    setPageSize(defaultPageSize);
    table.setPageIndex(0);
  };

  const filteredRowModel = table.getFilteredRowModel();
  React.useEffect(() => {
    onFilteredRowsChange?.(filteredRowModel.rows.map((r) => r.original));
  }, [filteredRowModel, onFilteredRowsChange]);

  // Notify parent of selection changes
  React.useEffect(() => {
    if (enableRowSelection && onSelectionChange) {
      const selected = table
        .getFilteredSelectedRowModel()
        .rows.map((row) => row.original);
      onSelectionChange(selected);
    }
  }, [rowSelection, enableRowSelection, onSelectionChange, table]);

  const rows = table.getRowModel().rows;
  const filteredCount = filteredRowModel.rows.length;
  const selectedCount = Object.keys(rowSelection).length;
  const { pageIndex } = table.getState().pagination;
  const from = filteredCount === 0 ? 0 : pageIndex * currentPageSize + 1;
  const to = Math.min(from + rows.length - 1, filteredCount);
  const nothing = empty ?? "No results.";

  return (
    <div data-slot="data-table" className={cn(FRAME, mobileCards && PHONE_FLUSH, className)}>
      {tabs}

      {/* Search and tools. On a phone the search takes the first line and the
          tools wrap under it, instead of pushing the page sideways. */}
      <div data-slot="list-toolbar" className={`${LOOK_TOOLBAR} ${IN_CARD_EDGE} ${TOOL_SLOT}`}>
        {searchKey && (
          <ListSearch
            placeholder={searchPlaceholder}
            value={
              searchFields
                ? globalFilter
                : ((table.getColumn(searchKey)?.getFilterValue() as string) ?? "")
            }
            onChange={(event) => {
              const v = event.target.value;
              if (searchFields) {
                setGlobalFilter(v);
                table.setPageIndex(0);
              } else {
                table.getColumn(searchKey)?.setFilterValue(v);
              }
            }}
          />
        )}
        {toolbarStart}

        <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:w-full md:ml-auto">
          {viewChanged && (
            <button
              type="button"
              className={cn(LOOK_TOOL, "border-transparent bg-transparent px-2 text-muted-foreground shadow-none")}
              onClick={resetView}
              title="Clear this table's search, sorting, hidden columns and rows per page"
              data-testid="table-reset-view"
            >
              <RotateCcwIcon className="size-4" aria-hidden />
              Reset view
            </button>
          )}
          {/* Extra toolbar content (e.g. Export button) */}
          {toolbarExtra}

          {/* Column Visibility */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={LOOK_TOOL}>
                <SlidersHorizontalIcon className="size-4" aria-hidden />
                Columns
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {table
                .getAllColumns()
                .filter((column) => column.getCanHide())
                .map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={column.getIsVisible()}
                    onCheckedChange={(value) =>
                      column.toggleVisibility(!!value)
                    }
                  >
                    {columnLabel(column)}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile (below md) — one card per row.
          A wide table can only be read by side-scrolling on a phone, which is
          the single most "broken-feeling" thing in the app. The card is derived
          from the SAME visible TanStack columns: first data column = heading,
          the rest = label/value pairs, with select + actions kept in the
          card chrome. Automatic for every caller; `mobileCards={false}` opts
          a narrow table back into the plain grid. */}
      {mobileCards && (
        <div className="space-y-2.5 md:hidden">
          {rows.length ? (
            rows.map((row) => {
              const cells = row.getVisibleCells();
              const selectCell = cells.find((c) => c.column.id === "select");
              const actionsCell = cells.find((c) => c.column.id === "actions");
              const dataCells = cells.filter(
                (c) => !STRUCTURAL_COLUMN_IDS.has(c.column.id)
              );
              const [primaryCell, ...detailCells] = dataCells;

              return (
                <div
                  key={row.id}
                  data-state={row.getIsSelected() ? "selected" : undefined}
                  className="rounded-[13px] border border-border bg-card p-3.5 shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] transition-colors data-[state=selected]:border-primary/40 data-[state=selected]:bg-primary/5"
                >
                  <div className="flex items-start gap-3">
                    {selectCell && (
                      <div className="shrink-0 pt-0.5">
                        {flexRender(
                          selectCell.column.columnDef.cell,
                          selectCell.getContext()
                        )}
                      </div>
                    )}
                    {primaryCell && (
                      <div className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-foreground">
                        {flexRender(
                          primaryCell.column.columnDef.cell,
                          primaryCell.getContext()
                        )}
                      </div>
                    )}
                    {/* Row actions stay in the top-right corner — thumb-side
                        and in the same place on every card. */}
                    {actionsCell && (
                      <div className="-mr-1.5 -mt-1.5 shrink-0">
                        {flexRender(
                          actionsCell.column.columnDef.cell,
                          actionsCell.getContext()
                        )}
                      </div>
                    )}
                  </div>

                  {detailCells.length > 0 && (
                    // Two columns at 375px gives ~155px per field — enough for
                    // dates, amounts and status pills. Label sits ABOVE the
                    // value (not beside it) so arbitrary cell renderers
                    // (avatars, pills, multi-line) don't have to fit a
                    // right-aligned slot.
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-border pt-3">
                      {detailCells.map((cell) => (
                        <div key={cell.id} className="min-w-0">
                          <dt className="text-[11.5px] font-medium text-muted-foreground">
                            {columnLabel(cell.column)}
                          </dt>
                          <dd className="mt-0.5 text-[13px] leading-snug text-foreground">
                            {flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext()
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              );
            })
          ) : (
            <div className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-[13px] text-muted-foreground">
              {nothing}
            </div>
          )}
        </div>
      )}

      {/* The rows. A wide table scrolls inside its own box (the Table's own
          container) instead of overflowing the page. Hidden below md when the
          card view is on. */}
      <div className={cn("min-w-0", mobileCards && "hidden md:block")}>
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              // The band is drawn by the heading cells, so the row's own is dropped.
              <TableRow key={headerGroup.id} className={cn(LOOK_THEAD_ROW, "bg-transparent")}>
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className="h-[41px]"
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.length ? (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() && "selected"}
                  className="group/row"
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className="h-[58px] py-2"
                    >
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={columns.length}
                  className="h-32 whitespace-normal text-center text-[13px] text-muted-foreground"
                >
                  {nothing}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Page controls — they wrap at 375px instead of pushing the page
          sideways. */}
      <nav data-slot="list-pager" aria-label="Pages" className={`${LOOK_PAGER} ${IN_CARD_EDGE}`}>
        <span className="mr-auto whitespace-nowrap tabular-nums">
          {enableRowSelection && selectedCount > 0 ? (
            <>
              <span className="font-semibold text-foreground">{selectedCount.toLocaleString("en-IN")}</span> of{" "}
              {filteredCount.toLocaleString("en-IN")} selected
            </>
          ) : filteredCount === 0 ? (
            "0 results"
          ) : (
            <>
              {from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")} of{" "}
              <span className="font-semibold text-foreground">{filteredCount.toLocaleString("en-IN")}</span>
            </>
          )}
        </span>
        {/*
          Rows per page. Sits beside the page counter because that is where
          someone looks the moment they realise "Page 1 of 3" is standing
          between them and 24 records.

          Changing size jumps back to the first page on purpose: keeping
          pageIndex while the page grows can land you past the end and show an
          empty table, which reads as data loss rather than a resize.
        */}
        <select
          aria-label="Rows per page"
          value={currentPageSize}
          onChange={(e) => {
            setPageSize(Number(e.target.value));
            table.setPageSize(Number(e.target.value));
            table.setPageIndex(0);
          }}
          className={ROWS_SELECT}
        >
          {PAGE_SIZE_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n} per page
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5 md:gap-2">
          {/* First/last page are a nicety on desktop; on a phone they just
              eat two 40px slots next to the prev/next people actually use. */}
          <button
            type="button"
            className={`${LIST_STEP} max-sm:hidden`}
            aria-label="First page"
            title="First page"
            onClick={() => table.setPageIndex(0)}
            disabled={!table.getCanPreviousPage()}
          >
            <ChevronsLeftIcon className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className={LIST_STEP}
            aria-label="Previous page"
            title="Previous page"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
          >
            <ChevronLeftIcon className="size-4" aria-hidden />
          </button>
          <span className="whitespace-nowrap px-0.5 tabular-nums">
            Page {pageIndex + 1} of {Math.max(table.getPageCount(), 1)}
          </span>
          <button
            type="button"
            className={LIST_STEP}
            aria-label="Next page"
            title="Next page"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
          >
            <ChevronRightIcon className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className={`${LIST_STEP} max-sm:hidden`}
            aria-label="Last page"
            title="Last page"
            onClick={() => table.setPageIndex(table.getPageCount() - 1)}
            disabled={!table.getCanNextPage()}
          >
            <ChevronsRightIcon className="size-4" aria-hidden />
          </button>
        </div>
      </nav>
    </div>
  );
}

// ============================================================
// Sortable Header Helper
// ============================================================

import { type Column } from "@tanstack/react-table";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";

interface DataTableColumnHeaderProps<TData, TValue>
  extends React.HTMLAttributes<HTMLDivElement> {
  column: Column<TData, TValue>;
  title: string;
}

export function DataTableColumnHeader<TData, TValue>({
  column,
  title,
  className,
}: DataTableColumnHeaderProps<TData, TValue>) {
  if (!column.getCanSort()) {
    return <div className={className}>{title}</div>;
  }

  // Small capitals like every other heading (size, weight, case and colour
  // come from the heading cell); the arrow shows which way the column is
  // sorted, and both arrows when it is not.
  const sorted = column.getIsSorted();
  const Arrow = sorted === "asc" ? ArrowUpIcon : sorted === "desc" ? ArrowDownIcon : ArrowUpDownIcon;
  return (
    <button
      type="button"
      className={cn(
        "-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[length:inherit] font-[inherit] uppercase tracking-[inherit] text-inherit outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
        sorted && "text-foreground",
        className,
      )}
      onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
    >
      {title}
      <Arrow className={cn("size-3", sorted ? "text-primary" : "opacity-60")} aria-hidden />
    </button>
  );
}
