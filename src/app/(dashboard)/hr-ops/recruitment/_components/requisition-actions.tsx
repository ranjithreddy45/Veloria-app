"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { changeRequisitionState, decideRequisition, explainDelay, setRequisitionStep } from "@/actions/hr-ops-recruitment.actions";

type Ask = { title: string; description: string; minLength: number; run: (text: string) => Promise<{ success: boolean; error?: string }>; done: string };

/** A button that asks for a reason (or a note) in a dialog before running the action. */
function ReasonButton({ label, variant = "outline", ask }: { label: string; variant?: "outline" | "default" | "destructive"; ask: Ask }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  async function go() {
    setBusy(true);
    const r = await ask.run(text);
    setBusy(false);
    if (!r.success) { toast.error(r.error ?? "Not saved."); return; }
    toast.success(ask.done);
    setOpen(false);
    setText("");
    router.refresh();
  }
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{ask.title}</DialogTitle><DialogDescription>{ask.description}</DialogDescription></DialogHeader>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={busy || text.trim().length < ask.minLength} onClick={go}>{busy && <Loader2 className="size-4 animate-spin" />} Confirm</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ActButton({ label, run, done, variant = "outline" }: { label: string; run: () => Promise<{ success: boolean; error?: string }>; done: string; variant?: "outline" | "default" }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" variant={variant} disabled={busy} onClick={async () => {
      setBusy(true);
      const r = await run();
      setBusy(false);
      if (!r.success) { toast.error(r.error ?? "Not saved."); return; }
      toast.success(done);
      router.refresh();
    }}>{busy && <Loader2 className="size-4 animate-spin" />} {label}</Button>
  );
}

export function RequisitionActions(p: { id: string; status: string; canWork: boolean; isManagement: boolean; canDecide: boolean; jdFinalised: boolean; published: boolean }) {
  const running = ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"].includes(p.status);
  return (
    <div className="flex flex-wrap gap-2">
      {p.status === "RAISED" && p.canDecide && (
        <>
          <ReasonButton label="Approve" variant="default" ask={{ title: "Approve the hiring request", description: "The band's hiring deadlines start now (a new venue launch counts from its signing date). Add a note if you want.", minLength: 0, done: "Approved — the hiring deadlines have started.", run: (t) => decideRequisition({ id: p.id, decision: "APPROVE", note: t }) }} />
          <ReasonButton label="Decline" variant="destructive" ask={{ title: "Decline the hiring request", description: "Give the reason — it is recorded and shown to the person who raised it.", minLength: 5, done: "Declined.", run: (t) => decideRequisition({ id: p.id, decision: "DECLINE", note: t }) }} />
        </>
      )}
      {running && p.canWork && !p.jdFinalised && <ActButton label="JD finalised" done="JD marked finalised." run={() => setRequisitionStep({ id: p.id, step: "JD_FINALISED" })} />}
      {running && p.canWork && p.jdFinalised && !p.published && <ActButton label="Published" done="Marked published." run={() => setRequisitionStep({ id: p.id, step: "PUBLISHED" })} />}
      {running && p.isManagement && <ReasonButton label="Put on hold" ask={{ title: "Put the hiring request on hold", description: "The hiring deadlines pause while it is on hold and move by the time held when it resumes.", minLength: 5, done: "On hold.", run: (t) => changeRequisitionState({ id: p.id, action: "HOLD", reason: t }) }} />}
      {p.status === "ON_HOLD" && p.isManagement && <ActButton label="Resume" done="Resumed — deadlines moved by the time held." run={() => changeRequisitionState({ id: p.id, action: "RESUME" })} />}
      {p.isManagement && !["FILLED", "CANCELLED", "RAISED"].includes(p.status) && (
        <ReasonButton label="Cancel position" variant="destructive" ask={{ title: "Cancel the hiring request", description: "Give the reason. The ATS opening is cancelled too.", minLength: 5, done: "Cancelled.", run: (t) => changeRequisitionState({ id: p.id, action: "CANCEL", reason: t }) }} />
      )}
    </div>
  );
}

export function ExplainDelayButton({ flagId }: { flagId: string }) {
  return <ReasonButton label="Explain" ask={{ title: "Explain the delay", description: "Why the deadline was missed and what happens next. Written once; management sees it.", minLength: 10, done: "Explanation recorded.", run: (t) => explainDelay({ flagId, reason: t }) }} />;
}
