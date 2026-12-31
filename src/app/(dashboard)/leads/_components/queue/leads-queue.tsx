"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bookmark, CalendarDays, Check, ChevronLeft, ChevronRight, Columns3Cog, Download, Ellipsis, ListChecks, Loader2, PanelRight, Sparkles, type LucideIcon } from "lucide-react";
import { toast } from "sonner";

import { aiScoreAllLeads } from "@/actions/ai.actions";
import { bulkChangeLeadStatus, bulkDeleteLeads } from "@/actions/bulk.actions";
import { exportLeadQueue } from "@/actions/lead-queue.actions";
import type { SavedViewData } from "@/actions/saved-view.actions";
import { MarkLostDialog } from "@/components/crm/mark-lost-dialog";
import { DeleteLeadsDialog } from "@/components/crm/delete-leads-dialog";
import { MarkWonDialog } from "@/components/crm/mark-won-dialog";
import { BulkActionBar, TagIcon, TrashIcon, type BulkAction } from "@/components/shared/bulk-action-bar";
import { SavedViewSelector, type SavedViewState } from "@/components/shared/saved-view-selector";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useLeadPerms } from "@/hooks/use-lead-perms";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { parseQueueSort, QUEUE_FILTER_KEYS, ROWS_OPTIONS, type QueueLayout } from "@/lib/crm/lead-queue-params";
import { LEAD_VIEW_COOKIE, leadViewCookieValue, openingLeadView, rememberedLeadView } from "@/lib/crm/lead-view-memory";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { downloadCSV, toCSV } from "@/lib/csv-export";
import { WON_BOOKING_GAP } from "@/lib/marketing/lead-status-rules";
import { cn } from "@/lib/utils";
import { BulkAssignPopover } from "../bulk-assign-popover";
import { LeadsFilterBar, type LeadsFilterBarProps } from "../leads-filter-bar";
import { AfterCallProvider } from "./after-call";
import { LeadAgenda } from "./lead-agenda";
import { LeadBoard } from "./lead-board";
import { LeadCard } from "./lead-card";
import { LeadFocus } from "./lead-focus";
import { BASE_COLUMNS, LEAD_COLUMNS, LeadTable } from "./lead-table";
import { LeadTableSimple } from "./lead-table-simple";
import { NowProvider } from "./now-context";
import { QueueTabs, ViewSwitch } from "./queue-bars";
import { TeamInsightsPanel } from "./team-insights";
import { QueueNavProvider, useQueueNav } from "./use-queue-nav";

/** Two more ways to look at the same leads, behind the leads_views switch. They are opened from the list tools. */
const OTHER_VIEWS: { value: QueueLayout; label: string; hint: string; icon: LucideIcon }[] = [
  { value: "focus", label: "Focus", hint: "One lead at a time", icon: PanelRight },
  { value: "agenda", label: "Agenda", hint: "By day", icon: CalendarDays },
];

/** From md up the list sits inside the white card, so its own box must not draw a second one. */
const FLUSH =
  "md:[&>.surface-glass,&>div>.surface-glass]:mb-0 md:[&>.surface-glass,&>div>.surface-glass]:rounded-none md:[&>.surface-glass,&>div>.surface-glass]:border-x-0 md:[&>.surface-glass,&>div>.surface-glass]:border-y-0 md:[&>.surface-glass,&>div>.surface-glass]:bg-transparent md:[&>.surface-glass,&>div>.surface-glass]:shadow-none md:[&>.surface-glass,&>div>.surface-glass]:[backdrop-filter:none]";

const ICON_BUTTON =
  "size-8 rounded-lg text-muted-foreground hover:bg-primary/5 hover:text-primary";

/** What a saved view stores and puts back. */
const VIEW_KEYS = [...QUEUE_FILTER_KEYS, "scope", "team", "sort"] as const;

type LeadsQueueProps = {
  data: LeadQueueData;
  unassignedCount: number;
  /** What the search, team, status and Filters need from the server. */
  bar: Omit<LeadsFilterBarProps, "counts" | "tools">;
  /** The four cards above the list. */
  numbers: React.ReactNode;
  /** The viewer's own day, shown in the Team insights panel. */
  yourDay?: React.ReactNode;
  empty: React.ReactNode;
  /** The leads_views switch: Focus and Agenda are offered beside List and Board. */
  moreViews: boolean;
};

export function LeadsQueue(props: LeadsQueueProps) {
  return (
    <QueueNavProvider>
      <NowProvider serverNow={props.data.now}>
        <AfterCallProvider>
          <Queue {...props} />
        </AfterCallProvider>
      </NowProvider>
    </QueueNavProvider>
  );
}

function Queue({
  data,
  unassignedCount,
  bar,
  numbers,
  yourDay,
  empty,
  moreViews,
}: LeadsQueueProps) {
  const { sp, current, go, pending } = useQueueNav();
  const [columns, setColumns] = useRememberedState<string[]>("lead-queue:columns", BASE_COLUMNS);
  // With the leads_views switch on, the list opens as the simple six-column table; the full one is under Columns.
  const [table, setTable] = useRememberedState<"simple" | "full">("lead-queue:table", "simple");
  const simple = moreViews && table === "simple";
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

  // Only leads on screen can be acted on: after a page or filter change, a
  // selection you can no longer see must not be changed along with the rest.
  const onScreen = React.useMemo(() => new Set(data.rows.map((r) => r.id)), [data.rows]);
  const selectedIds = [...selected].filter((id) => onScreen.has(id));
  const clearSelection = () => setSelected(new Set());
  const select = (ids: string[], on: boolean) =>
    setSelected(() => {
      const next = new Set(selectedIds);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });

  const board = data.board;
  const layout = data.layout;
  const { user } = useCurrentUser();
  const userId = user?.id ?? null;

  /** Picking a view opens it and remembers it for next time. */
  const pickView = React.useCallback(
    (next: QueueLayout) => {
      if (userId) document.cookie = `${LEAD_VIEW_COOKIE}=${encodeURIComponent(leadViewCookieValue(userId, next))}; path=/; max-age=31536000; samesite=lax`;
      // The day belongs to the Agenda; a page number to the list it was on.
      go({ layout: next, day: null, from: null });
    },
    [go, userId],
  );

  // The server opens the remembered view itself. This covers the one case it
  // can't: a copy of the page kept from before the view was last changed.
  React.useEffect(() => {
    if (!userId || current().has("layout")) return;
    const cookie = document.cookie.split("; ").find((c) => c.startsWith(`${LEAD_VIEW_COOKIE}=`));
    const remembered = rememberedLeadView(cookie ? decodeURIComponent(cookie.slice(LEAD_VIEW_COOKIE.length + 1)) : null, userId);
    const want = openingLeadView(remembered, { show: current().has("show"), moreViews });
    if (want !== layout) go({ layout: want }, "replace");
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const inTodoOrder = parseQueueSort(sp.get("sort") ?? undefined).by === "todo";
  const groupCounts = inTodoOrder ? data.groupCounts : null;

  function applyView(view: SavedViewData | null, auto?: boolean) {
    // Your default view opens the page only when the address asks for nothing.
    const now = current();
    if (auto && VIEW_KEYS.some((k) => now.has(k))) return;
    const next: Record<string, string | null> = Object.fromEntries(VIEW_KEYS.map((k) => [k, null]));
    for (const f of (view?.filters ?? []) as { field: string; value: unknown }[]) {
      if ((VIEW_KEYS as readonly string[]).includes(f.field)) next[f.field] = String(f.value);
    }
    if (view?.columns.length) setColumns(view.columns);
    go(next, auto ? "replace" : "push");
  }

  const currentView = (): SavedViewState => ({
    filters: VIEW_KEYS.flatMap((field) => {
      const value = sp.get(field);
      return value ? [{ field, operator: "equals", value }] : [];
    }),
    columns,
  });

  const list = (
    <>
      <ul className="grid grid-cols-1 gap-2.5 md:hidden">
        {data.rows.map((lead) => (
          <LeadCard key={lead.id} lead={lead} selected={selected.has(lead.id)} onSelect={(on) => select([lead.id], on)} />
        ))}
      </ul>
      {/* The full table's pinned column covers the row lines, so it draws its own. */}
      <div
        className={cn(
          "hidden border-t border-border md:block [&_tbody_tr]:border-border [&_thead_tr]:border-t-0 [&_:is(td,th).sticky]:bg-card [&_:is(td,th).sticky]:shadow-[inset_0_-1px_0_var(--border)] [&_:is(td,th).sticky]:[backdrop-filter:none]",
          FLUSH,
        )}
      >
        {simple ? (
          <LeadTableSimple rows={data.rows} groupCounts={null} selected={selected} onSelect={select} />
        ) : (
          <LeadTable rows={data.rows} visible={columns} groupCounts={groupCounts} selected={selected} onSelect={select} />
        )}
      </div>
    </>
  );

  return (
    <>
      <div className="flex flex-col gap-3 md:gap-[19px]">
        <React.Fragment key="numbers">{numbers}</React.Fragment>

        {/* On a phone there is no card: the tabs, the tools and the leads sit on the page itself. */}
        <div
          id="lead-list"
          className="@container min-w-0 scroll-mt-20 md:rounded-[17px] md:border md:border-border md:bg-card md:shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304]"
        >
          <div className="flex items-center gap-2.5 border-b border-border md:px-[19px]">
            <QueueTabs data={data} unassignedCount={unassignedCount} />
            <ViewSwitch layout={layout} other={OTHER_VIEWS.find((v) => v.value === layout)} onView={pickView} />
          </div>

          <LeadsFilterBar
            {...bar}
            counts={data}
            tools={
              <ListTools
                columns={columns}
                onColumns={setColumns}
                layout={layout}
                moreViews={moreViews}
                table={simple ? "simple" : "full"}
                onTable={setTable}
                onView={pickView}
                anySelected={selectedIds.length > 0}
                onSelectAll={(on) => (on ? select(data.rows.filter((r) => r.canChange).map((r) => r.id), true) : clearSelection())}
                savedViews={<SavedViewSelector entityType="LEAD" getCurrentState={currentView} onViewSelect={applyView} iconOnly />}
              />
            }
          />

          {sp.get("status") === "WON" && (sp.get("createdFrom") || sp.get("createdTo")) && !sp.get("wonFrom") && !sp.get("wonTo") && (
            <p className="mb-3 rounded-[10px] border border-border bg-muted/45 px-3.5 py-2.5 text-[13px] md:mx-[18px]">
              These won leads came in during the dates you chose.{" "}
              <button
                type="button"
                className="font-semibold text-primary hover:underline"
                onClick={() => go({ wonFrom: sp.get("createdFrom"), wonTo: sp.get("createdTo"), createdFrom: null, createdTo: null })}
              >
                Show the leads that closed in these dates
              </button>
            </p>
          )}

          {data.truncated && (
            <p className="mb-3 rounded-[10px] border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[13px] md:mx-[18px]">
              There are more leads than this page can count. Narrow the filters to see the rest.
            </p>
          )}

          <div className={cn("transition-opacity", pending && "pointer-events-none opacity-60")} aria-busy={pending}>
            {data.total === 0 ? (
              <div className="md:border-t md:border-border md:[&>div]:border-0 md:[&>div]:bg-transparent">{empty}</div>
            ) : board ? (
              <LeadBoard board={board} />
            ) : (
              <>
                {layout === "focus" ? (
                  <div className={cn(FLUSH, "md:border-t md:border-border")}>
                    <LeadFocus data={data} groupCounts={groupCounts} />
                  </div>
                ) : layout === "agenda" ? (
                  <div className={cn(FLUSH, "md:border-t md:border-border md:[&>div>.surface-glass+.surface-glass]:border-t")}>
                    <LeadAgenda data={data} />
                  </div>
                ) : (
                  list
                )}
                {data.listed > 0 && <Pager data={data} />}
              </>
            )}
          </div>
        </div>
      </div>
      <TeamInsightsPanel data={data} yourDay={yourDay} />
      <BulkActions ids={selectedIds} onDone={clearSelection} />
    </>
  );
}

function Pager({ data }: { data: LeadQueueData }) {
  const { go, pending } = useQueueNav();
  const from = (data.page - 1) * data.rowsPerPage + 1;
  const to = from + data.rows.length - 1;
  const turn = (page: number) => {
    go({ page: page > 1 ? String(page) : null });
    document.getElementById("lead-list")?.scrollIntoView();
  };
  const step = "size-10 rounded-lg md:size-[34px]";
  return (
    <nav
      aria-label="Pages of leads"
      className="flex items-center gap-2 py-3 text-[12px] text-muted-foreground md:gap-3.5 md:border-t md:border-border md:px-5 md:py-3.5"
    >
      <span className="mr-auto whitespace-nowrap tabular-nums">
        {from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")} of {data.listed.toLocaleString("en-IN")}
      </span>
      <Select value={String(data.rowsPerPage)} onValueChange={(v) => go({ rows: v === String(ROWS_OPTIONS[0]) ? null : v })}>
        <SelectTrigger className="gap-1.5 rounded-lg px-2.5 text-[12px] shadow-none md:data-[size=default]:h-[34px]" aria-label="Leads per page">
          {/* Written out so it is there on the first paint. */}
          <SelectValue>{data.rowsPerPage} per page</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {ROWS_OPTIONS.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {n} per page
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" size="icon" className={step} aria-label="Previous page" title="Previous page" disabled={data.page <= 1 || pending} onClick={() => turn(data.page - 1)}>
        <ChevronLeft className="size-4" />
      </Button>
      <span className="whitespace-nowrap tabular-nums">
        <span className="max-sm:sr-only">Page </span>
        {data.page} / {data.pageCount}
      </span>
      <Button variant="outline" size="icon" className={step} aria-label="Next page" title="Next page" disabled={data.page >= data.pageCount || pending} onClick={() => turn(data.page + 1)}>
        <ChevronRight className="size-4" />
      </Button>
    </nav>
  );
}

function ListTools({
  columns,
  onColumns,
  layout,
  moreViews,
  table,
  onTable,
  onView,
  anySelected,
  onSelectAll,
  savedViews,
}: {
  table: "simple" | "full";
  onTable: (next: "simple" | "full") => void;
  columns: string[];
  onColumns: (next: string[]) => void;
  layout: QueueLayout;
  moreViews: boolean;
  onView: (next: QueueLayout) => void;
  anySelected: boolean;
  onSelectAll: (on: boolean) => void;
  savedViews: React.ReactNode;
}) {
  const { sp } = useQueueNav();
  const router = useRouter();
  // One saved-views menu for every screen size, so it always knows the view in
  // use. A phone has no room for its button: "Saved views" in the menu opens it.
  const savedRef = React.useRef<HTMLSpanElement>(null);
  const openSaved = React.useRef(false);
  const [busy, setBusy] = React.useState<"export" | "score" | null>(null);

  async function exportCsv() {
    setBusy("export");
    try {
      const result = await exportLeadQueue(Object.fromEntries(sp.entries()));
      if (!result.success) return void toast.error(result.error);
      downloadCSV(`leads-${new Date().toISOString().split("T")[0]}.csv`, toCSV(result.data.headers, result.data.rows));
      const { matched, rows } = result.data;
      if (rows.length < matched) toast.warning(`${rows.length} of ${matched} leads exported`, { description: "One file holds at most 10,000 leads. Narrow the filters for the rest." });
      else toast.success(`${rows.length} leads exported`);
    } catch {
      toast.error("The export did not finish. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function scoreAll() {
    setBusy("score");
    try {
      const result = await aiScoreAllLeads();
      if (!result.success) return void toast.error(result.error);
      toast.success(`AI scored ${result.data.updatedCount} leads`);
      router.refresh();
    } catch {
      toast.error("AI scoring did not finish. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-[3px] md:ml-[5px] md:border-l md:border-border md:pl-[9px]">
      <span
        ref={savedRef}
        className="max-md:invisible max-md:absolute max-md:bottom-3 max-md:right-0 md:[&_button]:size-8 md:[&_button]:rounded-lg md:[&_button]:border-transparent! md:[&_button:not(:hover)]:bg-transparent! md:[&_button]:shadow-none md:[&_button:not(.text-primary)]:text-muted-foreground md:[&_button:hover]:bg-primary/5 md:[&_button:hover]:text-primary"
      >
        {savedViews}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={cn(ICON_BUTTON, "hidden", layout === "list" && "md:inline-flex")} aria-label="Choose columns" title="Columns">
            <Columns3Cog className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="leads-menu max-h-96 w-52 overflow-y-auto">
          {moreViews && (
            <>
              <DropdownMenuLabel>Table</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={table} onValueChange={(v) => onTable(v === "full" ? "full" : "simple")}>
                <DropdownMenuRadioItem value="simple" onSelect={(e) => e.preventDefault()}>Simple</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="full" onSelect={(e) => e.preventDefault()}>All columns</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {table === "full" && <DropdownMenuSeparator />}
            </>
          )}
          {table === "full" && <DropdownMenuLabel>Show columns</DropdownMenuLabel>}
          {table === "full" && LEAD_COLUMNS.map((c) => (
            <DropdownMenuCheckboxItem
              key={c.id}
              checked={columns.includes(c.id)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) => onColumns(on ? [...columns, c.id] : columns.filter((id) => id !== c.id))}
            >
              {c.label}
            </DropdownMenuCheckboxItem>
          ))}
          {table === "full" && <DropdownMenuSeparator />}
          {table === "full" && <DropdownMenuItem onSelect={() => onColumns(BASE_COLUMNS)}>Back to the standard columns</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={cn(ICON_BUTTON, "max-md:h-10 max-md:w-10 max-md:rounded-[10px] max-md:border max-md:border-border max-md:bg-card")}
            aria-label="List tools"
            title="List tools"
            disabled={busy !== null}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Ellipsis className="size-4" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="leads-menu w-60 max-md:[&_[role=menuitem]]:min-h-10"
          onCloseAutoFocus={(e) => {
            if (!openSaved.current) return;
            openSaved.current = false;
            e.preventDefault();
            // A menu button opens on Enter; a scripted click does not open it.
            savedRef.current?.querySelector("button")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          }}
        >
          <DropdownMenuItem className="md:hidden" onSelect={() => (openSaved.current = true)}>
            <Bookmark className="size-4" /> Saved views
          </DropdownMenuItem>
          {layout === "list" && (
            <DropdownMenuItem className="md:hidden" onSelect={() => onSelectAll(!anySelected)}>
              <ListChecks className="size-4" /> {anySelected ? "Clear selection" : "Select all on this page"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void exportCsv()}>
            <Download className="size-4" /> Export this list
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void scoreAll()}>
            <Sparkles className="size-4" /> AI score all
          </DropdownMenuItem>
          {moreViews && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Other views</DropdownMenuLabel>
              {OTHER_VIEWS.map((v) => (
                <DropdownMenuItem key={v.value} onSelect={() => layout !== v.value && onView(v.value)}>
                  <v.icon className="size-4" />
                  <span className="flex-1">
                    {v.label} <span className="text-[12px] text-muted-foreground">{v.hint}</span>
                  </span>
                  {layout === v.value && <Check className="size-4 text-primary" aria-label="In use" />}
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function BulkActions({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const router = useRouter();
  const perms = useLeadPerms();
  const [wonId, setWonId] = React.useState<string | null>(null);
  const [lostIds, setLostIds] = React.useState<string[]>([]);
  const [deleteIds, setDeleteIds] = React.useState<string[]>([]);
  const plural = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;

  // Some leads can be refused (Qualified and Won need details on the lead), so
  // the message says how many were left alone and why.
  function report(result: Awaited<ReturnType<typeof bulkChangeLeadStatus>>, verb: string) {
    if (!result.success) return void toast.error(result.error);
    const { count, skipped, skippedReason } = result.data;
    if (skipped > 0) toast.warning(`${verb} ${plural(count)}. ${skipped} skipped.`, { description: skippedReason, duration: 8000 });
    else toast.success(`${verb} ${plural(count)}`);
    router.refresh();
  }

  const mark = (status: "CONTACTED" | "QUALIFIED", label: string, verb: string): BulkAction => ({
    id: `mark-${status}`,
    label,
    icon: TagIcon,
    onClick: async (picked) => report(await bulkChangeLeadStatus({ ids: picked, status }), verb),
  });

  async function markWon(picked: string[]) {
    // Won needs each lead's own booking value. One lead: ask for it.
    if (picked.length === 1) return setWonId(picked[0]);
    const result = await bulkChangeLeadStatus({ ids: picked, status: "WON" });
    const oneByOne = "Won needs each lead's booking value. Mark those leads Won one at a time from the Status column.";
    const needsValue = (reason?: string) => !!reason?.includes(WON_BOOKING_GAP);
    if (!result.success && needsValue(result.error)) {
      return void toast.error("None of the selected leads has a booking value yet.", { description: oneByOne, duration: 8000 });
    }
    if (result.success && needsValue(result.data.skippedReason)) {
      return report({ ...result, data: { ...result.data, skippedReason: oneByOne } }, "Won");
    }
    report(result, "Won");
  }

  const actions: BulkAction[] = [
    ...(perms.canUpdate
      ? [
          mark("CONTACTED", "Mark contacted", "Updated"),
          mark("QUALIFIED", "Mark qualified", "Qualified"),
          { id: "mark-WON", label: "Mark won", icon: TagIcon, onClick: markWon },
          { id: "mark-LOST", label: "Mark lost", icon: TagIcon, onClick: async (picked: string[]) => setLostIds(picked) },
        ]
      : []),
    ...(perms.canDelete
      ? [
          {
            id: "delete",
            label: "Delete",
            icon: TrashIcon,
            variant: "destructive" as const,
            onClick: async (picked: string[]) => setDeleteIds(picked),
          },
        ]
      : []),
  ];

  return (
    <>
      {/* As wide as its buttons, so on a laptop they stay on one line. On a phone Clear sits beside the count. */}
      <div className="contents [&>.fixed]:w-max max-md:[&>.fixed]:gap-x-4 max-md:[&>.fixed]:gap-y-2 max-md:[&>.fixed>.w-px]:hidden max-md:[&>.fixed>div:nth-child(3)]:order-last">
        <BulkActionBar
          selectedCount={ids.length}
          selectedIds={ids}
          actions={actions}
          onClearSelection={onDone}
          extra={perms.canAssign ? <BulkAssignPopover selectedIds={ids} onDone={onDone} /> : undefined}
        />
      </div>
      {wonId && (
        <MarkWonDialog
          leadId={wonId}
          open
          onOpenChange={(open) => !open && setWonId(null)}
          onWon={() => {
            onDone();
            router.refresh();
          }}
        />
      )}
      <DeleteLeadsDialog
        open={deleteIds.length > 0}
        onOpenChange={(open) => !open && setDeleteIds([])}
        what={plural(deleteIds.length)}
        onDelete={async (reason) => {
          const result = await bulkDeleteLeads({ ids: deleteIds, ...reason });
          if (!result.success) {
            toast.error(result.error);
            return false;
          }
          const { count, kept, missedKept } = result.data;
          const why = [kept ? `${plural(kept)} kept: they have a deal or a payment.` : null, missedKept].filter(Boolean).join(" ");
          const extra = why ? { description: why, duration: 10000 } : undefined;
          if (count > 0) toast.success(`Moved ${plural(count)} to Trash`, extra);
          else toast.error("Nothing was deleted", extra);
          onDone();
          router.refresh();
          return true;
        }}
      />
      <MarkLostDialog
        open={lostIds.length > 0}
        onOpenChange={(open) => !open && setLostIds([])}
        who={plural(lostIds.length)}
        onSave={async (why) => {
          const result = await bulkChangeLeadStatus({ ids: lostIds, status: "LOST", ...why });
          report(result, "Marked lost");
          return result.success;
        }}
      />
    </>
  );
}
