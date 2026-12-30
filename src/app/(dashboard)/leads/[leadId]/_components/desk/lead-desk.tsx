// ============================================================
// The lead page as a sales desk (behind the lead_desk switch).
//
// One lead in tabs. Overview is the working screen a salesperson lives on:
// what is due, the next step, log the call and set the next follow-up, the
// money still to collect, and on to the next lead. Every other part of the
// long lead page is here too, drawn by the same components and handed in by
// the page, so nothing behaves differently: only where it sits changed.
// ============================================================

import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  CalendarCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Clock,
  FileText,
  History,
  Mail,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Salad,
  StickyNote,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { deskHeadline, deskInitials, type DeskMoney, type DeskQueuePlace, type DeskTab } from "@/lib/crm/lead-desk";
import { titleCase } from "@/lib/crm/lead-status-label";
import type { TimelineEvent, TimelineKind } from "@/lib/crm/lead-timeline";
import type { NextLeadAction } from "@/lib/sales/lead-journey";
import type { JourneyStep } from "@/lib/sales/lead-journey.types";
import { cn, formatINR } from "@/lib/utils";
import { DeskComposer } from "./desk-composer";
import { CopyPhone, DeskCallButtons, DeskNextCta, DeskReschedule } from "./desk-follow-up";
import { DeskStepRail } from "./desk-step-rail";
import { DeskTabs, type DeskTabDef } from "./desk-tabs";
import "./lead-desk.css";

const EVENT_ICON: Record<TimelineKind, LucideIcon> = {
  created: CirclePlus,
  call: Phone,
  whatsapp: MessageCircle,
  email: Mail,
  note: StickyNote,
  status: ArrowLeftRight,
  owner: UserRound,
  visit: CalendarCheck,
  quote: FileText,
  other: History,
};

const EVENT_TINT: Partial<Record<TimelineKind, string>> = {
  call: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  note: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  whatsapp: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  quote: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  status: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
};

const NEXT_TONE: Record<NextLeadAction["tone"], string> = {
  primary: "text-foreground",
  warning: "text-warning",
  destructive: "text-destructive",
  success: "text-success",
  muted: "text-muted-foreground",
};

export interface LeadDeskProps {
  leadId: string;
  /** The name the Leads list shows for this lead. */
  name: string;
  contact: { id: string; name: string; phone: string | null; email: string | null };
  status: string;
  /** The status chip: a picker for someone who may change the lead. */
  statusControl: ReactNode;
  /** "Closed on …" for a Won lead. */
  closingDay: ReactNode;
  /** The lead page's own action row (quotation, CallVibe, email, schedule, More). */
  actions: ReactNode;
  /** May this person change this lead (their own, or a manager). */
  canUpdate: boolean;
  /** Waiting customer, Won without payment, "who was this call?", not-your-lead. */
  notices: ReactNode;
  initialTab: DeskTab;
  queue: DeskQueuePlace | null;

  followUp: { at: string | null; overdue: boolean };
  nextAction: NextLeadAction | null;
  /** A one-tap answer in place of the next step's button (Lunch / Dinner). */
  nextInline: ReactNode;
  lastCall: { text: string; at: string } | null;
  recent: TimelineEvent[] | null;

  event: { type: string | null; day: string | null; guests: number | null; slot: string | null; menu: string | null; venue: string | null; area: string | null };
  money: DeskMoney | null;
  moneyNote: { slotHeld: boolean; quoteHref: string | null; quoteNumber: string | null; newQuoteHref: string | null };
  owner: { name: string | null; source: string; team: string | null; campaign: string | null };

  steps: JourneyStep[];
  stepsLoaded: boolean;
  stepCards: ReactNode;
  callCount: number;
  callsCard: ReactNode;
  notesCard: ReactNode;
  timelineCard: ReactNode;
  visitsCard: ReactNode;
  imagesCard: ReactNode;
  dealCard: ReactNode;
  aiCard: ReactNode;
  suggestionsCard: ReactNode;
  scoreCard: ReactNode;
  keyDatesCard: ReactNode;
  propertiesCard: ReactNode;
  leadInfo: ReactNode;
  contactCard: ReactNode;
}

const box = "surface-glass rounded-[22px] border border-border";

function QueueBar({ queue }: { queue: DeskQueuePlace }) {
  return (
    <nav aria-label="My follow-ups" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <Link href="/leads?show=overdue" className="inline-flex items-center gap-1.5 text-body font-medium text-primary hover:underline">
        My follow-ups due
        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-meta font-semibold tabular-nums">{queue.total}</span>
      </Link>
      <div className="flex items-center gap-2">
        {queue.position ? (
          <span className="text-detail tabular-nums text-muted-foreground">
            {queue.position} of {queue.total}
          </span>
        ) : (
          <span className="text-detail text-muted-foreground">This lead is not due today</span>
        )}
        {queue.prevId ? (
          <Button asChild variant="outline" size="icon" className="size-9">
            <Link href={`/leads/${queue.prevId}`} aria-label="Previous follow-up">
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
          </Button>
        ) : null}
        {queue.nextId ? (
          <Button asChild variant="outline" className="h-9">
            <Link href={`/leads/${queue.nextId}`}>
              {queue.position ? "Next lead" : "Start follow-ups"}
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </Button>
        ) : null}
      </div>
    </nav>
  );
}

function Header({ p }: { p: LeadDeskProps }) {
  return (
    <div className="space-y-3 px-4 py-4 sm:px-5">
      <div className="flex items-start gap-3 sm:gap-4">
        <DotAvatar seed={p.contact.id} name={p.name} text={deskInitials(p.name)} size="lg" className="mt-0.5 hidden size-12 shrink-0 sm:inline-flex" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="min-w-0 break-words font-serif text-h2 font-semibold leading-tight tracking-[-0.01em] sm:text-h1">{p.name}</h1>
            {p.statusControl}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-muted-foreground">
            {p.contact.phone ? (
              <span className="inline-flex items-center gap-1">
                <a href={`tel:${p.contact.phone}`} className="font-medium tabular-nums text-foreground hover:underline">
                  {p.contact.phone}
                </a>
                <CopyPhone phone={p.contact.phone} />
              </span>
            ) : (
              <span>No phone number recorded</span>
            )}
            {p.contact.email ? <span className="min-w-0 break-all">{p.contact.email}</span> : null}
            {p.contact.name && p.contact.name !== p.name ? <span>{p.contact.name}</span> : null}
          </p>
          {p.closingDay ? <div className="mt-1.5">{p.closingDay}</div> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DeskCallButtons phone={p.contact.phone} canLog={p.canUpdate} />
        {p.actions}
      </div>
    </div>
  );
}

function FollowUpCard({ p }: { p: LeadDeskProps }) {
  const action = p.nextAction;
  const closed = p.status === "LOST";
  const headline = action ? deskHeadline(action.label) : closed ? "This lead is closed" : `Follow up with ${p.name.split(/\s+/)[0]}`;
  return (
    <section aria-label="Follow-up and next step" className={cn(box, "p-4 sm:p-5", p.followUp.overdue && "ring-1 ring-destructive/25")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body">
          <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
            <CalendarDays className="size-4" aria-hidden />
            Follow-up
          </span>
          <span className="tabular-nums text-muted-foreground">{p.followUp.at ? formatFollowUp(p.followUp.at) : "No time set"}</span>
          {p.followUp.overdue && (
            <span className="rounded-md border border-destructive/20 bg-destructive/10 px-1.5 py-0.5 text-meta font-semibold text-destructive">Overdue</span>
          )}
        </p>
        {p.canUpdate && <DeskReschedule leadId={p.leadId} has={!!p.followUp.at} />}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        {/* Colour on the heading, size on the span: tailwind-merge reads the app's own text sizes as colours. */}
        <h2 className={cn("min-w-0 flex-1 basis-56", action ? NEXT_TONE[action.tone] : "text-foreground")}>
          <span className="block break-words text-title font-semibold leading-snug tracking-[-0.01em]" aria-live="polite">
            {headline}
          </span>
        </h2>
        {action && p.canUpdate ? (p.nextInline ?? <DeskNextCta action={action} />) : null}
      </div>

      {p.lastCall ? (
        <a href="#lead-calls" className="group mt-4 flex items-start gap-3 border-t border-border pt-3 text-body">
          <span className="shrink-0 font-semibold text-foreground">Last call</span>
          <span className="min-w-0 flex-1 text-muted-foreground">
            <span className="line-clamp-2">{p.lastCall.text}</span>
            <span className="mt-0.5 block text-meta tabular-nums">{formatFollowUp(p.lastCall.at)}</span>
          </span>
          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
        </a>
      ) : null}
    </section>
  );
}

function RecentActivity({ events }: { events: TimelineEvent[] | null }) {
  const shown = events?.slice(0, 4) ?? [];
  return (
    <section aria-labelledby="desk-recent" className={cn(box, "p-4 sm:p-5")}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="desk-recent" className="text-copy font-semibold tracking-[-0.01em]">
          Recent activity
        </h2>
        {events && events.length > 0 ? (
          <a href="#lead-timeline" className="inline-flex items-center gap-1 text-body font-medium text-primary hover:underline">
            View all {events.length}
            <ArrowRight className="size-3.5" aria-hidden />
          </a>
        ) : null}
      </div>
      {!events ? (
        <p className="mt-3 text-body text-muted-foreground">The activity could not be loaded. Refresh the page to try again.</p>
      ) : shown.length === 0 ? (
        <p className="mt-3 text-body text-muted-foreground">Nothing has happened on this lead yet.</p>
      ) : (
        <ol className="mt-3 space-y-3.5">
          {shown.map((e) => {
            const Icon = EVENT_ICON[e.kind];
            return (
              <li key={e.id} className="flex gap-3">
                <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl", EVENT_TINT[e.kind] ?? "bg-muted text-muted-foreground")}>
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="min-w-0 break-words text-body font-semibold">{e.title}</p>
                    <time dateTime={new Date(e.at).toISOString()} className="shrink-0 text-meta tabular-nums text-muted-foreground">
                      {formatFollowUp(e.at)}
                    </time>
                  </div>
                  {e.detail ? <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-body text-foreground/80">{e.detail}</p> : null}
                  {e.who ? <p className="mt-0.5 text-meta text-muted-foreground">{e.who}</p> : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function Fact({ icon: Icon, label, value, missing }: { icon: LucideIcon; label: string; value: string | null; missing: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <dt className="text-meta text-muted-foreground">{label}</dt>
        <dd className={cn("mt-0.5 break-words text-body font-semibold", value ? "text-foreground" : "text-amber-700 dark:text-amber-300")}>{value ?? missing}</dd>
      </div>
    </div>
  );
}

function EventCard({ p }: { p: LeadDeskProps }) {
  const e = p.event;
  const place = [e.venue, e.area].filter(Boolean).join(" · ");
  return (
    <section aria-label="The event" className={cn(box, "overflow-hidden")}>
      <div className="lead-desk-event relative flex min-h-28 flex-col justify-end px-4 py-3.5 text-white sm:px-5">
        {p.canUpdate ? (
          <a
            href="#step-2"
            className="absolute right-3 top-3 grid size-9 place-items-center rounded-xl bg-white/90 text-foreground shadow-sm transition-colors hover:bg-white"
            aria-label="Edit the event requirements"
            title="Edit the requirements"
          >
            <Pencil className="size-4 text-[oklch(0.3_0.09_352)]" aria-hidden />
          </a>
        ) : null}
        <p className="font-serif text-title font-semibold leading-tight">{e.type ? titleCase(e.type) : "Event not chosen yet"}</p>
        <p className="mt-1 flex items-center gap-1.5 text-detail text-white/90">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          {place || "Venue not chosen"}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5 p-4 sm:p-5">
        <Fact icon={CalendarDays} label="Event date" value={e.day} missing="To confirm" />
        <Fact icon={Users} label="Guests" value={e.guests ? `${e.guests.toLocaleString("en-IN")} guests` : null} missing="To confirm" />
        <Fact icon={Clock} label="Meal slot" value={e.slot} missing="To confirm" />
        <Fact icon={Salad} label="Menu" value={e.menu} missing="To confirm" />
      </dl>
    </section>
  );
}

function MoneyCard({ p }: { p: LeadDeskProps }) {
  const m = p.money;
  const note = p.moneyNote;
  if (!m) {
    // No quotation this person can see: nothing to collect yet.
    if (!note.newQuoteHref) return null;
    return (
      <section aria-label="Booking payment" className={cn(box, "p-4 sm:p-5")}>
        <h2 className="text-copy font-semibold tracking-[-0.01em]">Booking payment</h2>
        <p className="mt-1.5 text-body text-muted-foreground">No quotation yet. The advance is worked out from the quotation.</p>
        <Button asChild variant="outline" className="mt-3 h-10 w-full">
          <Link href={note.newQuoteHref}>
            <FileText className="size-4" aria-hidden />
            Create quotation
          </Link>
        </Button>
      </section>
    );
  }
  const figure = m.stage === "advance" ? m.advanceDue : m.stage === "balance" ? m.balanceDue : m.paid;
  const caption = m.stage === "advance" ? "Advance due" : m.stage === "balance" ? "Balance due" : "Paid in full";
  return (
    <section aria-label="Booking payment" className={cn(box, "p-4 sm:p-5")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-copy font-semibold tracking-[-0.01em]">Booking payment</h2>
        {note.slotHeld ? (
          <a href="#step-7" className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-meta font-semibold text-amber-800 dark:text-amber-200">
            <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
            Slot held
          </a>
        ) : null}
      </div>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
        <span className={cn("numeric text-h1 font-semibold tracking-[-0.02em]", m.stage === "paid" && "text-success")}>{formatINR(figure)}</span>
        <span className="text-body text-muted-foreground">{caption}</span>
      </p>
      <div
        className="relative mt-3 h-1.5 rounded-full bg-muted"
        role="img"
        aria-label={`${formatINR(m.paid)} paid of ${formatINR(m.total)}. The booking advance is ${formatINR(m.advanceTarget)}.`}
      >
        <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${Math.round(m.paidPart * 100)}%` }} />
        {m.stage === "advance" ? <span className="absolute -inset-y-1 w-0.5 rounded bg-amber-500" style={{ left: `${m.advancePart * 100}%` }} /> : null}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-3 text-detail">
        <span className="numeric font-semibold text-primary">{formatINR(m.paid)} paid</span>
        <span className="numeric text-muted-foreground">{formatINR(m.advanceTarget)} advance</span>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-border pt-3 text-body">
        <span className="text-muted-foreground">{note.quoteNumber ? `Quotation ${note.quoteNumber}` : "Total"}</span>
        <span className="numeric font-semibold">{formatINR(m.total)}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button asChild variant="outline" className="h-10">
          <a href="#step-7">
            <Wallet className="size-4" aria-hidden />
            Payment step
          </a>
        </Button>
        {note.quoteHref ? (
          <Button asChild variant="outline" className="h-10">
            <Link href={note.quoteHref}>
              <FileText className="size-4" aria-hidden />
              Open quote
            </Link>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function OwnerCard({ p }: { p: LeadDeskProps }) {
  const o = p.owner;
  return (
    <section aria-label="Owner and source" className={cn(box, "p-4 sm:p-5")}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <DotAvatar seed={o.name ?? "nobody"} name={o.name ?? "?"} size="lg" className="shrink-0" />
          <div className="min-w-0">
            <p className="text-meta text-muted-foreground">Lead owner</p>
            <p className="truncate text-body font-semibold">{o.name ?? "Nobody yet"}</p>
          </div>
        </div>
        <a href="#desk-panel-details" className="inline-flex shrink-0 items-center gap-1 text-body font-medium text-primary hover:underline">
          View details
          <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3">
        <div className="min-w-0">
          <dt className="text-meta text-muted-foreground">Source</dt>
          <dd className="mt-0.5 break-words text-body font-semibold">{o.source}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-meta text-muted-foreground">Team</dt>
          <dd className="mt-0.5 break-words text-body font-semibold">{o.team ?? "Not set"}</dd>
        </div>
        {o.campaign ? (
          <div className="col-span-2 min-w-0">
            <dt className="text-meta text-muted-foreground">Campaign</dt>
            <dd className="mt-0.5 break-words text-body font-semibold">{o.campaign}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

const twoCols = "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]";
const stack = "min-w-0 space-y-4";

export function LeadDesk(p: LeadDeskProps) {
  const done = p.steps.filter((s) => s.done).length;
  const tabs: DeskTabDef[] = [
    { key: "overview" },
    { key: "booking", badge: p.stepsLoaded ? `${done}/${p.steps.length}` : null },
    { key: "activity" },
    { key: "calls", badge: p.callCount > 0 ? String(p.callCount) : null },
    { key: "insights" },
    { key: "files" },
    { key: "details" },
  ];
  const nextId = p.queue?.nextId ?? null;

  return (
    <div className="space-y-4">
      {p.queue && p.queue.total > 0 ? <QueueBar queue={p.queue} /> : null}
      {p.notices}
      <DeskTabs
        tabs={tabs}
        initial={p.initialTab}
        header={<Header p={p} />}
        panels={{
          overview: (
            <div className={twoCols}>
              <div className={stack}>
                <FollowUpCard p={p} />
                <DeskComposer
                  leadId={p.leadId}
                  firstName={p.name.split(/\s+/)[0] ?? "the customer"}
                  status={p.status}
                  canWrite={p.canUpdate}
                  nextHref={nextId ? `/leads/${nextId}` : null}
                />
                <RecentActivity events={p.recent} />
              </div>
              <div className={stack}>
                <EventCard p={p} />
                <MoneyCard p={p} />
                <OwnerCard p={p} />
              </div>
            </div>
          ),
          booking: (
            <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)]">
              {p.stepsLoaded ? (
                <div className="lead-desk-rail">
                  <DeskStepRail steps={p.steps} />
                </div>
              ) : null}
              <div className={cn("min-w-0 space-y-4", !p.stepsLoaded && "lg:col-span-2")}>{p.stepCards}</div>
            </div>
          ),
          activity: (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
              <div className={stack}>{p.timelineCard}</div>
              <div className={stack}>{p.notesCard}</div>
            </div>
          ),
          calls: (
            <div id="lead-calls" className="scroll-mt-24">
              {p.callsCard}
            </div>
          ),
          insights: (
            <div className={twoCols}>
              <div className={stack}>
                {p.aiCard}
                {p.suggestionsCard}
              </div>
              <div className={stack}>
                {p.scoreCard}
                {p.keyDatesCard}
              </div>
            </div>
          ),
          files: (
            <div className={twoCols}>
              <div className={stack}>
                {p.visitsCard}
                {p.imagesCard}
              </div>
              <div className={stack}>{p.dealCard}</div>
            </div>
          ),
          details: (
            <div className={stack}>
              {p.propertiesCard}
              <div className={cn(box, "grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]")}>
                {p.leadInfo}
                {p.contactCard}
              </div>
            </div>
          ),
        }}
      />
    </div>
  );
}
