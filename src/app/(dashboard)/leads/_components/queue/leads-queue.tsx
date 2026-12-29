"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Columns3, Download, LayoutList, ListChecks, Loader2, SlidersVertical, Sparkles, SquareKanban } from "lucide-react";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ViewTabs } from "@/components/ui/view-tabs";
import { useLeadPerms } from "@/hooks/use-lead-perms";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { QUEUE_GROUP_LABEL } from "@/lib/crm/lead-queue";
import { parseQueueSort, QUEUE_FILTER_KEYS, ROWS_OPTIONS } from "@/lib/crm/lead-queue-params";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { downloadCSV, toCSV } from "@/lib/csv-export";
import { WON_BOOKING_GAP } from "@/lib/marketing/lead-status-rules";
import { cn } from "@/lib/utils";
import { BulkAssignPopover } from "../bulk-assign-popover";
import { LeadsFilterBar, type LeadsFilterBarProps } from "../leads-filter-bar";
import { AfterCallProvider } from "./after-call";
import { LeadBoard } from "./lead-board";
import { LeadCard } from "./lead-card";
import { BASE_COLUMNS, LEAD_COLUMNS, LeadTable } from "./lead-table";
import { NowProvider } from "./now-context";
import { QuickFilters, StatusTabs } from "./queue-bars";
import { TeamStrip } from "./team-strip";
import { QueueNavProvider, useQueueNav } from "./use-queue-nav";

/** What a saved view stores and puts back. */
const VIEW_KEYS = [...QUEUE_FILTER_KEYS, "scope", "team", "sort"] as const;

type LeadsQueueProps = {
  data: LeadQueueData;
  unassignedCount: number;
  /** What the scope tabs, search and Filters need from the server. */
  bar: Omit<LeadsFilterBarProps, "counts" | "tools">;
  /** The figures: above the list on a laptop, below it on a phone. */
  numbers: React.ReactNode;
  empty: React.ReactNode;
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
  empty,
}: LeadsQueueProps) {
  const { sp, current, go, pending } = useQueueNav();
  const [columns, setColumns] = useRememberedState<string[]>("lead-queue:columns", BASE_COLUMNS);
  const [selecting, setSelecting] = React.useState(false);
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

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="order-last md:order-none">
          <React.Fragment key="numbers">{numbers}</React.Fragment>
        </div>

        <TeamStrip data={data} />

        <div id="lead-list" className="scroll-mt-20" />
        <LeadsFilterBar
          {...bar}
          counts={data}
          tools={
            <>
              <SavedViewSelector entityType="LEAD" getCurrentState={currentView} onViewSelect={applyView} iconOnly />
              <ListTools
                columns={columns}
                onColumns={setColumns}
                board={!!board}
                selecting={selecting}
                onSelecting={(on) => {
                  setSelecting(on);
                  clearSelection();
                }}
              />
            </>
          }
        />
        <QuickFilters data={data} unassignedCount={unassignedCount} />
        <StatusTabs data={data} />

        {sp.get("status") === "WON" && (sp.get("createdFrom") || sp.get("createdTo")) && !sp.get("wonFrom") && !sp.get("wonTo") && (
          <p className="rounded-lg border border-border bg-card px-4 py-3 text-body">
            These won leads came in during the dates you chose.{" "}
            <button
              type="button"
              className="font-medium text-primary hover:underline"
              onClick={() => go({ wonFrom: sp.get("createdFrom"), wonTo: sp.get("createdTo"), createdFrom: null, createdTo: null })}
            >
              Show the leads that closed in these dates
            </button>
          </p>
        )}

        {data.truncated && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-body">
            There are more leads than this page can count. Narrow the filters to see the rest.
          </p>
        )}

        <div className={cn("transition-opacity", pending && "pointer-events-none opacity-60")} aria-busy={pending}>
          {data.total === 0 ? (
            empty
          ) : board ? (
            <LeadBoard board={board} />
          ) : (
            <>
              <ul className="space-y-2 md:hidden">
                {data.rows.map((lead, i) => (
                  <React.Fragment key={lead.id}>
                    {groupCounts && lead.group !== data.rows[i - 1]?.group && (
                      <li className="px-1 pt-1 text-detail font-semibold text-foreground/80">
                        {QUEUE_GROUP_LABEL[lead.group]}{" "}
                        <span className="font-normal tabular-nums text-muted-foreground">{groupCounts[lead.group]}</span>
                      </li>
                    )}
                    <LeadCard lead={lead} selecting={selecting} selected={selected.has(lead.id)} onSelect={(on) => select([lead.id], on)} />
                  </React.Fragment>
                ))}
              </ul>
              <div className="hidden md:block">
                <LeadTable rows={data.rows} visible={columns} groupCounts={groupCounts} selected={selected} onSelect={select} />
              </div>
              <Pager data={data} />
            </>
          )}
        </div>
      </div>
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
    window.scrollTo({ top: 0 });
  };
  return (
    <nav aria-label="Pages of leads" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-detail text-muted-foreground">
      <span className="tabular-nums">
        {from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")} of {data.total.toLocaleString("en-IN")}
      </span>
      <div className="flex items-center gap-2">
        <Select value={String(data.rowsPerPage)} onValueChange={(v) => go({ rows: v === String(ROWS_OPTIONS[0]) ? null : v })}>
          <SelectTrigger className="h-9 w-auto gap-1.5" aria-label="Leads per page">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROWS_OPTIONS.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n} a page
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="h-9" disabled={data.page <= 1 || pending} onClick={() => turn(data.page - 1)}>
          <ChevronLeft className="size-4" /> Back
        </Button>
        <Button variant="outline" size="sm" className="h-9" disabled={data.page >= data.pageCount || pending} onClick={() => turn(data.page + 1)}>
          Next <ChevronRight className="size-4" />
        </Button>
      </div>
    </nav>
  );
}

function ListTools({
  columns,
  onColumns,
  board,
  selecting,
  onSelecting,
}: {
  columns: string[];
  onColumns: (next: string[]) => void;
  board: boolean;
  selecting: boolean;
  onSelecting: (on: boolean) => void;
}) {
  const { sp, go } = useQueueNav();
  const router = useRouter();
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
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="hidden size-9 md:inline-flex" aria-label="Choose columns" title="Columns">
            <Columns3 className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-96 w-52 overflow-y-auto">
          <DropdownMenuLabel>Show columns</DropdownMenuLabel>
          {LEAD_COLUMNS.map((c) => (
            <DropdownMenuCheckboxItem
              key={c.id}
              checked={columns.includes(c.id)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) => onColumns(on ? [...columns, c.id] : columns.filter((id) => id !== c.id))}
            >
              {c.label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onColumns(BASE_COLUMNS)}>Back to the standard columns</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="size-9" aria-label="List tools" title="Tools" disabled={busy !== null}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <SlidersVertical className="size-4" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem className="md:hidden" onSelect={() => onSelecting(!selecting)}>
            <ListChecks className="mr-2 size-3.5" /> {selecting ? "Stop selecting" : "Select leads"}
          </DropdownMenuItem>
          <DropdownMenuItem className="sm:hidden" onSelect={() => go({ layout: board ? null : "board" })}>
            {board ? <LayoutList className="mr-2 size-3.5" /> : <SquareKanban className="mr-2 size-3.5" />}
            {board ? "Show as a list" : "Show as a board"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportCsv()}>
            <Download className="mr-2 size-3.5" /> Export this list
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void scoreAll()}>
            <Sparkles className="mr-2 size-3.5" /> AI score all
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ViewTabs
        className="hidden sm:inline-flex"
        value={board ? "board" : "list"}
        onValueChange={(v) => go({ layout: v === "board" ? "board" : null })}
        options={[
          { value: "list", label: "List", icon: LayoutList },
          { value: "board", label: "Board", icon: SquareKanban },
        ]}
      />
    </>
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
      <BulkActionBar
        selectedCount={ids.length}
        selectedIds={ids}
        actions={actions}
        onClearSelection={onDone}
        extra={perms.canAssign ? <BulkAssignPopover selectedIds={ids} onDone={onDone} /> : undefined}
      />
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
