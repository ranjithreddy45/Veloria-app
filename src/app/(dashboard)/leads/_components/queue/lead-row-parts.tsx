"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlarmClock,
  BadgeCheck,
  CalendarClock,
  CircleDashed,
  Copy,
  Eye,
  GitBranchPlus,
  Hourglass,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Phone,
  PhoneCall,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { convertLeadToDeal, deleteLead } from "@/actions/lead.actions";
import { useLeadStatusChange } from "@/components/crm/use-lead-status-change";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { LeadSourcePill, LeadStatusPill } from "@/components/shared/status-pill";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useLeadPerms } from "@/hooks/use-lead-perms";
import { areaLabel } from "@/lib/crm/areas";
import { whatsAppLink } from "@/lib/crm/after-call";
import { callerUnknown } from "@/lib/crm/caller-type";
import { formatIstDate } from "@/lib/crm/follow-up-time";
import { hallSourceNote, shortHallName } from "@/lib/crm/lead-hall";
import { responseClock, shortSpan } from "@/lib/crm/lead-queue";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { AssignOwnerPopover } from "../assign-owner-popover";
import { CallerTypeMenu } from "../caller-type-menu";
import { leadDisplay } from "../lead-display-title";
import { useAfterCall } from "./after-call";
import { useNow } from "./now-context";

// ============================================================
// The pieces of one lead that the phone card and the laptop table share, so
// the two can never say different things about the same lead.
// ============================================================

export function displayFor(lead: LeadQueueRow) {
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

export function formatMoney(n: number | null | undefined): string | null {
  if (n === null || n === undefined || Number(n) === 0) return null;
  const v = Number(n);
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(1)} L`;
  if (v >= 1e3) return `₹${(v / 1e3).toFixed(0)} K`;
  return `₹${v.toLocaleString("en-IN")}`;
}

/** A quiet placeholder: present, but not competing. */
export function Blank({ title }: { title?: string }) {
  return (
    <span className="text-detail text-muted-foreground/60" title={title}>
      <span aria-hidden>–</span>
      <span className="sr-only">{title ?? "Not recorded"}</span>
    </span>
  );
}

/** Event dates are India calendar days, whatever the viewer's clock says. */
export function eventDay(lead: LeadQueueRow): string | null {
  return lead.eventDate ? formatIstDate(new Date(lead.eventDate)) : null;
}

export function guestText(lead: LeadQueueRow): string | null {
  // The band is what the customer picked; the count beside it is only its lower end.
  if (lead.guestBand) return `${lead.guestBand} guests`;
  return lead.guestCount ? `${lead.guestCount.toLocaleString("en-IN")} guests` : null;
}

export function budgetText(lead: LeadQueueRow): { main: string | null; note: string | null } {
  const total = formatMoney(lead.estimatedValue);
  const plate = lead.perPlateBudget ? `₹${Number(lead.perPlateBudget).toLocaleString("en-IN")} a plate` : null;
  return total ? { main: total, note: plate } : { main: plate, note: null };
}

/** "Hosa Road · Grand Hall", else the area, else nothing recorded. */
export function propertyText(lead: LeadQueueRow): { main: string | null; note: string | null; full?: string } {
  const area = areaLabel(lead.area);
  if (lead.hall) {
    return {
      main: shortHallName(lead.hall.name),
      note: hallSourceNote(lead.hall.source) ?? area,
      full: lead.hall.name,
    };
  }
  return { main: area, note: area ? "area only" : null };
}

const TONE = {
  late: "bg-destructive/10 text-destructive",
  now: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  calm: "bg-muted text-muted-foreground",
} as const;

/** The one thing to do next. Words and an icon carry it; the colour only helps. */
export function NextAction({ lead, className }: { lead: LeadQueueRow; className?: string }) {
  const now = useNow();
  const a = lead.action;
  if (!a) return <span className="text-detail text-muted-foreground">{lead.status === "WON" ? "Booked" : "Closed"}</span>;

  const clock = lead.group === "NEW" && a.dueAt ? responseClock(new Date(lead.createdAt), new Date(a.dueAt), now) : null;
  const tone = clock ? (clock.late ? "late" : "now") : a.tone;
  const Icon = lead.group === "NEW" ? PhoneCall : lead.group === "NO_STEP" ? CircleDashed : tone === "late" ? AlarmClock : CalendarClock;
  return (
    <span className={cn("inline-flex max-w-full items-start gap-1.5 rounded-md px-2 py-1 text-detail leading-snug", TONE[tone], className)}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="font-semibold">{a.verb}</span> <span>{clock ? clock.text : a.when}</span>
      </span>
    </span>
  );
}

const TOUCH_WORD: Record<string, string> = {
  NOTE: "Note",
  CALL: "Call",
  EMAIL: "Email",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
  MEETING: "Meeting",
};

/** What was last done, when and by whom. Null when nothing has been logged. */
export function useLastActivity(lead: LeadQueueRow): { what: string; who: string } | null {
  const now = useNow();
  if (!lead.lastTouchedAt) return null;
  const span = shortSpan(now.getTime() - new Date(lead.lastTouchedAt).getTime());
  return {
    what: `${TOUCH_WORD[lead.lastTouchKind ?? ""] ?? "Contact"}, ${span === "just now" ? span : `${span} ago`}`,
    who: lead.lastTouchedByName ?? "person not recorded",
  };
}

export function useLeadAge(lead: LeadQueueRow): string {
  const span = shortSpan(useNow().getTime() - new Date(lead.createdAt).getTime());
  return span === "just now" ? span : `${span} ago`;
}

/** Nobody has called, noted or messaged for longer than the rule allows. */
export function StaleFlag({ lead }: { lead: LeadQueueRow }) {
  const now = useNow();
  if (!lead.staleSince) return null;
  const span = shortSpan(now.getTime() - new Date(lead.staleSince).getTime());
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-amber-500/15 px-1.5 py-0.5 text-meta font-medium text-amber-800 dark:text-amber-300"
      title={`Nothing has happened on this lead for ${span}`}
    >
      <Hourglass className="size-3" aria-hidden />
      Stale {span}
    </span>
  );
}

/** A real event date and enough guests for the property. */
export function GoodFitFlag({ lead }: { lead: LeadQueueRow }) {
  if (!lead.goodFit) return null;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-success/12 px-1.5 py-0.5 text-meta font-medium text-success"
      title="A real event date, and enough guests for the property"
    >
      <BadgeCheck className="size-3" aria-hidden />
      Good fit
    </span>
  );
}

export const NOT_LOGGED = "No call, note or message has been logged on this lead yet";

/** What this person may do to THIS lead: everyone sees every lead, but changes only their own. */
function useRowPerms(lead: LeadQueueRow) {
  const { canUpdate, canConvert, canDelete } = useLeadPerms();
  const mine = lead.canChange;
  return { canUpdate: mine && canUpdate, canConvert: mine && canConvert, canDelete: mine && canDelete };
}

export function SourceWithCaller({ lead }: { lead: LeadQueueRow }) {
  const { canUpdate } = useRowPerms(lead);
  return (
    <>
      <LeadSourcePill source={lead.source} size="xs" />
      {canUpdate && callerUnknown(lead) && <CallerTypeMenu leadId={lead.id} who={displayFor(lead).display.primary} />}
    </>
  );
}

export function Owner({ lead }: { lead: LeadQueueRow }) {
  const o = lead.assignedTo;
  if (!o) return lead.canChange ? <AssignOwnerPopover leadId={lead.id} /> : <span className="text-detail text-muted-foreground">Unassigned</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={o.name ?? undefined}>
      <DotAvatar seed={o.id} name={o.name} size="xs" />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="max-w-13 truncate text-detail text-foreground/85 @[1280px]:max-w-20">{o.name?.split(" ")[0] ?? "Unnamed"}</span>
        {!o.isActive && <span className="text-meta text-destructive">(left)</span>}
      </span>
    </span>
  );
}

const STATUSES = [
  ["NEW", "New"],
  ["NOT_CONNECTED", "Not Connected"],
  ["CONTACT_NOT_CONNECTED", "Contact not Connected"],
  ["CONTACTED", "Contacted"],
  ["QUALIFIED", "Qualified"],
  ["PROPOSAL_SENT", "Proposal Sent"],
  ["NEGOTIATION", "Negotiation"],
  ["WON", "Won"],
  ["LOST", "Lost"],
] as const;

/** Change the status from the row. The server's own checks still decide. */
export function StatusPicker({ lead }: { lead: LeadQueueRow }) {
  const router = useRouter();
  const { canUpdate } = useRowPerms(lead);
  const { shown, saving, change, dialogs } = useLeadStatusChange({
    leadId: lead.id,
    status: lead.status,
    followUpDate: lead.followUpDate,
    who: displayFor(lead).display.primary,
    labelOf: (v) => STATUSES.find(([value]) => value === v)?.[1] ?? v,
    onSaved: () => router.refresh(),
  });

  if (!canUpdate) return <LeadStatusPill status={lead.status} size="xs" />;
  return (
    <>
      <Select value={shown} onValueChange={change} disabled={saving}>
        <SelectTrigger
          aria-label={`Change status of ${displayFor(lead).display.primary}`}
          className="h-auto border-0 bg-transparent p-0 shadow-none focus:ring-0 dark:bg-transparent dark:hover:bg-transparent [&>svg]:opacity-40"
        >
          <LeadStatusPill status={shown} size="xs" />
        </SelectTrigger>
        {/* Anchored to the button: the default placement needs a <SelectValue>, and
            without one it opens off the bottom of the page. */}
        <SelectContent position="popper" align="start">
          {STATUSES.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {dialogs}
    </>
  );
}

export function CallLink({ lead, children, className }: { lead: LeadQueueRow; children?: React.ReactNode; className?: string }) {
  const ask = useAskAfterCall(lead);
  if (!lead.contact.phone) return null;
  return (
    <Button asChild variant="outline" size="sm" className={className}>
      <a
        href={`tel:${lead.contact.phone}`}
        title={`Call ${lead.contact.phone}`}
        aria-label={`Call ${displayFor(lead).display.primary}`}
        // The form waits behind the dialler, ready when the call ends.
        onClick={ask}
      >
        <Phone className="size-4" />
        {children}
      </a>
    </Button>
  );
}

/** Opens the after-call form for this lead. Undefined when it isn't theirs to fill in. */
function useAskAfterCall(lead: LeadQueueRow): (() => void) | undefined {
  const open = useAfterCall();
  const { canUpdate } = useRowPerms(lead);
  if (!open || !canUpdate || lead.status === "WON" || lead.status === "LOST") return undefined;
  return () => open({ id: lead.id, name: displayFor(lead).display.primary, status: lead.status });
}

/** Opens WhatsApp on the person's own phone. Nothing is sent or recorded by the app. */
export function WhatsAppButton({ lead, className }: { lead: LeadQueueRow; className?: string }) {
  const href = whatsAppLink(lead.contact.phone);
  if (!href) return null;
  return (
    <Button asChild variant="outline" size="sm" className={className}>
      <a href={href} target="_blank" rel="noopener noreferrer" title="Open WhatsApp" aria-label={`WhatsApp ${displayFor(lead).display.primary}`}>
        <MessageCircle className="size-4 text-emerald-600 dark:text-emerald-400" />
      </a>
    </Button>
  );
}

export function RowMenu({ lead }: { lead: LeadQueueRow }) {
  const perms = useRowPerms(lead);
  const router = useRouter();
  const ask = useAskAfterCall(lead);
  const [confirm, setConfirm] = React.useState(false);

  async function remove() {
    const result = await deleteLead(lead.id);
    if (result.success) {
      toast.success("Lead deleted");
      router.refresh();
    } else toast.error(result.error);
  }

  async function convert() {
    const result = await convertLeadToDeal(lead.id);
    if (!result.success) return void toast.error(result.error);
    toast.success(
      result.data.alreadyExisted ? "Lead already has a deal" : "Converted to a deal",
      result.data.notQualifiedReason ? { description: result.data.notQualifiedReason } : undefined,
    );
    router.push(`/pipeline?deal=${result.data.dealId}`);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/leads/${lead.id}`);
      toast.success("Lead link copied");
    } catch {
      toast.error("The link could not be copied.");
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`More for ${displayFor(lead).display.primary}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem asChild>
            <Link href={`/leads/${lead.id}`}>
              <Eye className="mr-2 size-3.5" /> Open
            </Link>
          </DropdownMenuItem>
          {perms.canUpdate && (
            <DropdownMenuItem asChild>
              <Link href={`/leads/${lead.id}/edit`}>
                <Pencil className="mr-2 size-3.5" /> Edit
              </Link>
            </DropdownMenuItem>
          )}
          {ask && (
            <DropdownMenuItem onSelect={ask}>
              <PhoneCall className="mr-2 size-3.5" /> Log a call
            </DropdownMenuItem>
          )}
          {lead.contact.email && (
            <DropdownMenuItem asChild>
              <a href={`mailto:${lead.contact.email}`}>
                <Mail className="mr-2 size-3.5" /> Email
              </a>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void copyLink()}>
            <Copy className="mr-2 size-3.5" /> Copy link
          </DropdownMenuItem>
          {perms.canConvert && (
            <DropdownMenuItem onSelect={() => void convert()}>
              <GitBranchPlus className="mr-2 size-3.5" /> Convert to deal
            </DropdownMenuItem>
          )}
          {perms.canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirm(true)}>
                <Trash2 className="mr-2 size-3.5" /> Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu: a dialog inside it would close along with the menu. */}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete lead</AlertDialogTitle>
            <AlertDialogDescription>
              Delete <span className="font-medium">{lead.title}</span>? It will no longer appear in the list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} className="bg-destructive text-white hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function scoreTone(score: number): string {
  if (score >= 70) return "bg-success/12 text-success";
  if (score >= 40) return "bg-warning/12 text-warning";
  if (score > 0) return "bg-destructive/10 text-destructive";
  return "bg-muted text-muted-foreground";
}

export function ScoreChip({ score, ai }: { score: number; ai?: boolean }) {
  return (
    <span
      className={cn("inline-flex h-5 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-meta font-semibold tabular-nums", scoreTone(score))}
      title={`${ai ? "AI score" : "Lead score"} ${score} / 100`}
    >
      {ai && <Sparkles className="size-3" aria-hidden />}
      {score}
    </span>
  );
}
