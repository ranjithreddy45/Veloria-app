"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { setWonUnpaidReason } from "@/actions/lead.actions";
import { UnpaidFields } from "@/components/crm/unpaid-fields";
import { Button } from "@/components/ui/button";
import { formatIstDay } from "@/lib/home/ist";
import { reasonLabel, UNPAID_REASONS, type UnpaidAnswer } from "@/lib/sales-ops/rules";
import { cn } from "@/lib/utils";

interface Unpaid {
  needed: boolean;
  reason: string | null;
  note: string | null;
  expectedAt: Date | null;
  byName: string | null;
}

/** A Won lead with no payment recorded: the reason given, or a request for one. */
export function WonUnpaidCard({ leadId, unpaid, canAnswer }: { leadId: string; unpaid: Unpaid; canAnswer: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [answer, setAnswer] = React.useState<UnpaidAnswer>({ reason: "" });
  const [saving, setSaving] = React.useState(false);

  async function save() {
    setSaving(true);
    try {
      const r = await setWonUnpaidReason(leadId, answer);
      if (!r.success) return void toast.error(r.error);
      toast.success("Reason saved");
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const given = unpaid.reason && `${reasonLabel(UNPAID_REASONS, unpaid.reason)}${unpaid.expectedAt ? `, ${formatIstDay(unpaid.expectedAt)}` : ""}${unpaid.byName ? `. Said by ${unpaid.byName}` : ""}.`;
  return (
    <section aria-label="No payment yet" className={cn("rounded-xl border px-4 py-3", unpaid.needed ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/40")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 text-body">
          <p className="font-semibold">Won, but no payment is recorded</p>
          <p className="text-muted-foreground">
            {given || "Record the payment, or say why there is none yet."}
            {given && unpaid.needed && " That time has passed: update it."}
          </p>
          {unpaid.note && <p className="break-words text-muted-foreground">{unpaid.note}</p>}
        </div>
        {canAnswer && !open && (
          <Button variant={unpaid.needed ? "default" : "outline"} size="sm" onClick={() => setOpen(true)}>
            {unpaid.reason ? "Update reason" : "Give a reason"}
          </Button>
        )}
      </div>
      {open && (
        <div className="mt-3 max-w-md space-y-3">
          <UnpaidFields value={answer} onChange={setAnswer} />
          <div className="flex gap-2">
            <Button disabled={!answer.reason || saving} onClick={() => void save()}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save reason
            </Button>
            <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
