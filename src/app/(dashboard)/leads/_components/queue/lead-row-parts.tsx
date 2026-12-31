"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlarmClock,
  BadgeCheck,
  CalendarClock,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  Copy,
  Eye,
  GitBranchPlus,
  Hourglass,
  Mail,
  MoreHorizontal,
  Pencil,
  Phone,
  PhoneCall,
  PhoneOutgoing,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";

import { convertLeadToDeal, deleteLead } from "@/actions/lead.actions";
import { useLeadStatusChange } from "@/components/crm/use-lead-status-change";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { LeadSourcePill, LeadStatusPill } from "@/components/shared/status-pill";
import { DeleteLeadsDialog, type DeleteWhy } from "@/components/crm/delete-leads-dialog";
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
import { guestLabel } from "@/lib/crm/guest-band";
import { areaLabel } from "@/lib/crm/areas";
import { whatsAppLink } from "@/lib/crm/after-call";
import { callerUnknown } from "@/lib/crm/caller-type";
import { formatIstDate, formatIstTime, istDateKeyOf, isUntimedFollowUp } from "@/lib/crm/follow-up-time";
import { hallSourceNote, shortHallName } from "@/lib/crm/lead-hall";
import { responseClock, shortSpan } from "@/lib/crm/lead-queue";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { isStaffPhotoUrl } from "@/lib/staff-photo/photo";
import { cn } from "@/lib/utils";
import { AssignOwnerPopover } from "../assign-owner-popover";
import { CallerTypeMenu } from "../caller-type-menu";
import { leadDisplay } from "../lead-display-title";
import { useAfterCall } from "./after-call";
import { shortDay } from "./event-picture";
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

/** An Indian mobile spaced the way people read it: "+91 98765 43210". Any other number stays as saved. */
export function phoneText(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const m = /^\+?91[\s-]?(\d{5})[\s-]?(\d{5})$/.exec(phone.trim());
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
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

// Pressing outside an open menu or popover only closes it. It has gone by the
// time the click arrives, so whether one was open is noted on the press.
let closedSomething = false;
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    () => {
      closedSomething = !!document.querySelector("[data-radix-popper-content-wrapper] > :is([role=dialog],[role=menu],[role=listbox])");
    },
    true,
  );
}

/**
 * Clicking anywhere on a row or card opens the lead, through its own name link.
 * Controls keep their own click, and menus or dialogs opened from the row
 * (which still bubble here through React) never count.
 */
export function openLeadFromRow(e: React.MouseEvent<HTMLElement>) {
  const target = e.target as Element;
  if (closedSomething || e.defaultPrevented || !e.currentTarget.contains(target)) return;
  if (target.closest("a, button, input, select, textarea, label")) return;
  if (window.getSelection()?.toString()) return;
  const link = e.currentTarget.querySelector<HTMLAnchorElement>("a[data-lead-link]");
  if (!link) return;
  if (e.metaKey || e.ctrlKey) window.open(link.href, "_blank", "noopener");
  else link.click();
}

const FACE = [
  "bg-[#f7e4ea] text-[#9a3b5a] dark:bg-[#9a3b5a]/35 dark:text-[#f3b9cb]",
  "bg-[#e2f1ee] text-[#1a7462] dark:bg-[#1a7462]/35 dark:text-[#9adccb]",
  "bg-[#ede8ff] text-[#6555ab] dark:bg-[#6555ab]/35 dark:text-[#cbc0fb]",
  "bg-[#e4f0fc] text-[#2e63a5] dark:bg-[#2e63a5]/35 dark:text-[#a9cdf7]",
  "bg-[#fff0d9] text-[#9f5c23] dark:bg-[#9f5c23]/35 dark:text-[#f5cb94]",
  "bg-[#f8e8e3] text-[#a0503d] dark:bg-[#a0503d]/35 dark:text-[#f2bba9]",
  "bg-[#e8f2dd] text-[#4d7838] dark:bg-[#4d7838]/35 dark:text-[#bddca6]",
] as const;

/** Initials on a pastel circle. The colour stays with the person. */
export function LeadFace({ seed, name, className }: { seed: string; name: string | null | undefined; className?: string }) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const words = (name ?? "").split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0]?.slice(0, 2) ?? "");
  return (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-[12px] font-bold tracking-tight", FACE[h % FACE.length], className)}>
      {/* A lead known only by its phone number has no initials. */}
      {letters ? letters.toUpperCase() : <UserRound className="size-[45%]" />}
    </span>
  );
}

/** Event dates are India calendar days, whatever the viewer's clock says. */
export function eventDay(lead: LeadQueueRow): string | null {
  return lead.eventDate ? formatIstDate(new Date(lead.eventDate)) : null;
}

export function guestText(lead: LeadQueueRow): string | null {
  // The band is what the customer picked; the count beside it is only its lower end.
  // It often says "Guests" already ("100-200 Guests").
  if (lead.guestBand) return guestLabel(lead);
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
export function NextAction({ lead, className, variant = "box" }: { lead: LeadQueueRow; className?: string; variant?: "box" | "plain" }) {
  const now = useNow();
  const a = lead.action;
  if (variant === "plain") return <PlainNextAction lead={lead} now={now} className={className} />;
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

/** The time of the next action in a few words: "Today · 5:00 PM", "Yesterday · Overdue". */
function nextWhen(lead: LeadQueueRow, now: Date): { text: string; tone: "late" | "now" | "calm" } | null {
  const a = lead.action;
  if (!a) return null;
  if (!a.dueAt) return { text: a.when.charAt(0).toUpperCase() + a.when.slice(1), tone: "calm" };
  const due = new Date(a.dueAt);
  if (lead.group === "NEW") {
    const clock = responseClock(new Date(lead.createdAt), due, now);
    const text = clock.text.charAt(0).toUpperCase() + clock.text.slice(1);
    return clock.late ? { text: `${text.replace(/, late$/, "")} · Late`, tone: "late" } : { text, tone: "now" };
  }
  const key = istDateKeyOf(due);
  const today = key === istDateKeyOf(now);
  const day = today ? "Today" : key === istDateKeyOf(now, -1) ? "Yesterday" : key === istDateKeyOf(now, 1) ? "Tomorrow" : shortDay(due, now);
  const untimed = !lead.followUpDate || isUntimedFollowUp(new Date(lead.followUpDate));
  // "Overdue" only where the Overdue tab counts it: a follow-up missed on an earlier day.
  if (a.tone === "late" || now > due) {
    const word = lead.group === "OVERDUE" ? "Overdue" : lead.group === "BACKLOG" ? "Old backlog" : "Late";
    return { text: `${today && !untimed ? formatIstTime(due) : day} · ${word}`, tone: "late" };
  }
  const time = !untimed ? formatIstTime(due) : today ? `by ${formatIstTime(due)}` : null;
  return { text: time ? `${day} · ${time}` : day, tone: "calm" };
}

const WHEN_TONE = {
  late: "font-medium text-[#bb3541] dark:text-[#ff97a8]",
  now: "font-medium text-amber-800 dark:text-amber-300",
  calm: "text-muted-foreground",
} as const;

/** The same action without the box: icon and verb, with its time underneath. */
function PlainNextAction({ lead, now, className }: { lead: LeadQueueRow; now: Date; className?: string }) {
  const activity = useLastActivity(lead);
  const when = nextWhen(lead, now);
  const Icon = !when ? (lead.status === "WON" ? CircleCheck : CircleMinus) : lead.group === "NEW" ? PhoneOutgoing : lead.group === "NO_STEP" ? CircleDashed : Phone;
  const verb = !lead.action ? (lead.status === "WON" ? "Booked" : "Closed") : lead.group === "NEW" ? "First call" : lead.action.verb;
  const more = [
    lead.action?.when || when?.text,
    activity ? `Last: ${activity.what} (${activity.who})` : lead.action ? NOT_LOGGED : null,
    lead.staleSince ? `Stale: nothing has happened for ${shortSpan(now.getTime() - new Date(lead.staleSince).getTime())}` : null,
  ].filter(Boolean);
  return (
    <span className={cn("block min-w-0 leading-[1.35]", className)} title={more.join("\n") || undefined}>
      <span className="flex items-center gap-1.5 text-[13px] font-semibold tracking-[-0.012em] text-foreground">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{verb}</span>
      </span>
      {when && <span className={cn("mt-[3px] block truncate text-[12px] tabular-nums", WHEN_TONE[when.tone])}>{when.text}</span>}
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

export function Owner({ lead, variant = "small" }: { lead: LeadQueueRow; variant?: "small" | "row" }) {
  const o = lead.assignedTo;
  if (!o) return lead.canChange ? <AssignOwnerPopover leadId={lead.id} /> : <span className="text-detail text-muted-foreground">Unassigned</span>;
  const row = variant === "row";
  const size = row ? "size-[26px]" : "size-5";
  return (
    <span className={cn("inline-flex min-w-0 max-w-full items-center", row ? "gap-[7px]" : "gap-1.5")} title={o.name ?? undefined}>
      {o.image && isStaffPhotoUrl(o.image) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={o.image} alt="" loading="lazy" className={cn("shrink-0 rounded-full object-cover", size)} />
      ) : row ? (
        <LeadFace seed={o.id} name={o.name} className="size-[26px] text-[10px]" />
      ) : (
        <DotAvatar seed={o.id} name={o.name} size="xs" />
      )}
      <span data-owner-name className="flex min-w-0 flex-col leading-tight">
        <span className={row ? "truncate text-[12.5px] font-medium text-foreground" : "max-w-13 truncate text-detail text-foreground/85 @[1280px]:max-w-20"}>
          {o.name?.split(" ")[0] ?? "Unnamed"}
        </span>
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

const PEACH = "bg-[#f9ece7] text-[#9a4f34] dark:bg-[#9a4f34]/30 dark:text-[#f2b9a3]";
const SOFT_STATUS: Record<string, string> = {
  NEW: "bg-[#e7f1ff] text-[#2263ae] dark:bg-[#2263ae]/30 dark:text-[#a5cbfb]",
  NOT_CONNECTED: PEACH,
  CONTACT_NOT_CONNECTED: PEACH,
  CONTACTED: "bg-[#dff4f1] text-[#15756d] dark:bg-[#15756d]/30 dark:text-[#93ddd4]",
  QUALIFIED: "bg-[#f0ebff] text-[#7147b5] dark:bg-[#7147b5]/35 dark:text-[#d3bffb]",
  PROPOSAL_SENT: "bg-[#fff1d7] text-[#94560f] dark:bg-[#94560f]/30 dark:text-[#f6cb8b]",
  NEGOTIATION: "bg-primary/10 text-primary dark:bg-primary/20",
  WON: "bg-[#ddf6e8] text-[#146f4b] dark:bg-[#146f4b]/35 dark:text-[#96dfba]",
  LOST: "bg-muted text-muted-foreground",
};

/** The pastel pill of the simple table and the phone card. A long name takes two lines rather than being cut. */
export function SoftStatus({ status, picker }: { status: string; picker?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-[20px] py-[5px] pl-2.5 pr-[9px] text-left text-[11.8px] font-semibold leading-[1.3] whitespace-normal",
        SOFT_STATUS[status] ?? SOFT_STATUS.LOST,
      )}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="min-w-0">{STATUSES.find(([value]) => value === status)?.[1] ?? status}</span>
      {picker && <ChevronDown className="size-3 shrink-0 text-current" strokeWidth={2.2} aria-hidden />}
    </span>
  );
}

/** Change the status from the row. The server's own checks still decide. */
export function StatusPicker({ lead, variant = "pill" }: { lead: LeadQueueRow; variant?: "pill" | "soft" }) {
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

  const closed =
    shown === "WON" && lead.closedAt ? (
      <span className="mt-0.5 block pointer-coarse:-mt-2 pointer-coarse:pl-2.5 whitespace-nowrap text-meta text-muted-foreground" title="The day this lead closed">
        {formatIstDate(new Date(lead.closedAt))}
      </span>
    ) : null;
  if (!canUpdate)
    return (
      <div>
        {variant === "soft" ? <SoftStatus status={lead.status} /> : <LeadStatusPill status={lead.status} size="xs" />}
        {closed}
      </div>
    );
  return (
    <div>
      <Select value={shown} onValueChange={change} disabled={saving}>
        <SelectTrigger
          aria-label={`Change status of ${displayFor(lead).display.primary}`}
          className={cn(
            "h-auto border-0 bg-transparent p-0 shadow-none focus:ring-0 dark:bg-transparent dark:hover:bg-transparent",
            variant === "soft" ? "max-w-full rounded-full data-[size=default]:h-auto [&>svg]:hidden" : "[&>svg]:opacity-40",
          )}
        >
          {variant === "soft" ? <SoftStatus status={shown} picker /> : <LeadStatusPill status={shown} size="xs" />}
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
      {closed}
      {dialogs}
    </div>
  );
}

/** The tinted square buttons of the simple table and the phone card. */
const SOFT_BUTTON = "size-8 shrink-0 rounded-[9px] border-0 p-0 shadow-none backdrop-blur-none has-[>svg]:px-0 dark:border-0";
const MINT = "bg-[#e9f4ef] text-[#15574a] hover:bg-[#d6ebe2] hover:text-[#15574a] dark:bg-[#253f39] dark:text-[#7fdac1] dark:hover:bg-[#2f5048]";
const GREEN = "bg-[#239755]/[0.07] text-[#198758] hover:bg-[#239755]/15 hover:text-[#198758] dark:bg-[#239755]/20 dark:text-[#8be0b0] dark:hover:bg-[#239755]/30";

export function CallLink({ lead, children, className, soft }: { lead: LeadQueueRow; children?: React.ReactNode; className?: string; soft?: boolean }) {
  const ask = useAskAfterCall(lead);
  if (!lead.contact.phone) return null;
  return (
    <Button asChild variant="outline" size="sm" className={cn(soft && SOFT_BUTTON, soft && MINT, className)}>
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

function WhatsAppGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4.1 17.2 3 21.4l4.5-1.2a9.2 9.2 0 1 0-3.4-3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path
        d="M8.8 7.1c.4 0 .6.1.8.5l1 2.2q.1.4-.2.8l-.7.9q1 2 3.5 3l1.1-1.2q.3-.4.8-.2l2 1q.6.2.4 1.1c-.2 1.2-1.4 2-2.8 1.9-3.2-.4-7.2-4.3-7.7-7.3-.2-1.7.9-2.8 1.8-2.7"
        fill="currentColor"
      />
    </svg>
  );
}

/** Opens WhatsApp on the person's own phone. Nothing is sent or recorded by the app. */
export function WhatsAppButton({ lead, className, soft }: { lead: LeadQueueRow; className?: string; soft?: boolean }) {
  const href = whatsAppLink(lead.contact.phone);
  if (!href) return null;
  return (
    <Button asChild variant="outline" size="sm" className={cn(soft && SOFT_BUTTON, soft && GREEN, className)}>
      <a href={href} target="_blank" rel="noopener noreferrer" title="Open WhatsApp" aria-label={`WhatsApp ${displayFor(lead).display.primary}`}>
        <WhatsAppGlyph className={soft ? "size-[18px]" : "size-[18px] text-emerald-600 dark:text-emerald-400"} />
      </a>
    </Button>
  );
}

export function RowMenu({ lead, className }: { lead: LeadQueueRow; className?: string }) {
  const perms = useRowPerms(lead);
  const router = useRouter();
  const ask = useAskAfterCall(lead);
  const [confirm, setConfirm] = React.useState(false);

  async function remove(why?: DeleteWhy) {
    const result = await deleteLead(lead.id, why);
    if (result.success) {
      toast.success("Lead moved to Trash");
      router.refresh();
    } else toast.error(result.error);
    return result.success;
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
          <Button variant="ghost" size="icon-sm" className={cn("text-muted-foreground", className)} aria-label={`More for ${displayFor(lead).display.primary}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="leads-menu w-48">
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
      <DeleteLeadsDialog open={confirm} onOpenChange={setConfirm} what={lead.title} onDelete={remove} />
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
