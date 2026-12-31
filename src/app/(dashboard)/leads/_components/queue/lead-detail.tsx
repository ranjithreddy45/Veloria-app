"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CalendarClock, FileText, Loader2, MessageCircle, NotebookPen, Phone, PhoneCall, StickyNote } from "lucide-react";
import { toast } from "sonner";

import { addCrmNote, listCrmNotes, type CrmNoteDTO } from "@/actions/crm-note.actions";
import { rescheduleLead } from "@/actions/lead-queue.actions";
import { NextStepPicker } from "@/components/crm/next-step-picker";
import { leadSourceLabel } from "@/components/shared/status-pill";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useLeadPerms } from "@/hooks/use-lead-perms";
import { nextStepError, whatsAppLink } from "@/lib/crm/after-call";
import { callOutcomeLabel } from "@/lib/crm/call-outcome";
import { campaignLabel } from "@/lib/crm/campaign-label";
import { formatFollowUp, formatIstDate } from "@/lib/crm/follow-up-time";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { salesTeamLabel } from "@/lib/crm/sales-team";
import { cn } from "@/lib/utils";
import { useAfterCall } from "./after-call";
import "./lead-views.css";
import {
  budgetText,
  displayFor,
  eventDay,
  GoodFitFlag,
  guestText,
  NextAction,
  NOT_LOGGED,
  Owner,
  propertyText,
  RowMenu,
  StaleFlag,
  StatusPicker,
  useLastActivity,
  useLeadAge,
} from "./lead-row-parts";

// ============================================================
// One lead, worked without leaving the Leads page: who they are, the one thing
// to do next, and the three things a salesperson does all day (log a call,
// message, note). The Focus view shows it beside the list; the Agenda opens it
// under a row.
//
// It draws from the row the list already loaded, so it never says anything the
// list doesn't. Only the Activity tab reads more, and only when it is opened.
// Every save goes through the same actions as the lead's own page.
// ============================================================

/** May this person change THIS lead, and is it still open? */
function useCanWork(lead: LeadQueueRow) {
  const { canUpdate } = useLeadPerms();
  const mine = lead.canChange && canUpdate;
  return { mine, open: mine && lead.status !== "WON" && lead.status !== "LOST" };
}

function ScoreRing({ score }: { score: number }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  const part = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div className="relative grid size-14 shrink-0 place-items-center" title={`Lead score ${score} / 100`}>
      <svg viewBox="0 0 48 48" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="24" cy="24" r={r} fill="none" stroke="currentColor" strokeWidth="3.5" className="text-white/20" />
        <circle cx="24" cy="24" r={r} fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${c * part} ${c}`} className="text-amber-300" />
      </svg>
      <span className="text-copy font-bold tabular-nums text-white">{score}</span>
      <span className="sr-only">Lead score {score} out of 100</span>
    </div>
  );
}

/** Who, how to reach them, and how promising. */
function Banner({ lead }: { lead: LeadQueueRow }) {
  const { display } = displayFor(lead);
  const age = useLeadAge(lead);
  return (
    <div className="lead-detail-banner relative overflow-hidden rounded-2xl px-4 py-4 text-white sm:px-5">
      <div className="relative flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta font-medium text-white/80">
            <span className="rounded-full bg-white/15 px-2 py-0.5 font-semibold text-white">{leadSourceLabel(lead.source)}</span>
            <span>Came in {age}</span>
          </p>
          <Link
            href={`/leads/${lead.id}`}
            title={lead.title}
            className="mt-1 block truncate font-serif text-title font-semibold leading-tight text-white hover:underline"
          >
            {display.primary}
          </Link>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-detail text-white/90">
            {lead.contact.phone ? (
              <a href={`tel:${lead.contact.phone}`} className="inline-flex items-center gap-1.5 tabular-nums hover:underline">
                <Phone className="size-3.5" aria-hidden />
                {lead.contact.phone}
              </a>
            ) : (
              <span className="text-white/70">No phone number recorded</span>
            )}
            {display.secondaryName && <span className="truncate text-white/75">{display.secondaryName}</span>}
          </p>
        </div>
        <ScoreRing score={lead.score} />
      </div>
    </div>
  );
}

/** Log a call, WhatsApp, note. Hidden parts are ones this person may not do on this lead. */
function Actions({ lead, onNote }: { lead: LeadQueueRow; onNote: () => void }) {
  const { mine, open } = useCanWork(lead);
  const ask = useAfterCall();
  const { display } = displayFor(lead);
  const wa = whatsAppLink(lead.contact.phone);
  if (!open && !wa && !mine) return null;
  return (
    <div className="grid grid-cols-3 gap-2">
      {open && ask ? (
        <Button className="h-11" onClick={() => ask({ id: lead.id, name: display.primary, status: lead.status })}>
          <PhoneCall className="size-4" /> Log call
        </Button>
      ) : (
        <Button className="h-11" variant="outline" disabled title={mine ? "This lead is closed" : "Only the lead's owner or a manager can log a call"}>
          <PhoneCall className="size-4" /> Log call
        </Button>
      )}
      {wa ? (
        <Button asChild variant="outline" className="h-11">
          <a href={wa} target="_blank" rel="noopener noreferrer" title="Opens WhatsApp on your own phone or computer. The app does not send or record the message.">
            <MessageCircle className="size-4 text-emerald-600 dark:text-emerald-400" /> WhatsApp
          </a>
        </Button>
      ) : (
        <Button variant="outline" className="h-11" disabled title="No mobile number to message">
          <MessageCircle className="size-4" /> WhatsApp
        </Button>
      )}
      <Button variant="outline" className="h-11" disabled={!mine} onClick={onNote} title={mine ? undefined : "Only the lead's owner or a manager can add a note"}>
        <NotebookPen className="size-4" /> Add note
      </Button>
    </div>
  );
}

function NoteForm({ lead, onDone }: { lead: LeadQueueRow; onDone: (saved: boolean) => void }) {
  const router = useRouter();
  const [body, setBody] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  async function save() {
    const text = body.trim();
    if (!text) return;
    setSaving(true);
    try {
      const result = await addCrmNote({ leadId: lead.id, kind: "NOTE", body: text });
      if (!result.success) return void toast.error(result.error);
      toast.success("Note saved");
      onDone(true);
      router.refresh();
    } catch {
      toast.error("The note could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-card/60 p-3">
      <Textarea
        autoFocus
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={5000}
        aria-label={`Note on ${displayFor(lead).display.primary}`}
        placeholder="What did you learn? Notes are kept on the lead and cannot be removed."
      />
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => onDone(false)} disabled={saving}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => void save()} disabled={!body.trim() || saving}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          Save note
        </Button>
      </div>
    </div>
  );
}

function Reschedule({ lead }: { lead: LeadQueueRow }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [openedAt, setOpenedAt] = React.useState(() => new Date());
  const [at, setAt] = React.useState<Date | null>(null);
  const [saving, setSaving] = React.useState(false);

  async function save() {
    if (!at) return;
    const wrong = nextStepError(at, new Date());
    if (wrong) return void toast.error(wrong);
    setSaving(true);
    try {
      const result = await rescheduleLead({ leadId: lead.id, nextAt: at.toISOString() });
      if (!result.success) return void toast.error(result.error);
      toast.success(`Next step: ${formatFollowUp(at)}`);
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("The next step could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpenedAt(new Date());
          setAt(null);
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-8 shrink-0 text-primary">
          <CalendarClock className="size-4" /> {lead.action?.dueAt ? "Reschedule" : "Set a time"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <NextStepPicker key={openedAt.getTime()} now={openedAt} onPick={setAt} />
        <Button className="h-10 w-full" disabled={!at || saving} onClick={() => void save()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          Save
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** The one thing to do next, with the last thing that happened under it. */
function NextStep({ lead }: { lead: LeadQueueRow }) {
  const { open } = useCanWork(lead);
  const activity = useLastActivity(lead);
  return (
    <div className="rounded-xl border border-border bg-card/60 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">Next step</p>
          <div className="mt-1.5">
            <NextAction lead={lead} />
          </div>
        </div>
        {open && <Reschedule lead={lead} />}
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-detail text-muted-foreground">
        <span title={activity ? formatFollowUp(lead.lastTouchedAt) : NOT_LOGGED}>
          {activity ? `Last: ${activity.what} by ${activity.who}` : "Nothing logged yet"}
        </span>
        <StaleFlag lead={lead} />
      </p>
    </div>
  );
}

function Fact({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate text-body font-medium text-foreground" title={typeof value === "string" ? value : undefined}>
        {value || <span className="font-normal text-muted-foreground/70">Not recorded</span>}
      </dd>
      {note ? <dd className="truncate text-meta text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

function Overview({ lead }: { lead: LeadQueueRow }) {
  const { display } = displayFor(lead);
  const property = propertyText(lead);
  const budget = budgetText(lead);
  const campaign = lead.attribution ? campaignLabel(lead.attribution) : null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
      <Fact label="Event" value={display.eventType} note={eventDay(lead)} />
      <Fact label="Property" value={property.main} note={property.note} />
      <Fact label="Guests" value={guestText(lead)} />
      <Fact label="Budget" value={budget.main} note={budget.note} />
      <Fact label="Came in" value={formatIstDate(new Date(lead.createdAt))} />
      <Fact label="Calls and notes" value={lead.touchCount ? String(lead.touchCount) : "None yet"} />
      <Fact label="Sales team" value={lead.salesTeam ? salesTeamLabel(lead.salesTeam) : null} />
      <Fact label="Campaign" value={campaign} />
    </dl>
  );
}

/** Calls and notes on the lead, newest first. Read when the tab opens. */
function Activity({ lead }: { lead: LeadQueueRow }) {
  const [state, setState] = React.useState<{ for: string; notes: CrmNoteDTO[] | null; error: string | null }>({ for: "", notes: null, error: null });
  // A new call or note changes these, so the list is read again.
  const stamp = `${lead.id}:${lead.touchCount}:${lead.lastTouchedAt ?? ""}`;

  React.useEffect(() => {
    let live = true;
    listCrmNotes({ leadId: lead.id })
      .then((result) => {
        if (!live) return;
        setState(result.success ? { for: stamp, notes: result.data, error: null } : { for: stamp, notes: null, error: result.error });
      })
      .catch(() => live && setState({ for: stamp, notes: null, error: "The activity could not be loaded." }));
    return () => {
      live = false;
    };
  }, [lead.id, stamp]);

  if (state.for !== stamp && !state.notes) {
    return (
      <p className="flex items-center gap-2 py-3 text-detail text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading calls and notes
      </p>
    );
  }
  if (state.error) return <p className="py-3 text-detail text-destructive">{state.error}</p>;
  const notes = state.notes ?? [];
  if (notes.length === 0) return <p className="py-3 text-detail text-muted-foreground">No call or note has been logged on this lead yet.</p>;
  return (
    <ol className="space-y-2.5">
      {notes.slice(0, 20).map((n) => {
        const outcome = n.kind === "CALL" ? callOutcomeLabel(n.callOutcome) : null;
        return (
          <li key={n.id} className="flex gap-2.5">
            <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full", n.kind === "CALL" ? "bg-primary/10 text-primary" : "bg-amber-500/15 text-amber-700 dark:text-amber-300")}>
              {n.kind === "CALL" ? <PhoneCall className="size-3.5" aria-hidden /> : <StickyNote className="size-3.5" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-meta text-muted-foreground">
                <span className="font-semibold text-foreground/85">{n.kind === "CALL" ? "Call" : "Note"}</span>
                {outcome ? ` · ${outcome}` : ""} · {n.authorName ?? "Someone"} · {formatFollowUp(n.createdAt)}
              </p>
              {n.body && n.body !== outcome && <p className="mt-0.5 whitespace-pre-wrap break-words text-detail text-foreground/90">{n.body}</p>}
            </div>
          </li>
        );
      })}
      {notes.length > 20 && (
        <li className="text-meta text-muted-foreground">
          Showing the latest 20 of {notes.length}. Open the lead for the rest.
        </li>
      )}
    </ol>
  );
}

export function LeadDetail({ lead, bare }: { lead: LeadQueueRow; /** Inside an agenda row: no banner, the row already names the lead. */ bare?: boolean }) {
  const [tab, setTab] = React.useState<"overview" | "activity">("overview");
  const [noting, setNoting] = React.useState(false);
  const { mine } = useCanWork(lead);

  return (
    <div className="space-y-3">
      {!bare && <Banner lead={lead} />}
      {!bare && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPicker lead={lead} variant="soft" />
            <GoodFitFlag lead={lead} />
          </div>
          <div className="flex items-center gap-1">
            <Owner lead={lead} variant="row" />
            <RowMenu lead={lead} />
          </div>
        </div>
      )}

      <Actions lead={lead} onNote={() => setNoting(true)} />
      {noting && mine && (
        <NoteForm
          lead={lead}
          onDone={(saved) => {
            setNoting(false);
            if (saved) setTab("activity");
          }}
        />
      )}
      <NextStep lead={lead} />

      <div>
        <div className="flex items-center justify-between gap-2 border-b border-border">
          <div role="tablist" aria-label="Lead details" className="flex gap-4">
            {(["overview", "activity"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "-mb-px border-b-2 px-0.5 py-2 text-body font-medium transition-colors",
                  tab === t ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t === "overview" ? "Overview" : "Calls and notes"}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {mine && lead.status !== "LOST" && (
              <Button asChild variant="ghost" size="sm" className="h-8 text-primary">
                <Link href={`/quotations/new?leadId=${lead.id}`}>
                  <FileText className="size-4" /> Create quote
                </Link>
              </Button>
            )}
            {bare && (
              <Button asChild variant="ghost" size="sm" className="h-8">
                <Link href={`/leads/${lead.id}`}>
                  Open lead <ArrowUpRight className="size-4" />
                </Link>
              </Button>
            )}
          </div>
        </div>
        <div role="tabpanel" className="pt-3">
          {tab === "overview" ? <Overview lead={lead} /> : <Activity lead={lead} />}
        </div>
      </div>
    </div>
  );
}
