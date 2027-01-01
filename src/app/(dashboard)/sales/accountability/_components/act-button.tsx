"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { actOnMissedFollowUp, fillMissingValues } from "@/actions/sales-accountability.actions";
import { Choice } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { LEADER_ACTIONS, NOTE_MAX } from "@/lib/sales-ops/rules";

/** "Record action" on a missed follow-up: what was done, and a line about it. */
export function ActButton({ itemId, customer, again }: { itemId: string; customer: string; again?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [kind, setKind] = React.useState("");
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  async function save() {
    setSaving(true);
    try {
      const r = await actOnMissedFollowUp(itemId, { kind, note });
      if (!r.success) return void toast.error(r.error);
      toast.success("Action recorded");
      setOpen(false);
      setKind("");
      setNote("");
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button size="sm" variant={again ? "outline" : "default"} className="h-10 md:h-8" onClick={() => setOpen(true)} aria-label={`Record action for ${customer}`}>
        {again ? "Add more" : "Record action"}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>What did you do?</DialogTitle>
            <DialogDescription>{customer}: the follow-up was missed.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div role="group" aria-label="What you did" className="grid gap-2">
              {LEADER_ACTIONS.map((a) => (
                <Choice key={a.value} on={kind === a.value} onClick={() => setKind(a.value)}>
                  {a.label}
                </Choice>
              ))}
            </div>
            <Textarea rows={3} maxLength={NOTE_MAX} aria-label="What happened" placeholder="What happened, and what is next?" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button className="h-11 w-full" disabled={!kind || note.trim().length < 3 || saving} onClick={() => void save()}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Fill the empty expected values from each lead's own quotation. */
export function FillValuesButton({ n }: { n: number }) {
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);
  async function go() {
    setSaving(true);
    try {
      const r = await fillMissingValues();
      if (!r.success) return void toast.error(r.error);
      toast.success(`Filled ${r.data.filled} from their quotations`);
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Button size="sm" variant="outline" disabled={saving} onClick={() => void go()}>
      {saving && <Loader2 className="size-4 animate-spin" />}
      Fill {n} from quotations
    </Button>
  );
}
