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

import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  CalendarDays,
  CalendarPlus,
  Inbox,
  Loader2,
  SlidersHorizontal,
  Users,
  User,
  X,
} from "lucide-react";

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
import { salesTeamLabel } from "@/lib/crm/sales-team";
import { areaFilterOptions } from "@/lib/crm/areas";
import { useCustomLeadAreas } from "@/components/crm/lead-area-select";
import { TeamSwitcher } from "@/components/crm/team-switcher";
import { CommitDateInput } from "@/components/ui/commit-date-input";

// Sentinel for "no status filter" — a shadcn SelectItem can't take value="".
const ANY_STATUS = "ALL";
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
  { value: "JUNK", label: "Ad quality: Junk / duplicate" },
];
// Marketing-channel sentinels. "NONE" is a real, meaningful selection — contacts
// whose channel was never recorded — not the absence of a filter.
const ANY_CHANNEL = "ALL";
const NO_CHANNEL = "NONE";

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: ANY_STATUS, label: "All statuses" },
  { value: "NEW", label: "New" },
  { value: "NOT_CONNECTED", label: "Not Connected" },
  { value: "CONTACT_NOT_CONNECTED", label: "Contact not Connected" },
  { value: "CONTACTED", label: "Contacted" },
  { value: "QUALIFIED", label: "Qualified" },
  { value: "PROPOSAL_SENT", label: "Proposal Sent" },
  { value: "NEGOTIATION", label: "Negotiation" },
  { value: "WON", label: "Won" },
  { value: "LOST", label: "Lost" },
];

// The URL keys this bar owns — cleared together by "Clear filters".
const FILTER_KEYS = [
  "status",
  "venue",
  "area",
  "quality",
  "eventFrom",
  "eventTo",
  "createdFrom",
  "createdTo",
  "channel",
  "occasion",
  "sort",
  // The work strip's "Follow-ups overdue" / "Never contacted" links. Not a
  // control in the panel, so it was neither counted nor cleared: "Clear
  // filters" left it on, and the list stayed narrowed with nothing saying why.
  "due",
] as const;

const DUE_LABEL: Record<string, string> = {
  overdue: "Follow-up overdue",
  untouched: "Never contacted",
};

interface Props {
  /** Server-resolved: may this viewer switch to "All leads" / "Unassigned"? */
  canViewAll: boolean;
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
  /** Ownerless-lead count for the "Unassigned" inbox badge (managers only). */
  unassignedCount?: number;
  /**
   * Occasions actually on record, spellings merged, each with the number of
   * rows picking it will show under the current scope and filters.
   */
  occasions?: { value: string; label: string; count: number }[];
}

export function LeadsFilterBar({
  canViewAll,
  scope,
  viewerTeam = null,
  isVenueViewer = false,
  teamFilter = null,
  venues,
  unassignedCount = 0,
  occasions = [],
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();

  const status = sp.get("status") ?? ANY_STATUS;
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

  const push = useCallback(
    (next: Record<string, string | null>) => {
      const params = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === "") params.delete(k);
        else params.set(k, v);
      }
      startTransition(() =>
        router.push(`${pathname}?${params.toString()}`, { scroll: false })
      );
    },
    [sp, pathname, router]
  );

  const activeCount = FILTER_KEYS.filter((k) => !!sp.get(k)).length;
  const filtersActive = activeCount > 0;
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

  const clearFilters = () => {
    const cleared: Record<string, string | null> = {};
    for (const k of FILTER_KEYS) cleared[k] = null;
    push(cleared);
  };

  // Declared once, rendered into either the sheet (mobile) or the rail
  // (desktop) — only one of the two containers is ever visible.
  const controls = (
    <>
      {/* Status */}
      <Select
        value={status}
        onValueChange={(v) => push({ status: v === ANY_STATUS ? null : v })}
      >
        <SelectTrigger
          className="h-9 w-full"
          aria-label="Filter by status"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STATUS_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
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
    </>
  );

  // Ownership scope. Managers: My / (Team) / All / Unassigned, plus the team
  // switcher. A rep in a sales team: Team leads (their default) / My leads.
  // A rep in no team has nothing to switch, so no tabs. This is a view
  // switch, not a filter, so it stays OUT of the mobile sheet and one tap
  // away. The scope is always written explicitly because the default differs
  // by person ("team" for a rep in a team, "mine" otherwise).
  const teamTab = viewerTeam
    ? [{ value: "team" as const, label: `${salesTeamLabel(viewerTeam)} team`, icon: Users }]
    : [];
  const unassignedTab = {
    value: "unassigned" as const,
    label: unassignedCount > 0 ? `Unassigned (${unassignedCount})` : "Unassigned",
    icon: Inbox,
  };
  // A Customer Relationship Manager: their venues' leads (default) / My leads,
  // plus every lead in the company when they hold leads:assign.
  const scopeTabs = isVenueViewer || scope === "venue" ? (
    <ViewTabs
      value={scope}
      onValueChange={(v) => push({ scope: v })}
      options={[
        { value: "venue", label: "My venue leads", icon: Users },
        { value: "mine", label: "My leads", icon: User },
        ...(canViewAll ? [{ value: "all" as const, label: "All leads", icon: Users }, unassignedTab] : []),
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
        unassignedTab,
      ]}
    />
  ) : viewerTeam ? (
    <ViewTabs
      value={scope}
      onValueChange={(v) => push({ scope: v })}
      options={[...teamTab, { value: "mine", label: "My leads", icon: User }]}
    />
  ) : null;

  // Managers look at one team's CRM at a time (or all of them). Picking a
  // team from "My leads" widens to All, or the switch would show only the
  // manager's own leads of that team.
  const teamSwitcher = canViewAll ? (
    <TeamSwitcher
      value={teamFilter}
      alsoSet={scope === "mine" || scope === "team" || scope === "venue" ? { scope: "all" } : undefined}
    />
  ) : null;

  return (
    <div className="space-y-2 md:space-y-0">
      {/* Mobile: the three scope pills are ~300px wide, so they get their own
          snap-scrolling strip rather than pushing the page sideways. */}
      {scopeTabs && (
        <div className="-mx-1 overflow-x-auto px-1 pb-0.5 md:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {scopeTabs}
        </div>
      )}
      {teamSwitcher && (
        <div className="-mx-1 overflow-x-auto px-1 pb-0.5 md:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {teamSwitcher}
        </div>
      )}

      {/* Mobile: one "Filters" button + a bottom sheet holding the controls. */}
      <div className="flex items-center gap-2 md:hidden">
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" className="flex-1 justify-start">
              <SlidersHorizontal className="size-4" />
              Filters
              {filtersActive && (
                <span key={activeCount} className="numeric ml-auto animate-chip-in rounded-full bg-primary/12 px-2 py-0.5 text-meta font-semibold text-primary">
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
        {dueChip}
        {filtersActive && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Clear filters"
            className="shrink-0 animate-chip-in text-muted-foreground"
            onClick={clearFilters}
          >
            <X className="size-4" />
          </Button>
        )}
        {pending && (
          <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        )}
      </div>

      {/* Desktop: Apple-style editing — scope tabs stay one tap away, and the
          five filter controls collapse behind ONE "Filters" button with an
          active-count badge (the same pattern mobile already uses). The page
          opens with content, not a wall of dropdowns. The List/Board switch
          (LeadsViews) sits at the right end of this same row. */}
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        {scopeTabs}
        {teamSwitcher}

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-9">
              <SlidersHorizontal className="size-4" />
              Filters
              {filtersActive && (
                <span key={activeCount} className="numeric animate-chip-in rounded-full bg-primary/12 px-2 py-0.5 text-meta font-semibold text-primary">
                  {activeCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={8} className="w-80 space-y-4 p-4">
            {controls}
          </PopoverContent>
        </Popover>

        {dueChip}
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

        {pending && (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        )}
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
