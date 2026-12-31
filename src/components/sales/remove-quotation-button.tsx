"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { getQuoteRemovalCheck, removeSalesQuotation } from "@/actions/quote-removal.actions";
import { Choice } from "@/components/crm/next-step-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { NOTE_MAX } from "@/lib/sales-ops/rules";
import { REMOVE_QUOTE_REASONS, type QuoteRemovalCheck } from "@/lib/sales/quote-removal";
import { formatINR } from "@/lib/utils";

/** Take a wrong quotation off. Show it only to someone with quotes:delete (Finance and admins). */
export function RemoveQuotationButton({ id, quoteNumber, compact, goTo }: {
  id: string;
  quoteNumber: string;
  /** Icon only, for a list row. */
  compact?: boolean;
  /** Where to go afterwards; stays on the page when left out. */
  goTo?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  return (
    <>
      {compact ? (
        <Button size="icon" variant="ghost" className="size-9 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${quoteNumber}`} title="Remove quotation" onClick={() => setOpen(true)}>
          <Trash2 className="size-4" />
        </Button>
      ) : (
        <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
          <Trash2 className="h-4 w-4" /> Remove
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          {open && <Form id={id} quoteNumber={quoteNumber} goTo={goTo} saving={saving} setSaving={setSaving} close={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Form({ id, quoteNumber, goTo, saving, setSaving, close }: { id: string; quoteNumber: string; goTo?: string; saving: boolean; setSaving: (s: boolean) => void; close: () => void }) {
  const router = useRouter();
  const [check, setCheck] = React.useState<QuoteRemovalCheck | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");

  React.useEffect(() => {
    let live = true;
    getQuoteRemovalCheck(id)
      .then((r) => live && (r.success ? setCheck(r.data) : setFailed(r.error)))
      .catch(() => live && setFailed("This could not be checked. Refresh the page and try again."));
    return () => {
      live = false;
    };
  }, [id]);

  const blocked = failed ? [failed] : (check?.blockers ?? []);
  const invoices = check?.invoices ?? [];
  const ready = !!check && blocked.length === 0 && !!reason && (reason !== "OTHER" || note.trim().length >= 3);

  async function go() {
    setSaving(true);
    try {
      const r = await removeSalesQuotation({ id, reason, note: note.trim() || undefined, cancelInvoices: invoices.map((i) => i.invoiceNumber) });
      if (!r.success) return void toast.error(r.error, { duration: 8000 });
      toast.success(`${r.data.quoteNumber} removed`, { description: "It is kept under Quotations, Removed quotations." });
      close();
      if (goTo) router.push(goTo);
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Remove {quoteNumber}?</DialogTitle>
        <DialogDescription>
          {!check && !failed
            ? "Checking invoices, payments and bookings…"
            : blocked.length > 0
              ? "This quotation can't be removed."
              : !check?.isLive
                ? "It leaves the lead and every total. You can put it back later."
                : check.nextLive
                  ? `It leaves the lead and every total, and ${check.nextLive} becomes the live quotation. You can put it back later.`
                  : "It leaves the lead and every total, and no quotation is left on the lead. You can put it back later."}
        </DialogDescription>
      </DialogHeader>
      {!check && !failed && <Loader2 className="mx-auto my-4 size-5 animate-spin text-muted-foreground" />}
      {blocked.length > 0 && (
        <ul className="space-y-2 text-body">
          {blocked.map((b) => (
            <li key={b} className="rounded-xl bg-muted px-3 py-2">{b}</li>
          ))}
        </ul>
      )}
      {check && blocked.length === 0 && (
        <div className="space-y-3">
          {invoices.map((i) => (
            <p key={i.invoiceNumber} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-body text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-300">
              Invoice <strong>{i.invoiceNumber}</strong> for <strong className="numeric">{formatINR(i.total)}</strong> will be cancelled too. Nothing has been paid on it. Putting the quotation back does not bring the invoice back.
            </p>
          ))}
          <div role="group" aria-label="Reason" className="grid grid-cols-2 gap-2">
            {REMOVE_QUOTE_REASONS.map((r) => (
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
          {blocked.length > 0 ? "Close" : "Cancel"}
        </Button>
        {blocked.length === 0 && (
          <Button variant="destructive" disabled={!ready || saving} onClick={() => void go()}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {invoices.length > 0 ? "Remove and cancel invoice" : "Remove"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
