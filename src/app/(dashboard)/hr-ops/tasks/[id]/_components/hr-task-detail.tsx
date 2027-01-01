"use client";

// ============================================================
// One task. First: one sentence on what happens next and who it waits on
// (built on the server, lib/hr-ops/task-next-step.ts), with ONE primary button
// and a "More" menu for the rarer moves. Below: the latest update (open),
// then details, proof, reasons for delay and history (folded).
//
// Every button here is one the server said this viewer may use (task.can,
// task.nextStep), and every action checks again on the server.
//
// Anchors: #reason (reason-for-delay form) and #proof (files) — the Today page
// links to them; #proof opens its section.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, Download, FileText, Loader2, MoreHorizontal, Paperclip, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import {
  addHrTaskComment,
  addHrTaskEvidence,
  changeHrTaskStatus,
  decideHrTaskExtension,
  getHrTask,
  getHrTaskAttachment,
  getHrTaskFormOptions,
  postHrTaskUpdate,
  reassignHrTask,
  requestHrTaskExtension,
} from "@/actions/hr-ops-task.actions";
import { submitDelayExplanation } from "@/actions/hr-ops-followup.actions";
import { openEvidence, readEvidenceFile } from "@/lib/hr-ops/open-evidence";
import type { HrTaskStatus } from "@/lib/hr-ops/task-machine";
import type { TaskStepTone } from "@/lib/hr-ops/task-next-step";
import { HR_TASK_ACTION_LABEL, HR_TASK_PRIORITY_HUE, HR_TASK_PRIORITY_LABEL, HR_TASK_STATUS_HUE, HR_TASK_STATUS_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import { cn } from "@/lib/utils";
import { checkingWords, eventWords, movedToast, moveWords } from "../../_components/task-words";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";

type Task = Extract<Awaited<ReturnType<typeof getHrTask>>, { success: true }>["data"];

const istLocal = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16);

const TONE: Record<TaskStepTone, string> = {
  turn: "text-foreground",
  waiting: "text-foreground",
  late: "text-destructive",
  stuck: "text-destructive",
  done: "text-emerald-700 dark:text-emerald-400",
};
const TONE_EDGE: Record<TaskStepTone, string> = {
  turn: "border-primary/40",
  waiting: "border-border",
  late: "border-destructive/40",
  stuck: "border-destructive/40",
  done: "border-emerald-500/30",
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className={LOOK_LABEL}>{label}</div>
      <div className="text-body">{children}</div>
    </div>
  );
}

/** A folded section of the task page. */
function Section({ id, title, aside, open, onOpenChange, children }: { id?: string; title: string; aside?: React.ReactNode; open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-24 gap-0 border py-0">
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <div className="flex items-center gap-2 px-4 py-3 sm:px-6">
          <CollapsibleTrigger asChild>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left">
              <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
              <span className="text-copy font-semibold">{title}</span>
            </button>
          </CollapsibleTrigger>
          {aside}
        </div>
        <CollapsibleContent className="px-4 pb-4 sm:px-6">{children}</CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

export function HrTaskDetail({ task }: { task: Task }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<HrTaskStatus | null>(null);
  const [note, setNote] = React.useState("");
  const [update, setUpdate] = React.useState("");
  const [comment, setComment] = React.useState("");
  const [extOpen, setExtOpen] = React.useState(false);
  const [ext, setExt] = React.useState({ due: istLocal(new Date(Date.parse(task.currentDueAt) + 86_400_000).toISOString()), reason: "" });
  const [decisionNote, setDecisionNote] = React.useState("");
  const [reassign, setReassign] = React.useState<{ open: boolean; options: { id: string; label: string }[] | null; to: string; reason: string }>({ open: false, options: null, to: "", reason: "" });
  const fileRef = React.useRef<HTMLInputElement>(null);
  const needsProof = task.evidenceRequired && task.attachments.length === 0 && task.can.addEvidence;
  const [open, setOpen] = React.useState({ update: true, details: !!task.description && !task.latestUpdate, proof: needsProof, delays: false, history: false });
  const toggle = (k: keyof typeof open) => (o: boolean) => setOpen((p) => ({ ...p, [k]: o }));

  // Links from Today land on #reason or #proof.
  React.useEffect(() => {
    const go = () => {
      const h = window.location.hash;
      if (h === "#proof") setOpen((p) => ({ ...p, proof: true }));
      if (h === "#proof" || h === "#reason") {
        requestAnimationFrame(() => {
          document.getElementById(h.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
          if (h === "#reason") document.getElementById("x-whyNotCompleted")?.focus({ preventScroll: true });
        });
      }
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);

  async function run<T>(key: string, fn: () => Promise<{ success: true; data: T } | { success: false; error: string }>, done: string | ((d: T) => string)) {
    setBusy(key);
    const r = await fn();
    setBusy(null);
    if (!r.success) { toast.error(r.error); return false; }
    toast.success(typeof done === "string" ? done : done(r.data));
    router.refresh();
    return true;
  }

  async function move(to: HrTaskStatus, withNote?: string) {
    const ok = await run("status", () => changeHrTaskStatus(task.id, { to, note: withNote, expectedStatus: task.status }), (d) => movedToast(d.status));
    if (ok) { setPending(null); setNote(""); }
  }
  const askOrMove = (to: HrTaskStatus) => (moveWords(to, task.status).ask ? setPending(to) : move(to));

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    setBusy("evidence");
    try {
      const files = await Promise.all(Array.from(list).map(readEvidenceFile));
      setBusy(null);
      if (await run("evidence", () => addHrTaskEvidence(task.id, files), `Added ${files.length} file${files.length === 1 ? "" : "s"} as proof.`)) setOpen((p) => ({ ...p, proof: true }));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function openReassign() {
    setReassign((r) => ({ ...r, open: true }));
    if (!reassign.options) {
      const r = await getHrTaskFormOptions();
      if (!r.success) { toast.error(r.error); return; }
      setReassign((x) => ({ ...x, options: r.data.employees.filter((e) => e.id !== task.assigneeEmployeeId) }));
    }
  }

  const ns = task.nextStep;
  const pendingExt = task.extensions.find((x) => x.status === "PENDING");

  // ---- The one primary button (and, for checking, its pair) ----
  let primary: React.ReactNode = null;
  let secondary: React.ReactNode = null;
  const covered = new Set<HrTaskStatus>(); // status moves already on screen, so "More" doesn't repeat them
  const spin = (key: string) => busy === key && <Loader2 className="size-4 animate-spin" />;
  if (ns.action === "explain") {
    primary = (
      <Button variant="destructive" className="w-full gap-1.5 sm:w-auto" onClick={() => { window.location.hash = "reason"; document.getElementById("reason")?.scrollIntoView({ behavior: "smooth" }); document.getElementById("x-whyNotCompleted")?.focus({ preventScroll: true }); }}>
        {ns.label}
      </Button>
    );
  } else if ((ns.action === "acknowledge" || ns.action === "start" || ns.action === "submit") && ns.to) {
    const to = ns.to;
    covered.add(to);
    primary = (
      <Button className="w-full gap-1.5 sm:w-auto" disabled={!!busy} onClick={() => move(to)}>
        {spin("status")} {ns.action === "submit" && task.autoVerify ? "Mark done" : HR_TASK_ACTION_LABEL[to]}
      </Button>
    );
  } else if (ns.action === "addEvidence") {
    primary = (
      <Button className="w-full gap-1.5 sm:w-auto" disabled={!!busy} onClick={() => fileRef.current?.click()}>
        {busy === "evidence" ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />} {ns.label}
      </Button>
    );
  } else if (ns.action === "check") {
    covered.add("COMPLETED");
    primary = (
      <Button className="w-full gap-1.5 sm:w-auto" disabled={!!busy} onClick={() => move("COMPLETED")}>
        {spin("status")} {HR_TASK_ACTION_LABEL.COMPLETED}
      </Button>
    );
    if (task.can.next.includes("REOPENED")) {
      covered.add("REOPENED");
      secondary = <Button variant="outline" className="w-full sm:w-auto" disabled={!!busy} onClick={() => setPending("REOPENED")}>{moveWords("REOPENED", task.status).label}</Button>;
    }
  }
  // A closed task: management's one move is shown, not folded away.
  if (!primary && task.status === "COMPLETED" && task.can.next.includes("REOPENED")) {
    covered.add("REOPENED");
    secondary = <Button variant="outline" className="w-full sm:w-auto" disabled={!!busy} onClick={() => setPending("REOPENED")}>{moveWords("REOPENED", task.status).label}</Button>;
  }

  // ---- "More": everything else this viewer may do ----
  const moreMoves = task.can.next.filter((to) => !covered.has(to));
  const showAddProof = task.can.addEvidence && ns.action !== "addEvidence";
  const hasMore = moreMoves.length > 0 || task.can.requestExtension || task.can.reassign || showAddProof;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {task.can.addEvidence && (
        <input ref={fileRef} type="file" className="hidden" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => onFiles(e.target.files)} />
      )}

      {/* What happens next — first on the page, two taps from a notification. */}
      <Card className={cn("gap-0 border py-0", TONE_EDGE[ns.tone])}>
        <CardContent className="space-y-3 p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill label={HR_TASK_STATUS_LABEL[task.status]} hue={HR_TASK_STATUS_HUE[task.status]} size="xs" />
            <StatusPill label={`${HR_TASK_PRIORITY_LABEL[task.priority]} priority`} hue={HR_TASK_PRIORITY_HUE[task.priority]} size="xs" />
            {task.can.readOnly && <span className="text-detail text-muted-foreground">Read-only (auditor)</span>}
          </div>
          <p className={cn("text-copy font-medium leading-snug", TONE[ns.tone])}>{ns.text}</p>

          {ns.action === "decideExtension" && pendingExt && (
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
              <p className="whitespace-pre-wrap text-body">{pendingExt.reason}</p>
              <p className="text-meta text-muted-foreground">Current deadline {fmtIst(task.currentDueAt)} · please decide by {fmtIst(pendingExt.dueAt)}</p>
              <Textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} rows={2} placeholder="Note (needed to say no)" aria-label="Decision note" />
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button className="w-full sm:w-auto" disabled={!!busy} onClick={() => run("ext", () => decideHrTaskExtension(pendingExt.id, { approve: true, note: decisionNote }), "More time given. The deadline has moved.")}>Give more time</Button>
                <Button variant="outline" className="w-full sm:w-auto" disabled={!!busy} onClick={() => run("ext", () => decideHrTaskExtension(pendingExt.id, { approve: false, note: decisionNote }), "Told them no. The deadline stays.")}>Say no</Button>
              </div>
            </div>
          )}

          {(primary || secondary || hasMore) && (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {primary}
              {secondary}
              {hasMore && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="w-full gap-1.5 sm:w-auto" disabled={!!busy}><MoreHorizontal className="size-4" /> More</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-56">
                    {task.can.requestExtension && <DropdownMenuItem onSelect={() => setExtOpen(true)}>Ask for more time</DropdownMenuItem>}
                    {showAddProof && <DropdownMenuItem onSelect={() => fileRef.current?.click()}>Add proof (file)</DropdownMenuItem>}
                    {moreMoves.filter((to) => to !== "CANCELLED").map((to) => (
                      <DropdownMenuItem key={to} onSelect={() => askOrMove(to)}>{moveWords(to, task.status).label}</DropdownMenuItem>
                    ))}
                    {task.can.reassign && <DropdownMenuItem onSelect={openReassign}>Reassign</DropdownMenuItem>}
                    {moreMoves.includes("CANCELLED") && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => setPending("CANCELLED")}>{moveWords("CANCELLED", task.status).label}</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {task.can.explain && <ExplanationCard taskId={task.id} currentDueAt={task.currentDueAt} />}

      <Section title="Latest update" open={open.update} onOpenChange={toggle("update")}>
        <div className="space-y-3">
          <p className="whitespace-pre-wrap text-body">{task.latestUpdate ?? <span className="text-muted-foreground">No update yet.</span>}</p>
          {task.managementComment && (
            <div className="rounded-lg border bg-muted/40 p-3 text-body"><span className="font-medium">Note from management: </span>{task.managementComment}</div>
          )}
          {task.can.update && (
            <div className="space-y-2">
              <Textarea value={update} onChange={(e) => setUpdate(e.target.value)} rows={2} placeholder="What's done, what's next" maxLength={2000} aria-label="Progress update" />
              <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy || update.trim().length < 3} onClick={async () => { if (await run("update", () => postHrTaskUpdate(task.id, update), "Update posted.")) setUpdate(""); }}>
                {busy === "update" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Post update
              </Button>
            </div>
          )}
          {task.can.comment && (
            <div className="space-y-2">
              <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder={`A note for ${task.assigneeName}`} maxLength={2000} aria-label="Note" />
              <Button size="sm" variant="outline" disabled={!!busy || comment.trim().length < 2} onClick={async () => { if (await run("comment", () => addHrTaskComment(task.id, comment), "Note added. They've been told.")) setComment(""); }}>
                {spin("comment")} Add note
              </Button>
            </div>
          )}
        </div>
      </Section>

      <Section title="Details" open={open.details} onOpenChange={toggle("details")}>
        <div className="space-y-4">
          {task.description && <p className="whitespace-pre-wrap text-body">{task.description}</p>}
          <div className="grid grid-cols-2 gap-3">
            <Fact label="Assigned to">{task.assigneeName}</Fact>
            <Fact label="Given by">{task.assignedByName}</Fact>
            <Fact label="Given on">{fmtIst(task.assignedAt)}</Fact>
            <Fact label="Deadline"><span className={task.overdue ? "font-semibold text-destructive" : undefined}>{fmtIst(task.currentDueAt)}</span></Fact>
            {task.extensionCount > 0 && <div className="col-span-2 text-detail text-muted-foreground">First deadline {fmtIst(task.originalDueAt)} · moved {task.extensionCount}×</div>}
            {task.dependsOnText && <div className="col-span-2"><Fact label="Waits on">{task.dependsOnText}</Fact></div>}
            <Fact label="Got it">{fmtIst(task.acknowledgedAt)}</Fact>
            <Fact label="Sent for checking">{fmtIst(task.submittedAt)}</Fact>
            <Fact label="Done">{fmtIst(task.completedAt)}</Fact>
            <Fact label="Checking">{checkingWords(task.verificationStatus, task.verifiedBy)}</Fact>
            <Fact label="Category">{task.category}</Fact>
            <Fact label="Company">{task.company}</Fact>
            {task.evidenceRequired && <div className="col-span-2 text-detail text-muted-foreground">Proof is needed before it can be sent for checking.</div>}
            {task.cancelledReason && <div className="col-span-2"><Fact label="Cancelled because">{task.cancelledReason}</Fact></div>}
          </div>
        </div>
      </Section>

      <Section
        id="proof"
        title={`Proof${task.attachments.length ? ` (${task.attachments.length})` : ""}${task.evidenceRequired ? " — needed" : ""}`}
        open={open.proof}
        onOpenChange={toggle("proof")}
        aside={task.can.addEvidence ? (
          <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => fileRef.current?.click()}>
            {busy === "evidence" ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />} Add
          </Button>
        ) : undefined}
      >
        {task.attachments.length === 0 ? (
          <p className="text-detail text-muted-foreground">{task.can.addEvidence ? "No files yet. Add a photo or PDF that shows it's done." : "No files added."}</p>
        ) : (
          <ul className="divide-y">
            {task.attachments.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate text-body">{a.fileName}</div>
                    <div className="text-meta text-muted-foreground">{a.by} · {fmtIst(a.at)} · {Math.max(1, Math.round(a.sizeBytes / 1000))} KB</div>
                  </div>
                </div>
                <Button size="sm" variant="ghost" className="gap-1" onClick={async () => {
                  const r = await getHrTaskAttachment(a.id);
                  if (!r.success) { toast.error(r.error); return; }
                  openEvidence(r.data.data, r.data.fileName, r.data.mimeType);
                }}>
                  <Download className="size-4" /> Open
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {task.explanations.length > 0 && (
        <Section title={`Reasons for delay (${task.explanations.length})`} open={open.delays} onOpenChange={toggle("delays")}>
          <div className="space-y-4">
            {task.explanations.map((x) => (
              <dl key={x.id} className="grid gap-1.5 rounded-lg border p-3 text-body">
                <div className="text-meta text-muted-foreground">{x.by} · {fmtIst(x.at, true)} · for the deadline {fmtIst(x.dueAtExplained)}</div>
                <div><dt className="inline font-medium">Why not done: </dt><dd className="inline">{x.whyNotCompleted}</dd></div>
                <div><dt className="inline font-medium">Done so far: </dt><dd className="inline">{x.completedSoFar}</dd></div>
                <div><dt className="inline font-medium">What&apos;s in the way: </dt><dd className="inline">{x.whatIsPreventing}</dd></div>
                {x.responsibleOther && <div><dt className="inline font-medium">Waiting on: </dt><dd className="inline">{x.responsibleOther}</dd></div>}
                <div><dt className="inline font-medium">Done to fix it: </dt><dd className="inline">{x.actionsTaken}</dd></div>
                {x.proposedCompletion && <div><dt className="inline font-medium">Will be done by: </dt><dd className="inline">{fmtIst(x.proposedCompletion)}</dd></div>}
                <div><dt className="inline font-medium">Management help needed: </dt><dd className="inline">{x.managementNeeded ? "Yes" : "No"}</dd></div>
              </dl>
            ))}
          </div>
        </Section>
      )}

      <Section title={`History (${task.events.length})`} open={open.history} onOpenChange={toggle("history")}>
        <ol className="space-y-3 border-l pl-4">
          {[...task.events].reverse().map((e) => (
            <li key={e.id} className="text-body">
              <div className="font-medium">{eventWords(e)}</div>
              {(e.oldValue || e.newValue) && e.field && (
                <div className="text-detail text-muted-foreground">
                  {e.field === "currentDueAt" ? `Deadline ${fmtIst(e.oldValue)} → ${fmtIst(e.newValue)}` : `${e.oldValue ?? "—"} → ${e.newValue ?? "—"}`}
                </div>
              )}
              {e.note && <div className="whitespace-pre-wrap text-detail">{e.note}</div>}
              <div className="text-meta text-muted-foreground">{e.actor}{e.source === "SYSTEM" ? " (automatic)" : ""} · {fmtIst(e.at, true)}</div>
            </li>
          ))}
        </ol>
      </Section>

      {/* Moves that need words */}
      <Dialog open={pending !== null} onOpenChange={(o) => { if (!o && !busy) setPending(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{pending ? moveWords(pending, task.status).label : ""}</DialogTitle>
            <DialogDescription>{pending ? moveWords(pending, task.status).ask : ""}</DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} autoFocus aria-label="Reason" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)} disabled={!!busy}>Back</Button>
            <Button onClick={() => pending && move(pending, note)} disabled={!!busy || note.trim().length < 3} className="gap-1.5">
              {spin("status")} Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={extOpen} onOpenChange={(o) => { if (!busy) setExtOpen(o); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ask for more time</DialogTitle>
            <DialogDescription>The deadline moves only if Management agrees. Now it is {fmtIst(task.currentDueAt)}.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ext-due">New deadline (India time)</Label>
              <Input id="ext-due" type="datetime-local" value={ext.due} onChange={(e) => setExt((x) => ({ ...x, due: e.target.value }))} />
            </div>
            <Textarea value={ext.reason} onChange={(e) => setExt((x) => ({ ...x, reason: e.target.value }))} rows={3} placeholder="Why more time is needed (a sentence or two)" aria-label="Reason for more time" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExtOpen(false)} disabled={!!busy}>Back</Button>
            <Button disabled={!!busy || ext.reason.trim().length < 10} className="gap-1.5" onClick={async () => {
              if (await run("ext", () => requestHrTaskExtension(task.id, { newDueAt: new Date(`${ext.due}:00+05:30`).toISOString(), reason: ext.reason }), "Asked. Management has been told.")) { setExt((x) => ({ ...x, reason: "" })); setExtOpen(false); }
            }}>
              {spin("ext")} Send request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={reassign.open} onOpenChange={(o) => { if (!busy) setReassign((r) => ({ ...r, open: o })); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reassign {task.code}</DialogTitle>
            <DialogDescription>The history stays on the task. Both people are told.</DialogDescription>
          </DialogHeader>
          {!reassign.options ? (
            <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
          ) : (
            <div className="space-y-3">
              <Select value={reassign.to} onValueChange={(v) => setReassign((r) => ({ ...r, to: v }))}>
                <SelectTrigger aria-label="New assignee" className="w-full"><SelectValue placeholder="Choose who takes it…" /></SelectTrigger>
                <SelectContent>{reassign.options.map((e) => <SelectItem key={e.id} value={e.id}>{e.label}</SelectItem>)}</SelectContent>
              </Select>
              <Textarea value={reassign.reason} onChange={(e) => setReassign((r) => ({ ...r, reason: e.target.value }))} rows={2} placeholder="Reason" aria-label="Reason for reassigning" />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReassign((r) => ({ ...r, open: false }))} disabled={!!busy}>Cancel</Button>
            <Button disabled={!!busy || !reassign.to || reassign.reason.trim().length < 3} onClick={async () => {
              if (await run("reassign", () => reassignHrTask(task.id, { assigneeEmployeeId: reassign.to, reason: reassign.reason }), "Reassigned.")) setReassign({ open: false, options: null, to: "", reason: "" });
            }}>
              {spin("reassign")} Reassign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The seven questions (spec 4.2). Stays on top of the task until answered. Anchor: #reason. */
function ExplanationCard({ taskId, currentDueAt }: { taskId: string; currentDueAt: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [f, setF] = React.useState({ whyNotCompleted: "", completedSoFar: "", whatIsPreventing: "", responsibleOther: "", actionsTaken: "", proposed: "", managementNeeded: false });
  const set = (k: keyof typeof f, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  const q = (k: "whyNotCompleted" | "completedSoFar" | "whatIsPreventing" | "responsibleOther" | "actionsTaken", label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`x-${k}`} className="text-detail">{label}</Label>
      <Textarea id={`x-${k}`} rows={2} value={f[k]} onChange={(e) => set(k, e.target.value)} maxLength={2000} />
    </div>
  );
  async function submit() {
    setBusy(true);
    const r = await submitDelayExplanation(taskId, {
      whyNotCompleted: f.whyNotCompleted, completedSoFar: f.completedSoFar, whatIsPreventing: f.whatIsPreventing,
      responsibleOther: f.responsibleOther || null, actionsTaken: f.actionsTaken, managementNeeded: f.managementNeeded,
      proposedCompletion: f.proposed ? new Date(`${f.proposed}:00+05:30`).toISOString() : null,
    });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    toast.success(r.data.extensionRequested ? "Reason saved. Your new date went to Management as an ask for more time." : "Reason saved. You can carry on with the task.");
    router.refresh();
  }
  const ready = f.whyNotCompleted.trim().length >= 5 && f.completedSoFar.trim().length >= 2 && f.whatIsPreventing.trim().length >= 2 && f.actionsTaken.trim().length >= 2;
  return (
    <Card id="reason" className="scroll-mt-24 border border-destructive/40">
      <CardHeader>
        <CardTitle className="text-copy text-destructive">Reason for delay</CardTitle>
        <p className="text-detail text-muted-foreground">The deadline was {fmtIst(currentDueAt)}. Answer these to carry on with the task. The rest of the app works as normal.</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        {q("whyNotCompleted", "1. Why isn't it done?")}
        {q("completedSoFar", "2. What is done so far?")}
        {q("whatIsPreventing", "3. What is in the way?")}
        {q("responsibleOther", "4. Is it waiting on another person or team? Who? (optional)")}
        {q("actionsTaken", "5. What have you done to fix it?")}
        <div className="space-y-1">
          <Label htmlFor="x-proposed" className="text-detail">6. When will it be done? (India time) — this goes to Management as an ask for more time</Label>
          <Input id="x-proposed" type="datetime-local" value={f.proposed} onChange={(e) => set("proposed", e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-body">
          <Checkbox checked={f.managementNeeded} onCheckedChange={(v) => set("managementNeeded", v === true)} />
          7. I need Management to step in
        </label>
        <div><Button onClick={submit} disabled={busy || !ready} className="w-full gap-1.5 sm:w-auto">{busy && <Loader2 className="size-4 animate-spin" />} Send reason</Button></div>
      </CardContent>
    </Card>
  );
}
