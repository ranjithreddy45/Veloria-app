"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { updateLeadStatus, type LeadStatusDetails } from "@/actions/lead.actions";
import { MarkLostDialog } from "@/components/crm/mark-lost-dialog";
import { MarkWonDialog } from "@/components/crm/mark-won-dialog";
import { NextStepPicker } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { effectiveDue, formatFollowUp } from "@/lib/crm/follow-up-time";

type LeadStatus = Parameters<typeof updateLeadStatus>[1];

/**
 * Changing a lead's status from a picker, the same way everywhere:
 *   Won   asks for the booking value
 *   Lost  asks why
 *   open  asks when to follow up, but only when nothing is planned
 * and everything else just saves. The new status shows at once; if the server
 * refuses it, the old one comes back with the reason.
 */
export function useLeadStatusChange({
  leadId,
  status,
  followUpDate,
  who,
  labelOf,
  onSaved,
}: {
  leadId: string;
  status: string;
  followUpDate: string | Date | null | undefined;
  who: string;
  labelOf: (status: string) => string;
  onSaved: () => void;
}) {
  const [ask, setAsk] = React.useState<"WON" | "LOST" | { next: LeadStatus; now: Date } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [hoped, setHoped] = React.useState<string | null>(null);
  // Whatever the server last said wins over what we hoped for.
  const [known, setKnown] = React.useState(status);
  if (known !== status) {
    setKnown(status);
    setHoped(null);
  }
  const shown = hoped ?? status;

  async function save(next: LeadStatus, details?: LeadStatusDetails): Promise<boolean> {
    setHoped(next);
    setSaving(true);
    try {
      const result = await updateLeadStatus(leadId, next, undefined, "lead_page", details);
      if (!result.success) {
        setHoped(null);
        toast.error(result.error);
        return false;
      }
      const due = result.data.followUpDate;
      const open = next !== "LOST" && next !== "WON";
      toast.success(`Status changed to ${labelOf(next)}`, open && due && !followUpDate ? { description: `Next follow-up: ${formatFollowUp(due)}` } : undefined);
      onSaved();
      return true;
    } catch {
      setHoped(null);
      toast.error("The status could not be changed. Check your connection and try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  function change(value: string) {
    const next = value as LeadStatus;
    if (next === shown) return;
    if (next === "WON" || next === "LOST") return setAsk(next);
    const now = new Date();
    const planned = !!followUpDate && effectiveDue(new Date(followUpDate)) > now;
    if (next !== "NEW" && !planned) return setAsk({ next, now });
    void save(next);
  }

  const close = (open: boolean) => !open && setAsk(null);
  const dialogs = (
    <>
      {ask === "WON" && <MarkWonDialog leadId={leadId} open onOpenChange={close} onWon={onSaved} />}
      <MarkLostDialog open={ask === "LOST"} onOpenChange={close} who={who} onSave={(answer) => save("LOST", answer)} />
      <Dialog open={typeof ask === "object" && ask !== null} onOpenChange={close}>
        <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
          {typeof ask === "object" && ask !== null && (
            <NextStepForm
              who={who}
              label={labelOf(ask.next)}
              now={ask.now}
              onSave={async (at) => {
                if (await save(ask.next, { nextAt: at.toISOString() })) setAsk(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );

  return { shown, saving, change, dialogs };
}

function NextStepForm({ who, label, now, onSave }: { who: string; label: string; now: Date; onSave: (at: Date) => Promise<void> }) {
  const [at, setAt] = React.useState<Date | null>(null);
  const [saving, setSaving] = React.useState(false);
  return (
    <>
      <DialogHeader>
        <DialogTitle>When is the next follow-up?</DialogTitle>
        <DialogDescription>
          {who} moves to {label}. Nothing is planned for this lead yet.
        </DialogDescription>
      </DialogHeader>
      <NextStepPicker now={now} onPick={setAt} />
      <Button
        className="h-11 w-full"
        disabled={!at || saving}
        onClick={async () => {
          if (!at) return;
          setSaving(true);
          try {
            await onSave(at);
          } finally {
            setSaving(false);
          }
        }}
      >
        {saving && <Loader2 className="size-4 animate-spin" />}
        {at ? "Save" : "Pick a time first"}
      </Button>
    </>
  );
}
