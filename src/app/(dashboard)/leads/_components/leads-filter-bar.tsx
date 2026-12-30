"use client";

// ============================================================
// Leads filter bar — ownership scope + event-date period + creation period +
// status. Writes state to the URL (?scope=&status=&eventFrom=&eventTo=
// &createdFrom=&createdTo=) so the server page re-queries with fresh data.
// Mirrors the BdFilterBar pattern (URL as the single source of filter truth).
//
// The scope toggle is DISPLAY ONLY: `getLeads` re-resolves the scope from the
// signed-in user's role, so hiding "All leads" here is a courtesy, not the guard.
//
// MOBILE LAYOUT — four controls (status, venue, two date ranges) add up to well
// over 900px, so below `md` the rail collapses to a single "Filters" button with
// an active-count badge that opens a bottom sheet. The controls themselves are
// declared ONCE (`controls` below) and rendered into whichever container the
// breakpoint reveals, so the two layouts can never drift apart. Every control
// carries `w-full md:w-[…]` — full-width and thumb-sized inside the sheet, the
// original fixed width in the desktop rail.
// ============================================================

import { useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  CalendarDays,
  CalendarPlus,
  Trophy,
  Loader2,
  SlidersHorizontal,
  Users,
  User,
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
import { ViewTabs } from "@/components/ui/view-tabs";
import { ENQUIRY_SOURCE_OPTIONS } from "@/lib/enquiry-source";
import { SALES_TEAMS, salesTeamLabel, UNSORTED } from "@/lib/crm/sales-team";
import { areaFilterOptions } from "@/lib/crm/areas";
import { useCustomLeadAreas } from "@/components/crm/lead-area-select";
import { CommitDateInput } from "@/components/ui/commit-date-input";
import { getLeadCampaignOptions } from "@/actions/lead-queue.actions";
import { QUEUE_FILTER_KEYS } from "@/lib/crm/lead-queue-params";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { AD_QUALITY_LABEL, STATUS_TABS, titleCase } from "./queue/labels";
import { MultiPick, type PickOption } from "./queue/multi-pick";
import { QueueSearch } from "./queue/queue-bars";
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
  /** Server-resolved: may this viewer switch to "All leads" / "Unassigned"? */
  canViewAll: boolean;
  manages: boolean;
  /** Server-resolved effective scope (a downgraded "all" shows as "mine"). */
  scope: "mine" | "team" | "all" | "unassigned" | "venue";
  /** The viewer's own sales team — adds the "Team leads" tab. */
  viewerTeam?: string | null;
  /** A venue-scoped viewer (Customer Relationship Manager): venue / mine tabs. */
  isVenueViewer?: boolean;
  /** The team a manager narrowed to (a key or UNSORTED), or null for every team. */
  teamFilter?: string | null;
  /** Active halls/properties for the venue filter. */
  venues: { id: string; name: string }[];
  /**
   * Occasions actually on record, spellings merged, each with the number of
   * rows picking it will show under the current scope and filters.
   */
  occasions?: { value: string; label: string; count: number }[];
  /** Status, source and owner choices with the number of leads each would show. */
  counts: Pick<LeadQueueData, "statusCounts" | "sourceCounts" | "ownerOptions">;
  /** Saved views, columns and tools, at the end of the same row. */
  tools?: ReactNode;
}

export function LeadsFilterBar({
  canViewAll,
  manages,
  scope,
  viewerTeam = null,
  isVenueViewer = false,
  teamFilter = null,
  venues,
  occasions = [],
  counts,
  tools,
}: LeadsFilterBarProps) {
  const { sp, go: push, pending } = useQueueNav();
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
  // "Clear filters" also clears the search and the quick filter, and any
  // sort, so nothing can keep changing the list unseen.
  const filtersActive = !!sp.get("sort") || QUEUE_FILTER_KEYS.some((k) => !!sp.get(k));
  const [sheetOpen, setSheetOpen] = useState(false);

  // "Follow-up overdue" / "Never contacted" arrive from the work strip and have
  // no control in the panel, so they show as a chip you can remove.
  const due = sp.get("due");
  const dueChip = due && DUE_LABEL[due] ? (
    <button
      type="button"
      onClick={() => push({ due: null })}
      className="inline-flex h-9 shrink-0 animate-chip-in items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-detail font-medium text-primary hover:bg-primary/15"
      aria-label={`Remove filter: ${DUE_LABEL[due]}`}
    >
      {DUE_LABEL[due]}
      <X className="size-3.5" />
    </button>
  ) : null;

  // "Sold" (first advance in the period) arrives from the dashboard and has no
  // control in the panel either.
  const soldFrom = sp.get("soldFrom");
  const soldTo = sp.get("soldTo");
  const soldLabel =
    soldFrom || soldTo
      ? `Sold ${soldFrom && soldTo ? `${chipDay(soldFrom)} – ${chipDay(soldTo)}` : soldFrom ? `from ${chipDay(soldFrom)}` : `until ${chipDay(soldTo!)}`}`
      : null;
  const soldChip = soldLabel ? (
    <button
      type="button"
      onClick={() => push({ soldFrom: null, soldTo: null })}
      className="inline-flex h-9 shrink-0 animate-chip-in items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-detail font-medium text-primary hover:bg-primary/15"
      aria-label={`Remove filter: ${soldLabel}`}
      title="First advance received in this period, each booking once"
    >
      {soldLabel}
      <X className="size-3.5" />
    </button>
  ) : null;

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

  // Ownership scope: My / (Team) / All for everyone, plus the team picker for
  // managers (Unassigned is a quick filter just below, so it can stand out).
  // This is a view switch, not a filter, so it stays OUT of the mobile sheet
  // and one tap away. The scope is always written explicitly because the
  // default differs by person ("team" for a rep in a team, "mine" otherwise).
  const teamTab = viewerTeam
    ? [{ value: "team" as const, label: `${salesTeamLabel(viewerTeam)} team`, icon: Users }]
    : [];
  // A Customer Relationship Manager: their venues' leads (default) / My leads,
  // plus every lead in the company when they hold leads:assign.
  const scopeTabs = isVenueViewer || scope === "venue" ? (
    <ViewTabs
      value={scope}
      onValueChange={(v) => push({ scope: v })}
      options={[
        { value: "venue", label: "My venue leads", icon: Users },
        { value: "mine", label: "My leads", icon: User },
        ...(canViewAll ? [{ value: "all" as const, label: "All leads", icon: Users }] : []),
      ]}
    />
  ) : canViewAll ? (
    <ViewTabs
      value={scope}
      onValueChange={(v) => push({ scope: v })}
      options={[
        { value: "mine", label: "My leads", icon: User },
        ...teamTab,
        { value: "all", label: "All leads", icon: Users },
      ]}
    />
  ) : null;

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
        <SelectTrigger className={cn("h-9", className)} aria-label="Sales team">
          {/* Written out so the name is there on the first paint. */}
          <SelectValue>{teamFilter === UNSORTED ? "Unsorted" : (SALES_TEAMS.find((t) => t.key === teamFilter)?.short ?? "All teams")}</SelectValue>
        </SelectTrigger>
        <SelectContent>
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

  return (
    <div className="space-y-2 md:space-y-0">
      {/* Phone: whose leads, and which team, on one line. */}
      {scopeTabs && (
        <div className="flex items-center gap-2 md:hidden">
          <div className="min-w-0 flex-1">{scopeTabs}</div>
          {teamPicker("w-32 shrink-0")}
        </div>
      )}

      {/* Mobile: one "Filters" button + a bottom sheet holding the controls. */}
      <div className="flex items-center gap-2 md:hidden">
        <QueueSearch className="min-w-0 flex-1" />
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" className="h-9 shrink-0 px-3" aria-label="Filters">
              <SlidersHorizontal className="size-4" />
              {activeCount > 0 && (
                <span key={activeCount} className="numeric animate-chip-in rounded-full bg-primary/12 px-2 py-0.5 text-meta font-semibold text-primary">
                  {activeCount}
                </span>
              )}
            </Button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="max-h-[85dvh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <SheetHeader className="pb-0">
              <SheetTitle>Filter leads</SheetTitle>
            </SheetHeader>
            <div className="space-y-4 px-5">{controls}</div>
            <div className="flex gap-2 px-5 pb-5">
              {filtersActive && (
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={clearFilters}
                >
                  <X className="size-3.5" />
                  Clear all
                </Button>
              )}
              <Button className="flex-1" onClick={() => setSheetOpen(false)}>
                Show results
              </Button>
            </div>
          </SheetContent>
        </Sheet>
        {tools}
      </div>
      {/* Their own line: beside the search they squeezed it to nothing. */}
      {filtersActive && (
        <div className="flex flex-wrap items-center gap-2 md:hidden">
          {dueChip}
          {soldChip}
          <Button variant="ghost" size="sm" className="h-9 text-muted-foreground" onClick={clearFilters}>
            <X className="size-3.5" />
            Clear filters
          </Button>
        </div>
      )}

      {/* Desktop: Apple-style editing — scope tabs stay one tap away, and the
          five filter controls collapse behind ONE "Filters" button with an
          active-count badge (the same pattern mobile already uses). The page
          opens with content, not a wall of dropdowns. The List/Board switch
          (LeadsViews) sits at the right end of this same row. */}
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        {scopeTabs}
        {teamPicker("w-32")}
        <QueueSearch className="min-w-44 max-w-80 flex-1" />

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-9">
              <SlidersHorizontal className="size-4" />
              Filters
              {activeCount > 0 && (
                <span key={activeCount} className="numeric animate-chip-in rounded-full bg-primary/12 px-2 py-0.5 text-meta font-semibold text-primary">
                  {activeCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={8} className="max-h-[70dvh] w-80 space-y-3 overflow-y-auto p-4">
            {controls}
          </PopoverContent>
        </Popover>

        {dueChip}
          {soldChip}
        {filtersActive && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9 text-muted-foreground"
            onClick={clearFilters}
          >
            <X className="size-3.5" />
            Clear filters
          </Button>
        )}

        {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        <div className="ml-auto flex items-center gap-2">{tools}</div>
      </div>
    </div>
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
