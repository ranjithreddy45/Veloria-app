"use client";

// ============================================================
// "This is correct": asks why (at least 10 characters), then stops the daily
// reminder for this one item. Managers see the reason. The server action
// decides who may do it; this button only collects the reason.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCheck, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { dismissFixItem } from "@/actions/fix-list.actions";
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from "@/lib/fix-list/access";

export function MarkCorrectButton({ itemId, label }: { itemId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const fieldId = React.useId();

  const length = reason.replace(/\s+/g, " ").trim().length;
  const enough = length >= MIN_REASON_LENGTH;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!enough || busy) return;
    setBusy(true);
    try {
      const res = await dismissFixItem(itemId, reason);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Marked as correct. No more reminders for this one.");
      setOpen(false);
      setReason("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CheckCheck />
        This is correct
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (!busy) setOpen(o);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>This is correct</DialogTitle>
              <DialogDescription>
                Tell us why nothing needs fixing. The reminders for this item stop, and your manager can read your reason.
              </DialogDescription>
            </DialogHeader>
            <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-detail text-foreground/80">{label}</p>
            <div className="grid gap-1.5">
              <Label htmlFor={fieldId}>Reason</Label>
              <Textarea
                id={fieldId}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={MAX_REASON_LENGTH}
                rows={3}
                placeholder="For example: the customer paid in cash, the receipt is with Finance."
                autoFocus
              />
              <p className={enough ? "text-meta text-muted-foreground" : "text-meta text-warning"}>
                {enough ? "Thanks." : `At least ${MIN_REASON_LENGTH} characters (${length} so far).`}
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={!enough || busy}>
                {busy && <Loader2 className="animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
