"use client";

import * as React from "react";
import { areaLabel } from "@/lib/crm/areas";
import { hallSourceNote, shortHallName, type LeadHall } from "@/lib/crm/lead-hall";
import { useSearchParams } from "next/navigation";
import { type ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MoreHorizontalIcon,
  PencilIcon,
  TrashIcon,
  EyeIcon,
  DownloadIcon,
  SparklesIcon,
  MailIcon,
  PhoneIcon,
  CopyIcon,
  GitBranchPlusIcon,
} from "lucide-react";
import { toast } from "sonner";

import { DataTable, DataTableColumnHeader, getSelectionColumn } from "@/components/shared/data-table";
import { BulkAssignPopover } from "./bulk-assign-popover";
import { SavedViewSelector, type SavedViewState } from "@/components/shared/saved-view-selector";
import type { SavedViewData } from "@/actions/saved-view.actions";
import {
  BulkActionBar,
  TrashIcon as BulkTrashIcon,
  TagIcon as BulkTagIcon,
} from "@/components/shared/bulk-action-bar";
import { LeadStatusPill, LeadSourcePill } from "@/components/shared/status-pill";
import { FacetFilterRail, type FacetDef } from "@/components/shared/facet-filter-rail";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { TeamChip } from "@/components/crm/team-switcher";
import { AssignOwnerPopover } from "./assign-owner-popover";
import { useLeadPerms } from "@/hooks/use-lead-perms";
import { LeadsStatStrip } from "./leads-stat-strip";
import { leadDisplay } from "./lead-display-title";
import { CallerTypeMenu } from "./caller-type-menu";
import { callerUnknown } from "@/lib/crm/caller-type";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { deleteLead, convertLeadToDeal, updateLeadStatus } from "@/actions/lead.actions";
import { MarkWonDialog } from "@/components/crm/mark-won-dialog";
import { WON_BOOKING_GAP } from "@/lib/marketing/lead-status-rules";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { bulkDeleteLeads, bulkChangeLeadStatus } from "@/actions/bulk.actions";
import { aiScoreAllLeads } from "@/actions/ai.actions";
import { exportLeads } from "@/actions/export.actions";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";

// ============================================================
// Types
// ============================================================

export interface LeadWithContact {
  id: string;
  /** Server-computed to-do position + label (lib/crm/lead-worklist). */
  nextStep?: { bucket: string; rank: number; label: string; urgent: boolean; key: number };
  title: string;
  status: string;
  source: string;
  score: number;
  aiScore: number | null;
  estimatedValue: number | null;
  eventType: string | null;
  /** WEDDING | CORPORATE | SOCIAL; null = Unsorted. */
  salesTeam?: string | null;
  /** Where in Bengaluru (crm/areas key). */
  area?: string | null;
  /** Which hall the lead is about, and where that is recorded (crm/lead-hall). */
  hall?: LeadHall | null;
  eventDate: Date | string | null;
  guestCount: number | null;
  createdAt: Date | string;
  /** Engagement roll-up — see lib/crm/engagement.ts. */
  touchCount?: number;
  lastTouchedAt?: Date | string | null;
  lastTouchKind?: string | null;
  lastTouchedByName?: string | null;
  lastModifiedAt?: Date | string | null;
  lastModifiedByName?: string | null;
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  };
  assignedTo: {
    id: string;
    name: string | null;
    email: string;
  } | null;
  leadQuality?: string;
  /** "Who was this call?" answer (crm/caller-type); null = not asked yet. */
  callerType?: string | null;
  attribution?: {
    gadsCampaignId: string | null;
    utmCampaign: string | null;
    campaign: string | null;
    gclid: string | null;
    gbraid: string | null;
    wbraid: string | null;
    campaignRef: { name: string } | null;
  } | null;
}

// Campaign label + whether any Google click id was captured — used by the
// list's Campaign / Click-ID columns and their facets (Change 5).
function campaignLabel(l: LeadWithContact): string {
  const a = l.attribution;
  return (
    a?.campaignRef?.name ||
    (a?.gadsCampaignId ? `Campaign ${a.gadsCampaignId}` : "") ||
    a?.utmCampaign ||
    a?.campaign ||
    "—"
  );
}
function hasClickId(l: LeadWithContact): boolean {
  const a = l.attribution;
  return !!(a?.gclid || a?.gbraid || a?.wbraid);
}
const QUALITY_LABEL: Record<string, string> = {
  UNREVIEWED: "Unreviewed",
  QUALIFIED: "Qualified",
  JUNK_ACCIDENTAL: "Junk · mistake",
  JUNK_WRONG_SERVICE: "Junk · wrong service",
  JUNK_OUT_OF_AREA: "Junk · out of area",
  JUNK_PRICE_ONLY: "Junk · budget",
  JUNK_UNREACHABLE: "Junk · unreachable",
  DUPLICATE: "Duplicate",
};

// ============================================================
// Currency formatter — Indian lakh/crore
// ============================================================

function formatCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const v = Number(n);
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(1)} L`;
  if (v >= 1000) return `₹${(v / 1000).toFixed(0)} K`;
  return `₹${v.toLocaleString("en-IN")}`;
}

// ============================================================
// Identity cell — avatar + lead title + contact subtitle
// ============================================================

/**
 * Marks the Lead column's header and cell. The table wrapper pins whichever
 * <td>/<th> holds it (STICKY_LEAD_COLUMN), so the name stays in view while the
 * other 17 columns scroll sideways. Matched by attribute rather than by column
 * position, so hiding columns from the Columns menu can never pin the wrong one.
 */
const STICKY_LEAD_ATTR = { "data-sticky-lead": "" } as const;

function displayFor(lead: LeadWithContact) {
  const fullName = `${lead.contact.firstName} ${lead.contact.lastName}`.trim();
  return {
    fullName,
    display: leadDisplay({
      title: lead.title,
      contactName: fullName,
      eventType: lead.eventType,
      phone: lead.contact.phone,
      email: lead.contact.email,
    }),
  };
}

function IdentityCell({ lead }: { lead: LeadWithContact }) {
  // Auto titles ("google_ads Lead — Ashitha K") lead with the person; the
  // stored title is unchanged and stays available as the tooltip.
  const { fullName, display } = displayFor(lead);
  return (
    <div {...STICKY_LEAD_ATTR} className="flex min-w-0 items-center gap-2.5">
      <DotAvatar seed={lead.contact.id} name={fullName} size="md" />
      {/* Capped so a long title truncates instead of widening every row. */}
      <div className="min-w-0 max-w-60 leading-tight">
        <Link
          href={`/leads/${lead.id}`}
          data-morph={`lead-title-${lead.id}`}
          title={lead.title}
          className="block truncate text-body font-medium text-foreground hover:underline"
        >
          {display.primary}
        </Link>
        <Link
          href={`/contacts/${lead.contact.id}`}
          title={fullName || undefined}
          className="block truncate text-meta text-muted-foreground hover:text-foreground/80 hover:underline"
        >
          {display.secondaryName ?? (display.eventType ? null : "Contact")}
          {display.eventType ? (
            <span className={display.secondaryName ? "ml-1 text-muted-foreground/60" : undefined}>
              {display.secondaryName ? "· " : ""}
              {display.eventType}
            </span>
          ) : null}
        </Link>
      </div>
    </div>
  );
}

/**
 * Pins the Lead column (header + cells) to the left edge of the table's own
 * horizontal scroller. With every column on (18 of them) the table is wider
 * than a laptop, and without this the name scrolled away with everything else,
 * leaving rows of dates and numbers with no idea whose they were.
 *
 * Done from the outside with :has() on the marker attribute, so the shared
 * DataTable is untouched. The pinned cell is the table's own glass
 * (--glass-fill) plus a backdrop blur, so it matches the rows instead of
 * reading as a solid white stripe, and cells scrolling underneath show only
 * as frost. It mixes the same tints the row would have: header muted/30,
 * hover muted/40, selected primary/4. --glass-fill is deliberately the FIRST
 * colour in each color-mix(): Tailwind emits the first var() as the fallback
 * for browsers without color-mix, so there the cell degrades to plain glass,
 * never to a solid --muted or --primary block. Plain string, not cn(): nothing here
 * should be merged.
 */
const STICKY_LEAD_COLUMN = [
  "[&_td:has(>[data-sticky-lead])]:sticky",
  "[&_th:has(>[data-sticky-lead])]:sticky",
  "[&_td:has(>[data-sticky-lead])]:left-0",
  "[&_th:has(>[data-sticky-lead])]:left-0",
  "[&_td:has(>[data-sticky-lead])]:z-[1]",
  "[&_th:has(>[data-sticky-lead])]:z-[1]",
  "[&_td:has(>[data-sticky-lead])]:shadow-[1px_0_0_var(--border)]",
  "[&_th:has(>[data-sticky-lead])]:shadow-[1px_0_0_var(--border)]",
  // The same glass the table card is made of (frosted, not a solid stripe),
  // blurred so cells scrolling underneath read as frost, not overlapping text.
  "[&_td:has(>[data-sticky-lead])]:bg-[var(--glass-fill)]",
  "[&_th:has(>[data-sticky-lead])]:bg-[color-mix(in_oklab,var(--glass-fill),var(--muted)_30%)]",
  "[&_td:has(>[data-sticky-lead])]:backdrop-blur-md",
  "[&_th:has(>[data-sticky-lead])]:backdrop-blur-md",
  "[&_tr:hover>td:has(>[data-sticky-lead])]:bg-[color-mix(in_oklab,var(--glass-fill),var(--muted)_40%)]",
  "[&_tr[data-state=selected]>td:has(>[data-sticky-lead])]:bg-[color-mix(in_oklab,var(--glass-fill),var(--primary)_4%)]",
].join(" ");

/** A quiet placeholder for an empty cell — present, but not competing. */
function EmptyCell({ title }: { title?: string }) {
  return (
    <span className="text-detail text-muted-foreground/50" title={title}>
      —{title ? <span className="sr-only">{title}</span> : null}
    </span>
  );
}

/**
 * Lead score as a small tinted number chip. Same bands as ScoreBar (≥70 good,
 * ≥40 warm, below cold); a 0 — the default for an unscored lead — is muted
 * rather than alarm-red, so a column of new leads doesn't read as a wall of red.
 */
function scoreTone(score: number): string {
  if (score >= 70) return "bg-success/12 text-success";
  if (score >= 40) return "bg-warning/12 text-warning";
  if (score > 0) return "bg-destructive/10 text-destructive";
  return "bg-muted text-muted-foreground";
}
function scoreText(score: number): string {
  if (score >= 70) return "text-success";
  if (score >= 40) return "text-warning";
  if (score > 0) return "text-destructive";
  return "text-muted-foreground";
}

function ScoreChip({ score }: { score: number }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-7 items-center justify-center rounded-md px-1.5 text-meta font-semibold tabular-nums",
        scoreTone(score)
      )}
      title={`Lead score ${score} / 100`}
    >
      {score}
    </span>
  );
}

/** AI score: plum sparkle + the number, no chip — so it never reads as Score. */
function AiScore({ score }: { score: number }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" title={`AI score ${score} / 100`}>
      <SparklesIcon className="size-3 text-primary/80" strokeWidth={2.2} />
      <span className={cn("text-detail font-semibold tabular-nums", scoreText(score))}>{score}</span>
    </span>
  );
}

// ============================================================
// Quick actions — shown on row hover
// ============================================================

function QuickActions({ lead }: { lead: LeadWithContact }) {
  const perms = useLeadPerms();
  const router = useRouter();

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  };

  const handleDelete = async () => {
    const result = await deleteLead(lead.id);
    if (result.success) {
      toast.success("Lead deleted");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  const handleConvert = async () => {
    const result = await convertLeadToDeal(lead.id);
    if (result.success) {
      toast.success(
        result.data.alreadyExisted ? "Lead already has a deal" : "Converted to a deal",
        result.data.notQualifiedReason ? { description: result.data.notQualifiedReason } : undefined
      );
      router.push(`/pipeline?deal=${result.data.dealId}`);
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  return (
    <div className="flex items-center justify-end gap-0.5 opacity-100 [@media(hover:hover)]:opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 transition-opacity">
      {lead.contact.email && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-7 text-muted-foreground hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation();
                window.location.href = `mailto:${lead.contact.email}`;
              }}
            >
              <MailIcon className="size-3.5" />
              <span className="sr-only">Email</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" className="text-meta">
            Email {lead.contact.email}
          </TooltipContent>
        </Tooltip>
      )}
      {lead.contact.phone && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-7 text-muted-foreground hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation();
                window.location.href = `tel:${lead.contact.phone}`;
              }}
            >
              <PhoneIcon className="size-3.5" />
              <span className="sr-only">Call</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" className="text-meta">
            Call {lead.contact.phone}
          </TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-7 text-muted-foreground hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation();
              copy(`${window.location.origin}/leads/${lead.id}`, "Lead link");
            }}
          >
            <CopyIcon className="size-3.5" />
            <span className="sr-only">Copy link</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-meta">
          Copy link
        </TooltipContent>
      </Tooltip>

      <AlertDialog>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-7 text-muted-foreground hover:text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <MoreHorizontalIcon className="size-3.5" />
              <span className="sr-only">More</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem asChild>
              <Link href={`/leads/${lead.id}`}>
                <EyeIcon className="mr-2 size-3.5" />
                Open
              </Link>
            </DropdownMenuItem>
            {perms.canUpdate && (
              <DropdownMenuItem asChild>
                <Link href={`/leads/${lead.id}/edit`}>
                  <PencilIcon className="mr-2 size-3.5" />
                  Edit
                </Link>
              </DropdownMenuItem>
            )}
            {perms.canConvert && (
              <DropdownMenuItem
                onClick={(e) => {
                  e.preventDefault();
                  handleConvert();
                }}
              >
                <GitBranchPlusIcon className="mr-2 size-3.5" />
                Convert to Deal
              </DropdownMenuItem>
            )}
            {perms.canDelete && (
              <>
                <DropdownMenuSeparator />
                <AlertDialogTrigger asChild>
                  <DropdownMenuItem className="text-destructive focus:text-destructive">
                    <TrashIcon className="mr-2 size-3.5" />
                    Delete
                  </DropdownMenuItem>
                </AlertDialogTrigger>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete lead</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete{" "}
              <span className="font-medium">{lead.title}</span>? This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ============================================================
// Status segment tabs
// ============================================================

type StatusFilter = "ALL" | "NEW" | "NOT_CONNECTED" | "CONTACT_NOT_CONNECTED" | "CONTACTED" | "QUALIFIED" | "PROPOSAL_SENT" | "NEGOTIATION" | "WON" | "LOST";

const TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "NEW", label: "New" },
  { id: "NOT_CONNECTED", label: "Not Connected" },
  { id: "CONTACT_NOT_CONNECTED", label: "Contact not Connected" },
  { id: "CONTACTED", label: "Contacted" },
  { id: "QUALIFIED", label: "Qualified" },
  { id: "PROPOSAL_SENT", label: "Proposal" },
  { id: "NEGOTIATION", label: "Negotiation" },
  { id: "WON", label: "Won" },
  { id: "LOST", label: "Lost" },
];

function StatusTabs({
  data,
  active,
  onChange,
}: {
  data: LeadWithContact[];
  active: StatusFilter;
  onChange: (s: StatusFilter) => void;
}) {
  const counts = React.useMemo(() => {
    const c: Record<string, number> = { ALL: data.length };
    for (const l of data) {
      c[l.status] = (c[l.status] ?? 0) + 1;
    }
    return c;
  }, [data]);

  return (
    // 8 status chips wrap into a 4-row block on a 375px phone (taller still
    // once the coarse-pointer rule pushes each to 44px). Below `md` they stay
    // on one line inside their own snap-scrolling strip — the page itself never
    // scrolls sideways — and go back to wrapping from `md` up.
    <div
      className="flex snap-x snap-mandatory items-center gap-0.5 overflow-x-auto surface-glass rounded-xl p-0.5 [scrollbar-width:none] md:flex-wrap md:overflow-visible [&::-webkit-scrollbar]:hidden"
      role="tablist"
      aria-label="Lead status filter"
    >
      {TABS.map((tab) => {
        const isActive = tab.id === active;
        const n = counts[tab.id] ?? 0;
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={cn(
              "inline-flex shrink-0 snap-start items-center gap-1.5 rounded-lg px-2.5 py-1 text-detail font-medium transition-colors",
              isActive
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground/90"
            )}
          >
            {tab.label}
            <span
              className={cn(
                "numeric rounded px-1 text-meta font-medium",
                isActive
                  ? "bg-background text-foreground/70 ring-1 ring-border"
                  : "text-muted-foreground/70"
              )}
            >
              {n}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ============================================================
// Inline status cell — change a lead's status straight from the row (auto-save
// via updateLeadStatus). A trigger styled to look like the status pill; the full
// server-side guards (e.g. Won-needs-owner) still apply and surface as a toast.
// ============================================================

const ROW_STATUSES: Array<{ value: string; label: string }> = [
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

function InlineStatusCell({ lead }: { lead: LeadWithContact }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [wonOpen, setWonOpen] = React.useState(false);
  const { canUpdate } = useLeadPerms();

  async function onChange(next: string) {
    if (next === lead.status) return;
    // Won needs the booking value — ask for it rather than send a change the
    // server refuses.
    if (next === "WON") {
      setWonOpen(true);
      return;
    }
    setPending(true);
    try {
      const result = await updateLeadStatus(
        lead.id,
        next as "NEW" | "NOT_CONNECTED" | "CONTACT_NOT_CONNECTED" | "CONTACTED" | "QUALIFIED" | "PROPOSAL_SENT" | "NEGOTIATION" | "WON" | "LOST"
      );
      if (result.success) {
        toast.success(`Status updated to ${next.replace(/_/g, " ").toLowerCase()}`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update status");
    } finally {
      setPending(false);
    }
  }

  // Read-only viewers see the status, not a control that would fail.
  if (!canUpdate) return <LeadStatusPill status={lead.status} size="xs" />;

  return (
    <>
    <Select value={lead.status} onValueChange={onChange} disabled={pending}>
      <SelectTrigger
        aria-label="Change status"
        className="h-auto border-0 bg-transparent dark:bg-transparent dark:hover:bg-transparent p-0 shadow-none focus:ring-0 [&>svg]:opacity-40"
        onClick={(e) => e.stopPropagation()}
      >
        <LeadStatusPill status={lead.status} size="xs" />
      </SelectTrigger>
      <SelectContent onClick={(e) => e.stopPropagation()}>
        {ROW_STATUSES.map((s) => (
          <SelectItem key={s.value} value={s.value}>
            {s.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    <MarkWonDialog
      leadId={lead.id}
      open={wonOpen}
      onOpenChange={setWonOpen}
      onWon={() => router.refresh()}
    />
    </>
  );
}

// ============================================================
// Columns
// ============================================================

/**
 * "When, and by whom" — used for both Last contacted and Last modified.
 *
 * The two answer different questions (who reached the CUSTOMER vs who edited
 * the RECORD) but read the same way, so they share a cell rather than drifting
 * into two near-identical renderings.
 *
 * A date with no name is shown rather than suppressed: "we know it happened,
 * we don't know who" is honest, and hiding the row would lose the timestamp too.
 */
function ActorCell({
  at,
  who,
  emptyTitle,
}: {
  at?: Date | string | null;
  who?: string | null;
  /** Said by the tooltip (and to screen readers) when there is no date. */
  emptyTitle?: string;
}) {
  if (!at) {
    return <EmptyCell title={emptyTitle} />;
  }
  const d = new Date(at);
  return (
    <div className="min-w-0 leading-tight">
      <div className="whitespace-nowrap text-detail text-foreground">
        {d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
      </div>
      <div className="truncate text-meta text-muted-foreground" title={who ?? undefined}>
        {who ?? "Unknown"}
      </div>
    </div>
  );
}

/** The channel, plus "Who was this?" on a call nobody has identified yet. */
function SourceCell({ lead }: { lead: LeadWithContact }) {
  const { canUpdate } = useLeadPerms();
  return (
    <div className="flex flex-col items-start">
      <LeadSourcePill source={lead.source} size="xs" />
      {canUpdate && callerUnknown(lead) && (
        <CallerTypeMenu leadId={lead.id} who={displayFor(lead).display.primary} />
      )}
    </div>
  );
}

const NOT_LOGGED = "Not logged: no call, note or message has been logged against this lead yet";

const columns: ColumnDef<LeadWithContact>[] = [
  getSelectionColumn<LeadWithContact>(),
  {
    id: "identity",
    // Sort on the name the row SHOWS, so A→Z reads A→Z (sorting on the stored
    // "google_ads Lead — …" title grouped rows by channel). Search is separate
    // (DataTable searchFields) and still matches the stored title.
    accessorFn: (lead) => displayFor(lead).display.primary.toLowerCase(),
    header: ({ column }) => (
      <div {...STICKY_LEAD_ATTR}>
        <DataTableColumnHeader column={column} title="Lead" />
      </div>
    ),
    cell: ({ row }) => <IdentityCell lead={row.original} />,
    minSize: 280,
  },
  // Status sits right beside the name (it used to be the 13th column, past
  // the right edge of a laptop screen), so every row shows its stage at a
  // glance. Same pill colours as the status tabs and the board.
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => <InlineStatusCell lead={row.original} />,
  },
  {
    // Why this lead sits where it does in the list (the to-do order).
    id: "nextStep",
    accessorFn: (row) => (row.nextStep ? row.nextStep.rank * 1e14 + row.nextStep.key : 9e14),
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next step" />,
    cell: ({ row }) => {
      const n = row.original.nextStep;
      if (!n?.label) return <EmptyCell />;
      return (
        <span
          className={cn(
            "inline-flex max-w-44 items-center rounded-md px-1.5 py-0.5 text-detail font-medium",
            n.urgent
              ? "bg-destructive/10 text-destructive"
              : n.bucket === "OVERDUE"
                ? "bg-warning/10 text-warning"
                : "text-muted-foreground"
          )}
          title={n.label}
        >
          <span className="truncate">{n.label}</span>
        </span>
      );
    },
  },
  {
    accessorKey: "source",
    header: "Source",
    cell: ({ row }) => <SourceCell lead={row.original} />,
  },
  {
    // Where in Bengaluru (crm/areas). Blank until the form, venue or a rep says.
    id: "area",
    accessorFn: (row) => areaLabel(row.area) ?? "",
    header: "Area",
    cell: ({ row }) => {
      const label = areaLabel(row.original.area);
      return label ? <span className="whitespace-nowrap text-meta">{label}</span> : <EmptyCell />;
    },
  },
  {
    // Which hall the lead is about: the lead's own "preferred venue", else the
    // hall on its quotation or site visit (then it says so). Blank = not
    // recorded anywhere yet.
    id: "hall",
    accessorFn: (row) => (row.hall ? shortHallName(row.hall.name) : ""),
    header: "Hall",
    cell: ({ row }) => {
      const hall = row.original.hall;
      if (!hall) return <EmptyCell />;
      const note = hallSourceNote(hall.source);
      return (
        <span className="block max-w-44 text-meta" title={note ? `${hall.name} (${note})` : hall.name}>
          <span className="block truncate">{shortHallName(hall.name)}</span>
          {note && <span className="block text-muted-foreground">{note}</span>}
        </span>
      );
    },
  },
  {
    accessorKey: "eventDate",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Event" />
    ),
    cell: ({ row }) => {
      const date = row.getValue("eventDate");
      if (!date) return <EmptyCell />;
      return (
        <span className="numeric whitespace-nowrap text-detail text-foreground/85">
          {format(new Date(date as string), "MMM d, yyyy")}
        </span>
      );
    },
  },
  {
    accessorKey: "estimatedValue",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Value" />
    ),
    cell: ({ row }) => {
      const v = row.original.estimatedValue;
      if (!v) return <EmptyCell />;
      return (
        <span className="numeric whitespace-nowrap text-detail font-semibold text-foreground/90">
          {formatCurrency(Number(v))}
        </span>
      );
    },
  },
  {
    accessorKey: "score",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Score" />
    ),
    cell: ({ row }) => <ScoreChip score={row.original.score} />,
  },
  {
    accessorKey: "aiScore",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="AI" />
    ),
    cell: ({ row }) => {
      const v = row.original.aiScore;
      if (v === null || v === undefined) return <EmptyCell title="Not AI-scored yet" />;
      return <AiScore score={v} />;
    },
  },
  {
    accessorKey: "touchCount",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Touches" />
    ),
    cell: ({ row }) => {
      const n = row.original.touchCount ?? 0;
      const last = row.original.lastTouchedAt
        ? new Date(row.original.lastTouchedAt)
        : null;

      // Never touched is NOT "0 days ago". It is the strongest signal on this
      // screen — a lead that arrived and was never worked — so it gets its own
      // treatment rather than being rendered as a zero among numbers.
      if (!last) {
        // NOT "Never contacted".
        //
        // This column knows what was LOGGED, which is not the same as what
        // happened. A rep who phoned a lead and moved it to Contacted without
        // writing a note leaves no touch record — and the old label called that
        // person negligent, in red, next to a status saying they had done the
        // job. The screen contradicted itself and blamed the user for it.
        //
        // "Not logged" is the true statement, and it points at the real gap:
        // the work is happening off the record. It is said by the tooltip and
        // to screen readers; on screen it is a quiet dash, because a grey
        // "Not logged" pill on most rows (twice per row, with Last contacted)
        // was the loudest thing in the table while meaning the least.
        return <EmptyCell title={NOT_LOGGED} />;
      }

      const days = Math.floor((Date.now() - last.getTime()) / 86_400_000);
      // Escalating, not alarming: most leads are fine, and colouring all of them
      // would make the column noise. Only silence earns colour.
      const tone =
        days >= 14
          ? "text-destructive"
          : days >= 7
            ? "text-warning"
            : "text-muted-foreground";
      return (
        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="numeric font-semibold text-foreground">{n}</span>
          <span className={cn("text-detail", tone)}>
            {days === 0 ? "today" : days === 1 ? "1d ago" : `${days}d ago`}
          </span>
        </div>
      );
    },
  },
  {
    accessorKey: "lastTouchedByName",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Last contacted" />
    ),
    cell: ({ row }) => <ActorCell
      at={row.original.lastTouchedAt}
      who={row.original.lastTouchedByName}
      emptyTitle={NOT_LOGGED}
    />,
  },
  {
    accessorKey: "lastModifiedByName",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Last modified" />
    ),
    cell: ({ row }) => <ActorCell
      at={row.original.lastModifiedAt}
      who={row.original.lastModifiedByName}
    />,
  },
  {
    id: "leadQuality",
    // "Ad quality", not "Quality": this is the Google Ads review, a different
    // field from Status (whose "Qualified" is the sales stage).
    header: "Ad quality",
    accessorFn: (row) => QUALITY_LABEL[row.leadQuality ?? "UNREVIEWED"] ?? "Unreviewed",
    cell: ({ row }) => {
      const q = row.original.leadQuality ?? "UNREVIEWED";
      const label = QUALITY_LABEL[q] ?? q;
      const tone =
        q === "QUALIFIED"
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400"
          : q === "UNREVIEWED"
            ? "bg-muted text-muted-foreground"
            : "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400";
      return (
        <span className={cn("inline-block rounded px-1.5 py-0.5 text-detail font-medium", tone)}>
          {label}
        </span>
      );
    },
  },
  {
    id: "campaign",
    header: "Campaign",
    accessorFn: (row) => campaignLabel(row),
    cell: ({ row }) => (
      <span className="block max-w-36 truncate text-detail text-foreground/85" title={campaignLabel(row.original)}>
        {campaignLabel(row.original)}
      </span>
    ),
  },
  {
    id: "clickId",
    header: "Click ID",
    accessorFn: (row) => (hasClickId(row) ? "Yes" : "No"),
    cell: ({ row }) =>
      hasClickId(row.original) ? (
        <span className="inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-detail font-medium text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
          Yes
        </span>
      ) : (
        <span className="text-detail text-muted-foreground/60">No</span>
      ),
  },
  {
    // Which sales team's CRM the lead sits in (Unsorted until it has an event type).
    id: "salesTeam",
    accessorFn: (row) => row.salesTeam ?? "",
    header: "Team",
    cell: ({ row }) => <TeamChip team={row.original.salesTeam} />,
  },
  {
    id: "assignedTo",
    accessorFn: (row) => row.assignedTo?.name ?? "",
    header: "Owner",
    cell: ({ row }) => {
      const a = row.original.assignedTo;
      if (!a) {
        // Assign right here — routing the Unassigned inbox must not require
        // opening every lead.
        return <AssignOwnerPopover leadId={row.original.id} />;
      }
      return (
        <div className="inline-flex items-center gap-1.5">
          <DotAvatar seed={a.id} name={a.name} size="xs" />
          <span className="text-detail text-foreground/85 truncate max-w-[110px]">
            {a.name?.split(" ")[0]}
          </span>
        </div>
      );
    },
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => <QuickActions lead={row.original} />,
    size: 140,
  },
];

// ============================================================
// Faceted filter rail — derived from existing fields only
// ============================================================

function titleCase(raw: string): string {
  return raw
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

const leadFacets: FacetDef<LeadWithContact>[] = [
  {
    key: "status",
    label: "Status",
    get: (l) => l.status,
    format: titleCase,
    max: 8,
  },
  {
    key: "source",
    label: "Source",
    get: (l) => l.source,
    format: titleCase,
  },
  {
    key: "owner",
    label: "Owner",
    get: (l) => l.assignedTo?.name ?? "Unassigned",
  },
  {
    key: "quality",
    label: "Ad quality",
    get: (l) => QUALITY_LABEL[l.leadQuality ?? "UNREVIEWED"] ?? "Unreviewed",
    max: 8,
  },
  {
    key: "campaign",
    label: "Campaign",
    get: (l) => campaignLabel(l),
    max: 12,
  },
  {
    key: "clickId",
    label: "Click ID",
    get: (l) => (hasClickId(l) ? "Captured" : "None"),
  },
];

// ============================================================
// Toolbar buttons
// ============================================================

function AIScoreAllButton() {
  const [loading, setLoading] = React.useState(false);
  const router = useRouter();

  async function handleScoreAll() {
    setLoading(true);
    try {
      const result = await aiScoreAllLeads();
      if (result.success) {
        toast.success(`AI scored ${result.data.updatedCount} leads`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to run AI scoring");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={handleScoreAll} disabled={loading}>
      <SparklesIcon className="size-3.5" />
      {loading ? "Scoring…" : "AI score all"}
    </Button>
  );
}

function ExportButton({ ids }: { ids?: string[] }) {
  const [loading, setLoading] = React.useState(false);
  const searchParams = useSearchParams();

  async function handleExport() {
    setLoading(true);
    try {
      // Send the SAME filters the URL is showing. Previously this called
      // exportLeads() with nothing, so the file ignored every filter on screen
      // and quietly contained the whole book.
      //
      // Read straight from the URL rather than from component state because the
      // URL is what the server page itself filtered on — anything else would be
      // a second opinion about what the user is looking at.
      // Every filter the page reads (leads/page.tsx). Occasion and team were
      // missing, so a Wedding-team or Birthday export held every lead; and a
      // missing scope was forced to "mine", which for a rep in a team is not
      // what the page shows (the server's default is their team).
      const scope = searchParams.get("scope");
      const result = await exportLeads({
        scope: scope === "mine" || scope === "team" || scope === "all" || scope === "unassigned" ? scope : undefined,
        team: searchParams.get("team") ?? undefined,
        status: searchParams.get("status") ?? undefined,
        venueId: searchParams.get("venue") ?? undefined,
        area: searchParams.get("area") ?? undefined,
        quality: searchParams.get("quality") ?? undefined,
        eventFrom: searchParams.get("eventFrom") ?? undefined,
        eventTo: searchParams.get("eventTo") ?? undefined,
        createdFrom: searchParams.get("createdFrom") ?? undefined,
        createdTo: searchParams.get("createdTo") ?? undefined,
        enquirySource: searchParams.get("channel") ?? undefined,
        occasion: searchParams.get("occasion") ?? undefined,
        due: searchParams.get("due") ?? undefined,
        ids,
      });
      if (result.success) {
        const csv = toCSV(result.data.headers, result.data.rows);
        downloadCSV(`leads-${new Date().toISOString().split("T")[0]}.csv`, csv);
        toast.success("Leads exported");
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Export failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={handleExport} disabled={loading}>
      <DownloadIcon className="size-3.5" />
      {loading ? "Exporting…" : "Export"}
    </Button>
  );
}

// ============================================================
// Main table component
// ============================================================

interface LeadsTableProps {
  data: LeadWithContact[];
  /**
   * True when the server-side filter bar already narrowed the list to one
   * status. The client status tabs are then hidden: their per-tab counts would
   * all read 0 except the active one, and clicking any other tab would dead-end
   * on an empty table.
   */
  statusFiltered?: boolean;
}

export function LeadsTable({ data, statusFiltered = false }: LeadsTableProps) {
  const router = useRouter();
  const perms = useLeadPerms();
  const [statusFilter, setStatusFilter] = useRememberedState<StatusFilter>("leads-table:status", "ALL", {
    accept: (v) => TABS.some((t) => t.id === v),
  });
  const [selectedRows, setSelectedRows] = React.useState<LeadWithContact[]>([]);

  // Order: server rows → "Filter by" facets → status tab → search box.
  // The tabs count the facet-filtered rows, and the KPI tiles and Export use
  // the rows the table finally shows — before, both read the unfiltered list,
  // so ticking "Facebook Ads" left "Total leads 2,396" and every tab count
  // unchanged, and Export ignored the selection. When the server already
  // filtered by status the tabs are hidden, so leftover tab state must NOT
  // keep narrowing rows invisibly.
  const [facetFiltered, setFacetFiltered] = React.useState<LeadWithContact[]>(data);
  const filtered = React.useMemo(() => {
    if (statusFiltered || statusFilter === "ALL") return facetFiltered;
    return facetFiltered.filter((l) => l.status === statusFilter);
  }, [facetFiltered, statusFilter, statusFiltered]);
  const [visibleRows, setVisibleRows] = React.useState<LeadWithContact[]>(data);
  // Only send ids to Export when the browser narrowed the server's list.
  const exportIds = visibleRows.length === data.length ? undefined : visibleRows.map((l) => l.id);

  const selectedIds = React.useMemo(
    () => selectedRows.map((r) => r.id),
    [selectedRows]
  );
  // Bulk "Mark won" on a single lead opens the booking dialog for it.
  const [bulkWonLeadId, setBulkWonLeadId] = React.useState<string | null>(null);

  // Bulk status changes can now partly succeed: Qualified and Won need evidence
  // on each lead, and the ones without it are left alone. Reporting only the
  // successes would leave someone staring at "Updated 12 leads" after selecting
  // forty, with nothing saying why.
  const reportBulkStatus = React.useCallback(
    (
      result:
        | { success: true; data: { count: number; skipped: number; skippedReason?: string } }
        | { success: false; error: string },
      verb: string
    ) => {
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      const { count, skipped, skippedReason } = result.data;
      if (skipped > 0) {
        toast.warning(`${verb} ${count} lead${count === 1 ? "" : "s"}. ${skipped} skipped.`, {
          description: skippedReason,
          duration: 8000,
        });
      } else {
        toast.success(`${verb} ${count} lead${count === 1 ? "" : "s"}`);
      }
      router.refresh();
    },
    [router]
  );

  const bulkActions = React.useMemo(
    () => [
      {
        id: "mark-contacted",
        label: "Mark contacted",
        icon: BulkTagIcon,
        onClick: async (ids: string[]) => {
          const result = await bulkChangeLeadStatus({ ids, status: "CONTACTED" });
          reportBulkStatus(result, "Updated");
        },
      },
      {
        id: "mark-qualified",
        label: "Mark qualified",
        icon: BulkTagIcon,
        onClick: async (ids: string[]) => {
          const result = await bulkChangeLeadStatus({ ids, status: "QUALIFIED" });
          reportBulkStatus(result, "Qualified");
        },
      },
      {
        id: "mark-won",
        label: "Mark won",
        icon: BulkTagIcon,
        onClick: async (ids: string[]) => {
          // Won needs each lead's own booking value. One lead: ask for it.
          if (ids.length === 1) {
            setBulkWonLeadId(ids[0]);
            return;
          }
          const result = await bulkChangeLeadStatus({ ids, status: "WON" });
          const needsValue = (reason?: string) => !!reason && reason.includes(WON_BOOKING_GAP);
          const perLead =
            "Won needs each lead's booking value — mark those leads Won one at a time from the Status column.";
          if (!result.success && needsValue(result.error)) {
            toast.error("None of the selected leads has a booking value yet.", {
              description: perLead,
              duration: 8000,
            });
            return;
          }
          if (result.success && needsValue(result.data.skippedReason)) {
            reportBulkStatus({ ...result, data: { ...result.data, skippedReason: perLead } }, "Won");
            return;
          }
          reportBulkStatus(result, "Won");
        },
      },
      {
        id: "mark-lost",
        label: "Mark lost",
        icon: BulkTagIcon,
        onClick: async (ids: string[]) => {
          const result = await bulkChangeLeadStatus({ ids, status: "LOST" });
          reportBulkStatus(result, "Lost");
        },
      },
      {
        id: "delete",
        label: "Delete",
        icon: BulkTrashIcon,
        variant: "destructive" as const,
        requireConfirm: true,
        confirmTitle: "Delete leads",
        confirmDescription: `Delete ${selectedRows.length} lead(s)? This cannot be undone.`,
        onClick: async (ids: string[]) => {
          const result = await bulkDeleteLeads({ ids });
          if (result.success) {
            toast.success(`Deleted ${result.data.count} leads`);
            router.refresh();
          } else toast.error(result.error);
        },
      },
    ],
    [router, selectedRows.length, reportBulkStatus]
  );

  // Saved-view integration: expose the current filter to the selector
  // and apply incoming view filters back to local state.
  const getCurrentState = React.useCallback<() => SavedViewState>(() => {
    return {
      filters:
        statusFilter === "ALL"
          ? []
          : [{ field: "status", operator: "equals", value: statusFilter }],
    };
  }, [statusFilter]);

  const handleViewSelect = React.useCallback((view: SavedViewData | null) => {
    if (!view) {
      setStatusFilter("ALL");
      return;
    }
    const statusFilterEntry = (view.filters as Array<{ field: string; value: unknown }>)?.find(
      (f) => f.field === "status"
    );
    if (statusFilterEntry && typeof statusFilterEntry.value === "string") {
      setStatusFilter(statusFilterEntry.value as StatusFilter);
    } else {
      setStatusFilter("ALL");
    }
  }, [setStatusFilter]);

  return (
    <div className="space-y-3">
      <LeadsStatStrip data={visibleRows} />
      {!statusFiltered && (
        <StatusTabs
          data={facetFiltered}
          active={statusFilter}
          onChange={setStatusFilter}
        />
      )}
      <div className="flex flex-col gap-4">
        <div className={`min-w-0 flex-1 ${STICKY_LEAD_COLUMN}`}>
          <DataTable
            columns={columns}
            data={filtered}
            onFilteredRowsChange={setVisibleRows}
            searchKey="identity"
            // Name, email AND phone. The box used to filter the identity column
            // alone, so searching a phone number or an email returned nothing —
            // and neither is a column here, so no column filter could have
            // reached them.
            searchFields={(l) => [
              l.title,
              `${l.contact.firstName} ${l.contact.lastName}`,
              l.contact.email,
              l.contact.phone,
            ]}
            searchPlaceholder="Search name, email or phone…"
            enableRowSelection
            onSelectionChange={setSelectedRows}
            getRowId={(row) => row.id}
            toolbarExtra={
              // `contents`: these controls join DataTable's own wrapping row
              // (beside Columns) instead of forming a block of their own, so a
              // phone packs them two to a row rather than one row each.
              <div className="contents">
                {/* "Filter by" lives in the search row now, not on a line of
                    its own. Full-width (thumb-sized) below `sm`. Still mounted
                    once, at the same spot, so its selections survive. */}
                <div className="w-full sm:w-auto">
                  <FacetFilterRail
                    items={data}
                    facets={leadFacets}
                    onChange={setFacetFiltered}
                  />
                </div>
                <SavedViewSelector
                  entityType="LEAD"
                  getCurrentState={getCurrentState}
                  onViewSelect={handleViewSelect}
                />
                <AIScoreAllButton />
                <ExportButton ids={exportIds} />
              </div>
            }
          />
        </div>
      </div>
      <BulkActionBar
        selectedCount={selectedRows.length}
        selectedIds={selectedIds}
        actions={bulkActions.filter((a) =>
          a.id === "delete" ? perms.canDelete : a.id.startsWith("mark-") ? perms.canUpdate : true
        )}
        onClearSelection={() => setSelectedRows([])}
        extra={
          perms.canAssign ? (
            <BulkAssignPopover
              selectedIds={selectedIds}
              onDone={() => setSelectedRows([])}
            />
          ) : undefined
        }
      />
      <MarkWonDialog
        leadId={bulkWonLeadId ?? ""}
        open={bulkWonLeadId !== null}
        onOpenChange={(o) => !o && setBulkWonLeadId(null)}
        onWon={() => {
          setSelectedRows([]);
          router.refresh();
        }}
      />
    </div>
  );
}
