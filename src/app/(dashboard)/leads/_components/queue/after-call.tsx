"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { saveAfterCall } from "@/actions/lead-queue.actions";
import { Choice, NextStepPicker } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { nextStepError, statusAfterCall } from "@/lib/crm/after-call";
import { CALL_OUTCOMES } from "@/lib/crm/call-outcome";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { statusLabel } from "./labels";

export interface CalledLead {
  id: string;
  name: string;
  status: string;
}

const AfterCallContext = React.createContext<((lead: CalledLead) => void) | null>(null);

/** Opens the after-call form. Null where the form isn't offered. */
export function useAfterCall() {
  return React.useContext(AfterCallContext);
}

/** Holds the form above the list, so a refresh that moves the row can't close it mid-call. */
export function AfterCallProvider({ children }: { children: React.ReactNode }) {
  const [lead, setLead] = React.useState<CalledLead | null>(null);
  return (
    <AfterCallContext.Provider value={setLead}>
      {children}
      <Dialog open={!!lead} onOpenChange={(open) => !open && setLead(null)}>
        <DialogContent className="sm:max-w-md">{lead && <AfterCallForm key={lead.id} lead={lead} onDone={() => setLead(null)} />}</DialogContent>
      </Dialog>
    </AfterCallContext.Provider>
  );
}

function AfterCallForm({ lead, onDone }: { lead: CalledLead; onDone: () => void }) {
  const router = useRouter();
  const [openedAt] = React.useState(() => new Date());
  const [outcome, setOutcome] = React.useState("");
  const [at, setAt] = React.useState<Date | null>(null);
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const moves = outcome ? statusAfterCall(lead.status, outcome) : null;

  async function save() {
    if (!outcome || !at) return;
    const wrong = nextStepError(at, new Date());
    if (wrong) return void toast.error(wrong);
    setSaving(true);
    try {
      const result = await saveAfterCall({ leadId: lead.id, outcome, nextAt: at.toISOString(), note });
      if (!result.success) return void toast.error(result.error);
      if (result.data.warning) toast.warning("Call saved", { description: result.data.warning });
      else toast.success(`Call saved. Next: ${formatFollowUp(at)}`);
      onDone();
      router.refresh();
    } catch {
      toast.error("The call could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>How did the call go?</DialogTitle>
        <DialogDescription>{lead.name}. Didn&apos;t call? Just close this.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div role="group" aria-label="What happened" className="grid grid-cols-2 gap-2">
          {CALL_OUTCOMES.map((o) => (
            <Choice key={o.value} on={outcome === o.value} onClick={() => setOutcome(o.value)}>
              {o.label}
            </Choice>
          ))}
        </div>
        <NextStepPicker now={openedAt} onPick={setAt} />
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={5000} aria-label="Note" placeholder="Note (optional)" />
        <Button className="h-11 w-full" disabled={!outcome || !at || saving} onClick={() => void save()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          Save
        </Button>
        <p className="min-h-4 text-detail text-muted-foreground" aria-live="polite">
          {!outcome ? "Pick what happened, then when to follow up." : moves ? `Status will change to ${statusLabel(moves)}.` : ""}
        </p>
      </div>
    </>
  );
}
