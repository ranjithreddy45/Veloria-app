"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { appendEodCorrection, submitEod } from "@/actions/hr-ops-eod.actions";

/**
 * The daily report form (spec 7). The CRM fills in the day; the person adds
 * only what it can't know. What is required comes first; the rest sits under
 * "More". Field names are unchanged: explanation = what's pending and why,
 * supportNeeded = blockers, otherWork = anything else I did.
 */
export function EodSubmitForm({ dayKey, explanationRequired, late }: { dayKey: string; explanationRequired: boolean; late: boolean }) {
  const router = useRouter();
  const [f, setF] = React.useState({ explanation: "", supportNeeded: "", otherWork: "" });
  const [busy, setBusy] = React.useState(false);

  const pending = (
    <div className="space-y-1">
      <Label htmlFor="eod-pending">What&apos;s still pending, and why{explanationRequired ? " (needed)" : ""}</Label>
      {explanationRequired && <p className="text-detail text-muted-foreground">Some of today&apos;s work is overdue, missed or still open. A line or two is enough.</p>}
      <Textarea id="eod-pending" rows={3} value={f.explanation} onChange={(e) => setF({ ...f, explanation: e.target.value })} placeholder="e.g. PF return waiting on the bank statement, will file tomorrow" />
    </div>
  );
  const blockers = (
    <div className="space-y-1">
      <Label htmlFor="eod-blockers">Any blockers? What do you need from management</Label>
      <Textarea id="eod-blockers" rows={2} value={f.supportNeeded} onChange={(e) => setF({ ...f, supportNeeded: e.target.value })} />
    </div>
  );
  const other = (
    <div className="space-y-1">
      <Label htmlFor="eod-other">What else you did that the CRM doesn&apos;t show</Label>
      <Textarea id="eod-other" rows={2} value={f.otherWork} onChange={(e) => setF({ ...f, otherWork: e.target.value })} />
    </div>
  );

  return (
    <div className="space-y-4">
      {explanationRequired && pending}
      <details className="group rounded-lg border">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-body font-medium">
          <span>More: {explanationRequired ? "blockers and other work" : "anything pending, blockers, other work"} (optional)</span>
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-3 border-t p-3">
          {!explanationRequired && pending}
          {blockers}
          {other}
        </div>
      </details>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <Button disabled={busy} className="gap-1.5" onClick={async () => {
          setBusy(true);
          const r = await submitEod(dayKey, f);
          setBusy(false);
          if (!r.success) { toast.error(r.error); return; }
          toast.success(r.data.late ? "Sent — after the deadline, so it's marked late." : "Daily report sent. Thank you!");
          router.refresh();
        }}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send daily report</Button>
        <span className="text-detail text-muted-foreground">{late ? "The deadline has passed, so it will be marked late. " : ""}Once sent it can&apos;t be edited, only corrected with a note.</span>
      </div>
    </div>
  );
}

export function EodCorrectionForm({ reportId }: { reportId: string }) {
  const router = useRouter();
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="space-y-2">
      <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a correction (kept beside the report, which stays unchanged)" aria-label="Correction" />
      <Button size="sm" variant="outline" disabled={busy || note.trim().length < 3} onClick={async () => {
        setBusy(true);
        const r = await appendEodCorrection(reportId, note);
        setBusy(false);
        if (!r.success) { toast.error(r.error); return; }
        toast.success("Correction added.");
        setNote("");
        router.refresh();
      }}>Add correction</Button>
    </div>
  );
}
