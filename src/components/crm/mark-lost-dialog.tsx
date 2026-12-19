"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";

import { Choice } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { LOST_NOTE_MAX, LOST_REASONS, type LostReason } from "@/lib/crm/lost-reasons";

export interface LostAnswer {
  lostReason: string;
  lostNote?: string;
}

/**
 * The one way a person closes a lead as Lost: a reason from the fixed list, and
 * a note if they want. Saving is the caller's job, because the leads list, the
 * lead page, the pipeline, WhatsApp and the bulk bar each save differently.
 */
export function MarkLostDialog({
  open,
  onOpenChange,
  who,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Asha Rao" or "3 leads". */
  who: string;
  /** Resolves true when saved; the dialog then closes. */
  onSave: (answer: LostAnswer) => Promise<boolean>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        {open && <LostForm who={who} onSave={onSave} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function LostForm({ who, onSave, onDone }: { who: string; onSave: (a: LostAnswer) => Promise<boolean>; onDone: () => void }) {
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  async function save() {
    if (!reason) return;
    setSaving(true);
    try {
      if (await onSave({ lostReason: reason, lostNote: note.trim() || undefined })) onDone();
    } finally {
      setSaving(false);
    }
  }

  const group = (label: string, items: readonly LostReason[]) => (
    <div className="space-y-2">
      <p className="text-detail font-semibold">{label}</p>
      <div role="group" aria-label={label} className="grid grid-cols-2 gap-2">
        {items.map((r) => (
          <Choice key={r.value} on={reason === r.value} onClick={() => setReason(r.value)} wrap>
            {r.label}
          </Choice>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>Why is this being closed?</DialogTitle>
        <DialogDescription>{who} will be marked Lost.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        {group("A real enquiry we lost", LOST_REASONS.filter((r) => !r.junk))}
        {group("Junk: never a real enquiry", LOST_REASONS.filter((r) => r.junk))}
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={LOST_NOTE_MAX} aria-label="Note" placeholder="Note (optional)" />
        <Button className="h-11 w-full" disabled={!reason || saving} onClick={() => void save()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          {reason ? "Mark Lost" : "Pick a reason first"}
        </Button>
      </div>
    </>
  );
}
