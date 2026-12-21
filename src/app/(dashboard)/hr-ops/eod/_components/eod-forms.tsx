"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { appendEodCorrection, submitEod } from "@/actions/hr-ops-eod.actions";

/** HR adds only what the system can't know (spec 7): explanations, support needed, anything else. */
export function EodSubmitForm({ dayKey, explanationRequired, late }: { dayKey: string; explanationRequired: boolean; late: boolean }) {
  const router = useRouter();
  const [f, setF] = React.useState({ explanation: "", supportNeeded: "", otherWork: "" });
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label>Explanations{explanationRequired ? " (required — some items are overdue, missed or open)" : ""}</Label>
        <Textarea rows={3} value={f.explanation} onChange={(e) => setF({ ...f, explanation: e.target.value })} placeholder="Why anything above is late, missed or still open" />
      </div>
      <div className="space-y-1">
        <Label>Support needed from management</Label>
        <Textarea rows={2} value={f.supportNeeded} onChange={(e) => setF({ ...f, supportNeeded: e.target.value })} />
      </div>
      <div className="space-y-1">
        <Label>Other work the CRM doesn&apos;t show</Label>
        <Textarea rows={2} value={f.otherWork} onChange={(e) => setF({ ...f, otherWork: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} className="gap-1.5" onClick={async () => {
          setBusy(true);
          const r = await submitEod(dayKey, f);
          setBusy(false);
          if (!r.success) { toast.error(r.error); return; }
          toast.success(r.data.late ? "Submitted — after the deadline, so it's marked late." : "Submitted.");
          router.refresh();
        }}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />} Submit and lock</Button>
        <span className="text-detail text-muted-foreground">{late ? "The deadline has passed; it will be marked late. " : ""}Once submitted it can&apos;t be edited — only corrected with a note.</span>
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
