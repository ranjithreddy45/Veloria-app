"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { deleteAsksForReason } from "@/actions/sales-accountability.actions";
import { Choice } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { DELETE_REASONS, NOTE_MAX } from "@/lib/sales-ops/rules";

export interface DeleteWhy {
  reason: string;
  note?: string;
}

/**
 * The one way to delete leads by hand, for one or many. Asks why while the
 * sales_accountability switch is on; a plain "are you sure" while it is off.
 */
export function DeleteLeadsDialog({
  open,
  onOpenChange,
  what,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The lead's title, or "3 leads". */
  what: string;
  /** Resolves true when deleted; the dialog then closes. */
  onDelete: (why?: DeleteWhy) => Promise<boolean>;
}) {
  const [saving, setSaving] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        {open && <Form what={what} saving={saving} setSaving={setSaving} onDelete={onDelete} close={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ what, saving, setSaving, onDelete, close }: { what: string; saving: boolean; setSaving: (s: boolean) => void; onDelete: (why?: DeleteWhy) => Promise<boolean>; close: () => void }) {
  const [asks, setAsks] = React.useState<boolean | null>(null);
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");

  React.useEffect(() => {
    let live = true;
    // Could not find out: ask. A reason nobody needed does no harm.
    deleteAsksForReason().catch(() => true).then((a) => live && setAsks(a));
    return () => {
      live = false;
    };
  }, []);

  const ready = asks === false || (asks === true && !!reason && (reason !== "OTHER" || note.trim().length >= 3));

  async function go() {
    setSaving(true);
    try {
      if (await onDelete(asks ? { reason, note: note.trim() || undefined } : undefined)) close();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{asks ? "Why delete?" : "Delete"}</DialogTitle>
        <DialogDescription>
          {what} will move to Trash.{asks && " The Head of Sales reviews every deleted lead."}
        </DialogDescription>
      </DialogHeader>
      {asks && (
        <div className="space-y-3">
          <div role="group" aria-label="Reason" className="grid grid-cols-2 gap-2">
            {DELETE_REASONS.map((r) => (
              <Choice key={r.value} on={reason === r.value} onClick={() => setReason(r.value)} wrap>
                {r.label}
              </Choice>
            ))}
          </div>
          <Textarea rows={2} maxLength={NOTE_MAX} aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "OTHER" ? "What happened? *" : "Note (optional)"} />
        </div>
      )}
      <DialogFooter>
        <Button variant="outline" disabled={saving} onClick={close}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={!ready || saving} onClick={() => void go()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          Delete
        </Button>
      </DialogFooter>
    </>
  );
}
