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
  SearchIcon,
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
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
  toolbarExtra?: React.ReactNode;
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

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {searchKey && (
            <div className="relative w-full max-w-sm flex-1">
              <SearchIcon className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
              <Input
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
                className="pl-9"
              />
            </div>
          )}
        </div>

        {/* Right-side controls — wrap on mobile instead of overflowing */}
        <div className="flex flex-wrap items-center gap-2">
        {viewChanged && (
          <Button
            variant="ghost"
            size="sm"
            onClick={resetView}
            title="Clear this table's search, sorting, hidden columns and rows per page"
            data-testid="table-reset-view"
          >
            <RotateCcwIcon className="mr-2 size-4" />
            Reset view
          </Button>
        )}
        {/* Extra toolbar content (e.g. Export button) */}
        {toolbarExtra}

        {/* Column Visibility */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <SlidersHorizontalIcon className="mr-2 size-4" />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {table
              .getAllColumns()
              .filter((column) => column.getCanHide())
              .map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  className="capitalize"
                  checked={column.getIsVisible()}
                  onCheckedChange={(value) =>
                    column.toggleVisibility(!!value)
                  }
                >
                  {column.id.replace(/([A-Z])/g, " $1").trim()}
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
          {table.getRowModel().rows?.length ? (
            table.getRowModel().rows.map((row) => {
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
                  className="rounded-2xl border border-border/60 bg-card/80 p-3.5 shadow-[0_1px_2px_oklch(0_0_0/0.04)] transition-colors data-[state=selected]:border-primary/40 data-[state=selected]:bg-primary/[0.04]"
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
                      <div className="min-w-0 flex-1 text-copy font-semibold leading-snug text-foreground">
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
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-border/60 pt-3">
                      {detailCells.map((cell) => (
                        <div key={cell.id} className="min-w-0">
                          <dt className="text-meta font-medium uppercase tracking-[0.05em] text-muted-foreground">
                            {mobileLabelFor(cell.column)}
                          </dt>
                          <dd className="mt-0.5 text-body leading-snug text-foreground">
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
            <div className="rounded-2xl border border-dashed border-border bg-card/40 px-4 py-10 text-center text-body text-muted-foreground">
              No results.
            </div>
          )}
        </div>
      )}

      {/* Table — clip the rounded corners but let wide tables scroll inside
          their own box instead of overflowing the page (and sliding under the
          sidebar when it collapses). Hidden below md when the card view is on;
          desktop rendering is unchanged. */}
      <div
        className={cn(
          // Glass at page level (the same material as Card). Inside a Card the
          // table goes flat — a second box with its own border and blur
          // inside a glass panel reads as a double frame.
          "surface-glass rounded-[22px] overflow-x-auto in-data-[slot=card]:rounded-lg in-data-[slot=card]:border-0 in-data-[slot=card]:bg-transparent in-data-[slot=card]:shadow-none in-data-[slot=card]:backdrop-filter-none",
          mobileCards && "hidden md:block"
        )}
      >
        <Table>
          <TableHeader className="bg-muted/30">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="border-b border-border hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className="h-9 px-3 text-meta font-medium uppercase tracking-[0.05em] text-muted-foreground"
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
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() && "selected"}
                  className="group/row border-b border-border last:border-0 transition-colors hover:bg-muted/40 data-[state=selected]:bg-primary/[0.04]"
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="px-3 py-2.5 align-middle">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className="h-32 text-center text-body text-muted-foreground"
                >
                  No results.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination — wraps at 375px instead of pushing the page sideways
          (four 44px touch targets + two labels do not fit on one phone line). */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-detail text-muted-foreground">
        <div>
          {enableRowSelection && Object.keys(rowSelection).length > 0 ? (
            <span>
              <span className="font-medium text-foreground tabular-nums">{Object.keys(rowSelection).length}</span> of{" "}
              <span className="tabular-nums">{table.getFilteredRowModel().rows.length}</span> selected
            </span>
          ) : (
            <span>
              <span className="font-medium text-foreground tabular-nums">{table.getFilteredRowModel().rows.length}</span> result
              {table.getFilteredRowModel().rows.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {/*
            Rows per page. Sits beside the page counter because that is where
            someone looks the moment they realise "Page 1 of 3" is standing
            between them and 24 records.

            Changing size jumps back to the first page on purpose: keeping
            pageIndex while the page grows can land you past the end and show an
            empty table, which reads as data loss rather than a resize.
          */}
          <label className="flex items-center gap-1.5">
            <span className="hidden sm:inline text-muted-foreground">Rows</span>
            <select
              aria-label="Rows per page"
              value={table.getState().pagination.pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                table.setPageSize(Number(e.target.value));
                table.setPageIndex(0);
              }}
              className="h-7 rounded-md border border-border bg-card px-1.5 text-detail tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {PAGE_SIZE_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <div className="tabular-nums">
            Page {table.getState().pagination.pageIndex + 1} of {Math.max(table.getPageCount(), 1)}
          </div>
          <div className="flex items-center gap-0.5">
            {/* First/last page are a nicety on desktop; on a phone they just
                eat two 44px slots next to the prev/next people actually use. */}
            <Button
              variant="ghost"
              size="icon-xs"
              className="hidden size-7 text-muted-foreground sm:inline-flex"
              onClick={() => table.setPageIndex(0)}
              disabled={!table.getCanPreviousPage()}
            >
              <ChevronsLeftIcon className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-7 text-muted-foreground"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <ChevronLeftIcon className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-7 text-muted-foreground"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              <ChevronRightIcon className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              className="hidden size-7 text-muted-foreground sm:inline-flex"
              onClick={() => table.setPageIndex(table.getPageCount() - 1)}
              disabled={!table.getCanNextPage()}
            >
              <ChevronsRightIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Sortable Header Helper
// ============================================================

import { type Column } from "@tanstack/react-table";
import { ArrowUpDownIcon } from "lucide-react";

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

  return (
    <button
      type="button"
      className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-meta font-medium uppercase tracking-[0.05em] text-muted-foreground hover:bg-muted hover:text-foreground/80 transition-colors"
      onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
    >
      {title}
      <ArrowUpDownIcon className="size-3 opacity-60" />
    </button>
  );
}
