"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { saveAfterCall } from "@/actions/lead-queue.actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { nextStepChoices, nextStepError, statusAfterCall } from "@/lib/crm/after-call";
import { CALL_OUTCOMES } from "@/lib/crm/call-outcome";
import { DEFAULT_FOLLOW_UP_TIME, FOLLOW_UP_TIME_SLOTS, formatFollowUp, istAt, istDateKeyOf, parseSlot } from "@/lib/crm/follow-up-time";
import { cn } from "@/lib/utils";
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

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "min-h-11 whitespace-nowrap rounded-xl border px-1 text-body font-medium transition-colors",
        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function AfterCallForm({ lead, onDone }: { lead: CalledLead; onDone: () => void }) {
  const router = useRouter();
  const [openedAt] = React.useState(() => new Date());
  const choices = nextStepChoices(openedAt);
  const [outcome, setOutcome] = React.useState("");
  const [pick, setPick] = React.useState<number | "other" | null>(null);
  const [day, setDay] = React.useState("");
  const [time, setTime] = React.useState(DEFAULT_FOLLOW_UP_TIME);
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const slot = parseSlot(time);
  const at = pick === null ? null : pick === "other" ? (day && slot ? istAt(day, slot.hour, slot.minute) : null) : choices[pick].at;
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
        <div className="space-y-2">
          <p className="text-detail font-semibold">Follow up next</p>
          <div role="group" aria-label="Follow up next" className="grid grid-cols-2 gap-2">
            {choices.map((c, i) => (
              <Choice key={c.label} on={pick === i} onClick={() => setPick(i)}>
                {c.label}
              </Choice>
            ))}
            <Choice on={pick === "other"} onClick={() => setPick("other")}>
              Another time
            </Choice>
          </div>
          {pick === "other" && (
            <div className="grid grid-cols-2 gap-2">
              <Input type="date" value={day} min={istDateKeyOf(openedAt)} onChange={(e) => setDay(e.target.value)} aria-label="Follow-up date" />
              <Select value={time} onValueChange={setTime}>
                <SelectTrigger aria-label="Follow-up time" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FOLLOW_UP_TIME_SLOTS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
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
