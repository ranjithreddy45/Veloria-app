"use client";

// ============================================================
// Leads filter bar: search, team, status and every other filter, plus the
// chips that say what is on. Writes to the URL so the server page re-queries
// with fresh data (the URL is the single source of filter truth).
//
// The filter controls are declared ONCE (`controls` below) and rendered into a
// bottom sheet on a phone or a popover from `md`, so the two can never drift
// apart. Whose leads are shown (?scope) is chosen beside the page title.
// ============================================================

import { useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  CalendarDays,
  CalendarPlus,
  Trophy,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { ENQUIRY_SOURCE_OPTIONS } from "@/lib/enquiry-source";
import { SALES_TEAMS, UNSORTED } from "@/lib/crm/sales-team";
import { areaFilterOptions } from "@/lib/crm/areas";
import { useCustomLeadAreas } from "@/components/crm/lead-area-select";
import { CommitDateInput } from "@/components/ui/commit-date-input";
import { getLeadCampaignOptions } from "@/actions/lead-queue.actions";
import { NO_OWNER, parseQueueSort, QUEUE_FILTER_KEYS, type QueueSortColumn } from "@/lib/crm/lead-queue-params";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { AD_QUALITY_LABEL, STATUS_TABS, statusLabel, titleCase } from "./queue/labels";
import { MultiPick, type PickOption } from "./queue/multi-pick";
import { hasOwnTab, QueueSearch, StatusFilter, TOOL_BUTTON, TOOL_CHOSEN } from "./queue/queue-bars";
import { useQueueNav } from "./queue/use-queue-nav";

// Hall/Property sentinels (same reason — no empty SelectItem value).
const ANY_VENUE = "ALL";
const ANY_OCCASION = "__any_occasion";
const UNASSIGNED_VENUE = "UNASSIGNED";
const ANY_AREA = "__any_area";
const ANY_QUALITY = "__any_quality";
// Ad quality (the Google Ads review) — NOT the sales status. "Qualified" here
// means "a real enquiry"; Status = Qualified is the sales stage.
const QUALITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: ANY_QUALITY, label: "Any ad quality" },
  { value: "UNREVIEWED", label: "Ad quality: Unreviewed" },
  { value: "QUALIFIED", label: "Ad quality: Qualified" },
  { value: "JUNK", label: "Ad quality: Any junk / duplicate" },
  ...Object.entries(AD_QUALITY_LABEL)
    .filter(([value]) => value !== "UNREVIEWED" && value !== "QUALIFIED")
    .map(([value, label]) => ({ value, label: `Ad quality: ${label}` })),
];
// Marketing-channel sentinels. "NONE" is a real, meaningful selection — contacts
// whose channel was never recorded — not the absence of a filter.
const ANY_CHANNEL = "ALL";
const ANY_CLICK = "any";
const ANY_TEAM = "__any_team";
const NO_CHANNEL = "NONE";

// What the number on the Filters button counts: the choices made in the panel.
// Search and the quick filters have their own controls on the page.
// The sold period comes only from the dashboard and shows as a chip instead.
const PANEL_KEYS = QUEUE_FILTER_KEYS.filter((k) => k !== "q" && k !== "show" && k !== "due" && k !== "soldFrom" && k !== "soldTo");

const SORT_LABEL: Record<QueueSortColumn, string> = {
  name: "lead",
  event: "event date",
  value: "budget",
  score: "score",
  ai: "AI score",
  touches: "touches",
  touched: "last activity",
  modified: "last modified",
  created: "came in",
};

const DUE_LABEL: Record<string, string> = {
  overdue: "Follow-up overdue",
  untouched: "Never contacted",
  waiting: "Reply or follow-up due",
  late: "Past first-response deadline",
};

const CHIP_DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "1 Dec 2026" for a yyyy-mm-dd day; the raw text if it doesn't parse. */
function chipDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : CHIP_DAY.format(d);
}

export interface LeadsFilterBarProps {
  manages: boolean;
  /** Server-resolved effective scope (a downgraded "all" shows as "mine"). */
  scope: "mine" | "team" | "all" | "unassigned" | "venue";
  /** The team a manager narrowed to (a key or UNSORTED), or null for every team. */
  teamFilter?: string | null;
  /** Active halls/properties for the venue filter. */
  venues: { id: string; name: string }[];
  /**
   * Occasions actually on record, spellings merged, each with the number of
   * rows picking it will show under the current scope and filters.
   */
  occasions?: { value: string; label: string; count: number }[];
  /** Status, source and owner choices with the number of leads each would show, and the leads in the list. */
  counts: Pick<LeadQueueData, "statusCounts" | "sourceCounts" | "ownerOptions" | "total">;
  /** Saved views, columns and tools, at the end of the same row. */
  tools?: ReactNode;
}

export function LeadsFilterBar({
  manages,
  scope,
  teamFilter = null,
  venues,
  occasions = [],
  counts,
  tools,
}: LeadsFilterBarProps) {
  const { sp, go: push } = useQueueNav();
  const [campaigns, setCampaigns] = useState<PickOption[] | null>(null);
  const picked = (key: string) => (sp.get(key) ?? "").split(",").filter(Boolean);

  const venue = sp.get("venue") ?? ANY_VENUE;
  const area = sp.get("area") ?? ANY_AREA;
  const customAreas = useCustomLeadAreas();
  const areaOptions = useMemo(() => areaFilterOptions(customAreas), [customAreas]);
  const quality = sp.get("quality") ?? ANY_QUALITY;
  const eventFrom = sp.get("eventFrom") ?? "";
  const eventTo = sp.get("eventTo") ?? "";
  const coldFirst = sp.get("sort") === "cold";
  const channel = sp.get("channel") ?? ANY_CHANNEL;
  const occasion = sp.get("occasion") ?? ANY_OCCASION;
  const createdFrom = sp.get("createdFrom") ?? "";
  const createdTo = sp.get("createdTo") ?? "";
  const wonFrom = sp.get("wonFrom") ?? "";
  const wonTo = sp.get("wonTo") ?? "";

  const activeCount = PANEL_KEYS.filter((k) => !!sp.get(k)).length + (coldFirst ? 1 : 0);
  const sort = parseQueueSort(sp.get("sort") ?? undefined);
  // "Clear all" also clears the search and the quick filter, and any sort, so
  // nothing can keep changing the list unseen.
  const filtersActive = sort.by !== "todo" || QUEUE_FILTER_KEYS.some((k) => !!sp.get(k));
  // A quick filter with its own tab is already named by the tab.
  const showsRow = sort.by !== "todo" || !hasOwnTab(sp.get("show")) || QUEUE_FILTER_KEYS.some((k) => k !== "show" && !!sp.get(k));
  const [sheetOpen, setSheetOpen] = useState(false);

  const teamName = teamFilter === UNSORTED ? "Unsorted" : (SALES_TEAMS.find((t) => t.key === teamFilter)?.short ?? "All teams");
  const labelIn = (options: { value: string; label: string }[], value: string) => options.find((o) => o.value === value)?.label ?? value;
  const some = (key: string, label: (v: string) => string) => {
    const values = picked(key);
    return values.length > 2 ? `${label(values[0])} and ${values.length - 1} more` : values.map(label).join(", ");
  };
  const period = (word: string, from: string | null, to: string | null) =>
    from && to ? `${word} ${chipDay(from)} – ${chipDay(to)}` : from ? `${word} from ${chipDay(from)}` : to ? `${word} until ${chipDay(to)}` : null;

  // Everything that is narrowing the list, each with its own way off. "due"
  // and "sold" arrive from other pages and have no control in the panel.
  const due = sp.get("due");
  const chips: { keys: string[]; label: string | null | undefined; title?: string }[] = [
    { keys: ["due"], label: due && DUE_LABEL[due] },
    {
      keys: ["soldFrom", "soldTo"],
      label: period("Sold", sp.get("soldFrom"), sp.get("soldTo")),
      title: "First advance received in this period, each booking once",
    },
    { keys: ["status"], label: some("status", statusLabel) },
    { keys: ["owner"], label: some("owner", (v) => (v === NO_OWNER ? "Unassigned" : labelIn(counts.ownerOptions, v))) },
    { keys: ["source"], label: some("source", titleCase) },
    { keys: ["campaign"], label: sp.get("campaign") },
    { keys: ["click"], label: sp.get("click") && (sp.get("click") === "yes" ? "Click ID captured" : "No click ID") },
    { keys: ["quality"], label: sp.get("quality") && labelIn(QUALITY_OPTIONS, quality) },
    { keys: ["venue"], label: sp.get("venue") && (venue === UNASSIGNED_VENUE ? "No hall chosen" : (venues.find((v) => v.id === venue)?.name ?? "Hall")) },
    { keys: ["area"], label: sp.get("area") && labelIn(areaOptions, area) },
    { keys: ["occasion"], label: sp.get("occasion") && labelIn(occasions, occasion) },
    { keys: ["channel"], label: sp.get("channel") && (channel === NO_CHANNEL ? "Channel not recorded" : labelIn([...ENQUIRY_SOURCE_OPTIONS], channel)) },
    { keys: ["eventFrom", "eventTo"], label: period("Event", eventFrom, eventTo) },
    { keys: ["createdFrom", "createdTo"], label: period("Came in", createdFrom, createdTo) },
    { keys: ["wonFrom", "wonTo"], label: period("Won", wonFrom, wonTo) },
    { keys: ["sort"], label: sort.by === "cold" ? "Needs follow-up" : sort.by !== "todo" ? `Sorted by ${SORT_LABEL[sort.by]} ${"desc" in sort && sort.desc ? "↓" : "↑"}` : null },
  ];

  const clearFilters = () => {
    push({ ...Object.fromEntries(QUEUE_FILTER_KEYS.map((k) => [k, null])), sort: null });
  };

  // Declared once, rendered into either the sheet (mobile) or the rail
  // (desktop) — only one of the two containers is ever visible.
  const controls = (
    <>
      <MultiPick
        label="Status"
        options={STATUS_TABS.map((t) => ({ ...t, count: counts.statusCounts[t.value] ?? 0 }))}
        value={picked("status")}
        onChange={(v) => push({ status: v.join(",") })}
      />
      <MultiPick
        label="Owner"
        options={counts.ownerOptions}
        value={picked("owner")}
        onChange={(v) => push({ owner: v.join(",") })}
      />
      <MultiPick
        label="Source"
        options={Object.entries(counts.sourceCounts)
          .map(([value, count]) => ({ value, label: titleCase(value), count: count ?? 0 }))
          .sort((a, b) => b.count - a.count)}
        value={picked("source")}
        onChange={(v) => push({ source: v.join(",") })}
      />
      <MultiPick
        label="Campaign"
        options={campaigns}
        value={sp.get("campaign") ? [sp.get("campaign")!] : []}
        // One campaign at a time: names can contain commas.
        onChange={(v) => push({ campaign: v.at(-1) ?? null })}
        onOpen={() => {
          void getLeadCampaignOptions(Object.fromEntries(sp.entries())).then((res) =>
            res.success ? setCampaigns(res.data.map((c) => ({ ...c, label: c.value }))) : toast.error(res.error),
          ).catch(() => toast.error("Campaigns could not be loaded."));
        }}
        empty="No campaign is recorded on these leads"
      />
      <Select value={sp.get("click") ?? ANY_CLICK} onValueChange={(v) => push({ click: v === ANY_CLICK ? null : v })}>
        <SelectTrigger className="h-9 w-full" aria-label="Filter by Google click ID">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_CLICK}>Click ID: any</SelectItem>
          <SelectItem value="yes">Click ID: captured</SelectItem>
          <SelectItem value="no">Click ID: none</SelectItem>
        </SelectContent>
      </Select>

      {/* Ad quality (Google Ads review) — next to Status, labelled so the two "Qualified"s can't be confused */}
      <Select
        value={quality}
        onValueChange={(v) => push({ quality: v === ANY_QUALITY ? null : v })}
      >
        <SelectTrigger className="h-9 w-full" aria-label="Filter by ad quality">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {QUALITY_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* Hall / Property (preferred venue) */}
      <Select
        value={venue}
        onValueChange={(v) => push({ venue: v === ANY_VENUE ? null : v })}
      >
        <SelectTrigger
          className="h-9 w-full"
          aria-label="Filter by hall / property"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_VENUE}>All halls / properties</SelectItem>
          <SelectItem value={UNASSIGNED_VENUE}>Unassigned</SelectItem>
          {venues.map((v) => (
            <SelectItem key={v.id} value={v.id}>
              {v.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* Area (where in Bengaluru): a whole zone, one area, or not known yet */}
      <Select
        value={area}
        onValueChange={(v) => push({ area: v === ANY_AREA ? null : v })}
      >
        <SelectTrigger className="h-9 w-full" aria-label="Filter by area">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_AREA}>All areas</SelectItem>
          {areaOptions.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/*
        Occasion. Lead.eventType is free text, so the options are built from
        what is actually on record with spellings merged ("Birthday Party" and
        "Birthday" are one option) — see lib/crm/occasion.ts. If the URL names
        an occasion no lead has, it is still listed so the select can show why
        the list is empty instead of snapping back to "All".
      */}
      <Select
        value={occasion}
        onValueChange={(v) => push({ occasion: v === ANY_OCCASION ? null : v })}
      >
        <SelectTrigger className="h-9 w-full" aria-label="Filter by occasion">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_OCCASION}>All occasions</SelectItem>
          {occasions.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label} <span className="text-muted-foreground tabular-nums">· {o.count}</span>
            </SelectItem>
          ))}
          {occasion !== ANY_OCCASION && !occasions.some((o) => o.value === occasion) && (
            <SelectItem value={occasion}>{occasion} · 0</SelectItem>
          )}
        </SelectContent>
      </Select>

      {/*
        The follow-up worklist. Sorting by "who has been left alone longest"
        is the question the team actually asks every morning, and until the
        engagement roll-up existed there was no column that could answer it.
      */}
      <button
        type="button"
        onClick={() => push({ sort: coldFirst ? null : "cold" })}
        aria-pressed={coldFirst}
        className={cn(
          "h-9 rounded-lg border px-3 text-body font-medium transition-colors",
          coldFirst
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-card text-foreground hover:bg-muted"
        )}
      >
        Needs follow-up
      </button>

      {/*
        Marketing channel. This is Contact.enquirySource, NOT Lead.source —
        the coarse buckets ad spend is planned and reconciled against. Set this
        to Google Ads and the Created range to the month, and the header count
        is directly comparable with what the ad platform reports.
      */}
      <Select
        value={channel}
        onValueChange={(v) => push({ channel: v === ANY_CHANNEL ? null : v })}
      >
        <SelectTrigger
          className="h-9 w-full"
          aria-label="Filter by marketing channel"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_CHANNEL}>All channels</SelectItem>
          {ENQUIRY_SOURCE_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
          <SelectItem value={NO_CHANNEL}>Not recorded</SelectItem>
        </SelectContent>
      </Select>

      {/* Event date period */}
      <DateRangeField
        icon={<CalendarDays className="size-4 shrink-0 text-muted-foreground" />}
        label="Event"
        from={eventFrom}
        to={eventTo}
        onFrom={(v) => push({ eventFrom: v || null })}
        onTo={(v) => push({ eventTo: v || null })}
      />

      {/* Lead creation period */}
      <DateRangeField
        icon={<CalendarPlus className="size-4 shrink-0 text-muted-foreground" />}
        label="Created"
        from={createdFrom}
        to={createdTo}
        onFrom={(v) => push({ createdFrom: v || null })}
        onTo={(v) => push({ createdTo: v || null })}
      />

      {/* Won period: the day the lead closed, whenever it came in or was marked Won */}
      <DateRangeField
        icon={<Trophy className="size-4 shrink-0 text-muted-foreground" />}
        label="Won"
        from={wonFrom}
        to={wonTo}
        onFrom={(v) => push({ wonFrom: v || null })}
        onTo={(v) => push({ wonTo: v || null })}
      />
      {(wonFrom || wonTo) && (createdFrom || createdTo) && (
        <p className="text-detail text-muted-foreground">
          Only leads that also came in during the Created dates are shown.{" "}
          <button type="button" className="font-medium text-primary hover:underline" onClick={() => push({ createdFrom: null, createdTo: null })}>
            Show every lead won in this period
          </button>
        </p>
      )}
    </>
  );

  // Managers look at one team's CRM at a time (or all of them). Picking a
  // team from "My leads" widens to All, or the switch would show only the
  // manager's own leads of that team.
  const teamPicker = (className: string) =>
    manages ? (
      <Select
        value={teamFilter ?? ANY_TEAM}
        onValueChange={(v) =>
          push({
            team: v === ANY_TEAM ? null : v,
            ...(v !== ANY_TEAM && (scope === "mine" || scope === "team" || scope === "venue") ? { scope: "all" } : {}),
          })
        }
      >
        <SelectTrigger className={className} aria-label="Sales team">
          {/* Written out so the name is there on the first paint. */}
          <SelectValue>
            <Users className="size-[15px]" aria-hidden />
            {teamName}
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value={ANY_TEAM}>All teams</SelectItem>
          {SALES_TEAMS.map((t) => (
            <SelectItem key={t.key} value={t.key}>
              {t.short}
            </SelectItem>
          ))}
          <SelectItem value={UNSORTED}>Unsorted</SelectItem>
        </SelectContent>
      </Select>
    ) : null;

  const filtersFace = (
    <>
      <SlidersHorizontal className="size-[15px]" aria-hidden />
      Filters
      {activeCount > 0 && (
        <span key={activeCount} className="numeric animate-chip-in rounded-md bg-primary/12 px-1.5 py-px text-[11px] font-bold text-primary">
          {activeCount}
        </span>
      )}
    </>
  );

  return (
    <>
      <div className="relative flex items-center gap-[7px] py-3 md:flex-wrap md:gap-[9px] md:px-[18px] md:py-3.5">
        <QueueSearch className="min-w-0 flex-1 md:mr-auto md:min-w-48 md:max-w-[410px]" />

        {teamPicker(cn(TOOL_BUTTON, "hidden md:flex md:data-[size=default]:h-[38px] dark:bg-card dark:hover:bg-primary/5 [&_svg]:text-current [&>svg]:opacity-100", teamFilter && TOOL_CHOSEN))}
        <StatusFilter data={counts} className="hidden md:inline-flex" />

        {/* Phone: a bottom sheet, which also holds the team. */}
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger className={cn(TOOL_BUTTON, "md:hidden", activeCount > 0 && TOOL_CHOSEN)}>{filtersFace}</SheetTrigger>
          <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <SheetHeader className="pb-0">
              <SheetTitle>Filter leads</SheetTitle>
            </SheetHeader>
            <div className="space-y-4 px-5">
              {teamPicker("w-full")}
              {controls}
            </div>
            <div className="flex gap-2 px-5 pb-5">
              {filtersActive && (
                <Button variant="outline" className="h-11 flex-1" onClick={clearFilters}>
                  <X className="size-3.5" />
                  Clear all
                </Button>
              )}
              <Button className="h-11 flex-1" onClick={() => setSheetOpen(false)}>
                Show results
              </Button>
            </div>
          </SheetContent>
        </Sheet>

        <Popover>
          <PopoverTrigger className={cn(TOOL_BUTTON, "hidden md:inline-flex", activeCount > 0 && TOOL_CHOSEN)}>{filtersFace}</PopoverTrigger>
          <PopoverContent align="end" sideOffset={8} className="max-h-[70dvh] w-80 space-y-3 overflow-y-auto p-4">
            {controls}
          </PopoverContent>
        </Popover>

        {tools}
      </div>

      {(showsRow || teamFilter) && (
        // A team alone is named by its own button on a laptop, so the row is only for the phone then.
        <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1.5 pb-2.5 text-[12px] md:px-5 md:pb-3", !showsRow && "md:hidden")}>
          <span className="mr-1 font-bold tabular-nums" role="status">
            {counts.total.toLocaleString("en-IN")} {counts.total === 1 ? "result" : "results"}
          </span>
          {teamFilter && (
            <span className="contents md:hidden">
              <FilterChip label={`${teamName} team`} onRemove={() => push({ team: null })} />
            </span>
          )}
          {chips.map(
            (c) =>
              c.label && (
                <FilterChip key={c.keys[0]} label={c.label} title={c.title} onRemove={() => push(Object.fromEntries(c.keys.map((k) => [k, null])))} />
              ),
          )}
          {filtersActive && (
            <button
              type="button"
              onClick={clearFilters}
              className="ml-auto inline-flex h-10 items-center gap-1 rounded-md px-1 text-[12px] font-semibold text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-7"
            >
              Clear all <X className="size-[13px]" aria-hidden />
            </button>
          )}
        </div>
      )}
    </>
  );
}

function FilterChip({ label, title, onRemove }: { label: string; title?: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      title={title}
      aria-label={`Remove filter: ${label}`}
      className="inline-flex h-10 min-w-0 max-w-64 animate-chip-in items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 text-[12px] font-semibold text-primary outline-none hover:bg-primary/15 focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-7"
    >
      <span className="truncate">{label}</span>
      <X className="size-[13px] shrink-0" aria-hidden />
    </button>
  );
}

// ------------------------------------------------------------
// One labelled from → to pair of native date inputs. Values are IST calendar
// days (yyyy-mm-dd); the server turns them into IST-anchored instants.
// ------------------------------------------------------------
function DateRangeField({
  icon,
  label,
  from,
  to,
  onFrom,
  onTo,
}: {
  icon: ReactNode;
  label: string;
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
}) {
  // Two 145px date inputs + label + arrow is ~360px — wider than a 375px
  // viewport before any page padding. On mobile the label moves onto its own
  // line and the two inputs share the row via flex-1/min-w-0; from `md` the
  // original single-row, fixed-width rail returns.
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        {icon}
        <span className="text-detail font-medium text-muted-foreground">
          {label}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <CommitDateInput
          value={from}
          max={to || undefined}
          aria-label={`${label} period from`}
          className="h-9 w-full min-w-0 flex-1"
          onCommit={onFrom}
        />
        <span className="shrink-0 text-sm text-muted-foreground">→</span>
        <CommitDateInput
          value={to}
          min={from || undefined}
          aria-label={`${label} period to`}
          className="h-9 w-full min-w-0 flex-1"
          onCommit={onTo}
        />
      </div>
    </div>
  );
}
