"use client";

// ============================================================
// Log the call or add a note, on the lead's first screen.
//
// It saves through the actions the rest of the app already uses, so the same
// rules hold: a call on an open lead needs what happened AND when to follow
// up next (saveAfterCall, as on the Leads page); on a closed lead it is kept
// as a call note. Nothing here sends anything to the customer.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarClock, Loader2, NotebookPen, Phone, PhoneCall, PhoneForwarded, PhoneMissed, PhoneOff } from "lucide-react";
import { toast } from "sonner";

import { addCrmNote } from "@/actions/crm-note.actions";
import { saveAfterCall } from "@/actions/lead-queue.actions";
import { NextStepPicker } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { nextStepError, statusAfterCall } from "@/lib/crm/after-call";
import { CALL_OUTCOMES, callOutcomeLabel, callOutcomeReachedCustomer, isCallOutcome } from "@/lib/crm/call-outcome";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { leadStatusLabel } from "@/lib/crm/lead-status-label";
import { cn } from "@/lib/utils";

/** Other parts of the page ask the composer to open in one mode ("Log call" by the phone number). */
export const DESK_COMPOSE_EVENT = "lead-desk:compose";
/** Told to every notes list on the page after a save, so it reads again. */
export const NOTES_CHANGED_EVENT = "crm-notes:changed";

type Mode = "call" | "note";

const OUTCOME_ICON = { CONNECTED: PhoneCall, NO_ANSWER: PhoneMissed, BUSY: PhoneOff, FOLLOW_UP: PhoneForwarded } as const;

export function DeskComposer({
  leadId,
  firstName,
  status,
  canWrite,
  nextHref,
}: {
  leadId: string;
  firstName: string;
  status: string;
  /** leads:update on a lead this person may change. */
  canWrite: boolean;
  /** The next due follow-up, for "Save & next". Null when there is none. */
  nextHref: string | null;
}) {
  const router = useRouter();
  const closed = status === "WON" || status === "LOST";
  const [mode, setMode] = React.useState<Mode>("call");
  const [outcome, setOutcome] = React.useState("");
  const [body, setBody] = React.useState("");
  const [at, setAt] = React.useState<Date | null>(null);
  const [whenOpen, setWhenOpen] = React.useState(false);
  const [openedAt, setOpenedAt] = React.useState(() => new Date());
  const [saving, setSaving] = React.useState<"stay" | "next" | null>(null);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const root = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    function open(e: Event) {
      const want = (e as CustomEvent<Mode>).detail;
      setMode(want === "note" ? "note" : "call");
      root.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => box.current?.focus({ preventScroll: true }), 250);
    }
    window.addEventListener(DESK_COMPOSE_EVENT, open);
    return () => window.removeEventListener(DESK_COMPOSE_EVENT, open);
  }, []);

  if (!canWrite) {
    return (
      <section className="surface-glass rounded-[22px] border border-border p-5" aria-label="Log a call or note">
        <p className="text-body text-muted-foreground">Only this lead&rsquo;s owner or a manager can log a call or add a note here.</p>
      </section>
    );
  }

  const call = mode === "call";
  const needsWhen = call && !closed;
  const text = body.trim();
  const missing = !call ? null : !isCallOutcome(outcome) ? "Pick what happened on the call." : needsWhen && !at ? "Choose when to follow up next." : null;
  const ready = call ? isCallOutcome(outcome) && (!needsWhen || !!at) : !!text;
  const moves = call && !closed && outcome ? statusAfterCall(status, outcome) : null;

  async function save(then: "stay" | "next") {
    if (!ready || saving) return;
    setSaving(then);
    try {
      if (call && !closed) {
        const wrong = nextStepError(at!, new Date());
        if (wrong) return void toast.error(wrong);
        const result = await saveAfterCall({ leadId, outcome, nextAt: at!.toISOString(), note: text });
        if (!result.success) return void toast.error(result.error);
        if (result.data.warning) toast.warning("Call saved", { description: result.data.warning });
        else toast.success(`Call saved. Next: ${formatFollowUp(at)}`);
      } else if (call) {
        const result = await addCrmNote({ leadId, kind: "CALL", body: text || (callOutcomeLabel(outcome) ?? "Call"), callOutcome: outcome });
        if (!result.success) return void toast.error(result.error);
        toast.success(callOutcomeReachedCustomer(outcome) ? "Call logged" : "Call attempt logged");
      } else {
        const result = await addCrmNote({ leadId, kind: "NOTE", body: text });
        if (!result.success) return void toast.error(result.error);
        toast.success("Note saved");
      }
      setBody("");
      setOutcome("");
      setAt(null);
      window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
      if (then === "next" && nextHref) router.push(nextHref);
      else router.refresh();
    } catch {
      toast.error("That could not be saved. Check your connection and try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <section ref={root} id="lead-desk-composer" className="surface-glass scroll-mt-24 rounded-[22px] border border-border p-4 sm:p-5" aria-label="Log a call or note">
      <div className="flex items-center justify-between gap-3 border-b border-border">
        <div role="tablist" aria-label="What to record" className="flex gap-5">
          {(
            [
              ["call", "Log call", Phone],
              ["note", "Add note", NotebookPen],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              onClick={() => setMode(key)}
              className={cn(
                "-mb-px inline-flex items-center gap-2 border-b-2 pb-2.5 text-copy font-medium transition-colors",
                mode === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <span className="pb-2.5 text-detail text-muted-foreground">{call ? "Kept on the lead" : "Internal note"}</span>
      </div>

      {call && (
        <div role="group" aria-label="What happened on the call" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CALL_OUTCOMES.map((o) => {
            const Icon = OUTCOME_ICON[o.value];
            const on = outcome === o.value;
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() => setOutcome(on ? "" : o.value)}
                className={cn(
                  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border px-2 text-body font-medium transition-colors",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
                )}
              >
                <Icon className={cn("size-4 shrink-0", !on && (o.reached ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"))} aria-hidden />
                <span className="truncate">{o.label}</span>
              </button>
            );
          })}
        </div>
      )}

      <Textarea
        ref={box}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={4}
        maxLength={5000}
        className="mt-3"
        aria-label={call ? "What was said on the call" : "Note"}
        placeholder={call ? `What did ${firstName} say? Capture the key details.` : "Add a note for the team. Notes stay on the lead."}
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {needsWhen ? (
          <Popover
            open={whenOpen}
            onOpenChange={(next) => {
              if (next) setOpenedAt(new Date());
              setWhenOpen(next);
            }}
          >
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className={cn("h-9 px-2", at ? "text-foreground" : "text-primary")}>
                <CalendarClock className="size-4" aria-hidden />
                {at ? `Next follow-up: ${formatFollowUp(at)}` : "Next follow-up"}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 space-y-3">
              <NextStepPicker key={openedAt.getTime()} now={openedAt} onPick={setAt} />
              <Button className="h-10 w-full" disabled={!at} onClick={() => setWhenOpen(false)}>
                {at ? `Use ${formatFollowUp(at)}` : "Pick a time"}
              </Button>
            </PopoverContent>
          </Popover>
        ) : (
          <span className="text-detail text-muted-foreground">
            {call ? "This lead is closed: the call is kept as a note." : "The follow-up time is not changed by a note."}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button className="h-10" disabled={!ready || !!saving} onClick={() => void save("stay")}>
            {saving === "stay" && <Loader2 className="size-4 animate-spin" />}
            {call ? "Save call" : "Save note"}
          </Button>
          {nextHref && (
            <Button variant="outline" className="h-10" disabled={!ready || !!saving} onClick={() => void save("next")}>
              {saving === "next" && <Loader2 className="size-4 animate-spin" />}
              Save &amp; next
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <p className="mt-1.5 min-h-4 text-detail text-muted-foreground" aria-live="polite">
        {missing ?? (moves ? `Status will change to ${leadStatusLabel(moves)}.` : "")}
      </p>
    </section>
  );
}
