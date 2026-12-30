"use client";

// The small working parts of the desk's first screen: move the follow-up,
// act on the next step, and the call / WhatsApp / copy buttons by the name.

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarClock, Check, Copy, Loader2, MessageCircle, PhoneCall } from "lucide-react";
import { toast } from "sonner";

import { updateLead } from "@/actions/lead.actions";
import { NextStepPicker } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { rejumpIfSameHash } from "@/app/(dashboard)/projects/_components/workflow-stepper";
import { nextStepError, whatsAppLink } from "@/lib/crm/after-call";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import type { NextLeadAction } from "@/lib/sales/lead-journey";
import { DESK_COMPOSE_EVENT } from "./desk-composer";

/** Move the follow-up. Saves the way the lead page's own date field does. */
export function DeskReschedule({ leadId, has }: { leadId: string; has: boolean }) {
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
      const result = await updateLead(leadId, { followUpDate: at });
      if (!result.success) return void toast.error(result.error);
      toast.success(`Follow-up set: ${formatFollowUp(at)}`);
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("The follow-up could not be saved. Check your connection and try again.");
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
          <CalendarClock className="size-4" aria-hidden />
          {has ? "Reschedule" : "Set a time"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <NextStepPicker key={openedAt.getTime()} now={openedAt} onPick={setAt} />
        <Button className="h-10 w-full" disabled={!at || saving} onClick={() => void save()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          {at ? `Save: ${formatFollowUp(at)}` : "Pick a time"}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** The next step's one button. A "#step-N" target opens the Booking tab and that step. */
export function DeskNextCta({ action }: { action: NextLeadAction }) {
  const cta = action.cta;
  if (!cta) return null;

  function onClick() {
    if (!cta) return;
    if (cta.href.startsWith("#")) rejumpIfSameHash(cta.href);
    const field = action.focusField;
    if (field) window.setTimeout(() => window.dispatchEvent(new CustomEvent("lead:focus-field", { detail: field })), 450);
  }

  const variant = action.tone === "destructive" ? "destructive" : action.tone === "primary" ? "default" : "outline";
  return (
    <Button variant={variant} asChild className="h-10 shrink-0">
      {cta.href.startsWith("#") ? (
        <a href={cta.href} onClick={onClick}>
          {cta.text}
          <ArrowRight className="size-4" aria-hidden />
        </a>
      ) : (
        <Link href={cta.href} onClick={onClick}>
          {cta.text}
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      )}
    </Button>
  );
}

/** Call from your own phone, then say how it went. The app places no call itself. */
export function DeskCallButtons({ phone, canLog }: { phone: string | null; canLog: boolean }) {
  const wa = whatsAppLink(phone);
  const logCall = () => window.dispatchEvent(new CustomEvent(DESK_COMPOSE_EVENT, { detail: "call" }));
  return (
    <>
      {phone ? (
        <Button
          asChild
          size="sm"
          variant="outline"
          className="h-10 border-primary/25 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary pointer-coarse:min-h-11 sm:h-8"
        >
          <a href={`tel:${phone}`} onClick={canLog ? logCall : undefined} title="Dials from this device. Then log how the call went.">
            <PhoneCall className="size-4" aria-hidden />
            Call
          </a>
        </Button>
      ) : null}
      {wa ? (
        <Button asChild size="sm" variant="outline" className="h-10 pointer-coarse:min-h-11 sm:h-8">
          <a href={wa} target="_blank" rel="noopener noreferrer" title="Opens WhatsApp on your own phone or computer. The app does not send or record the message.">
            <MessageCircle className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
            WhatsApp
          </a>
        </Button>
      ) : null}
    </>
  );
}

export function CopyPhone({ phone }: { phone: string }) {
  const [done, setDone] = React.useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(phone);
      setDone(true);
      window.setTimeout(() => setDone(false), 1600);
    } catch {
      toast.error("Could not copy the number.");
    }
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      aria-label={done ? "Number copied" : "Copy the phone number"}
      title={done ? "Copied" : "Copy number"}
    >
      {done ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
}
