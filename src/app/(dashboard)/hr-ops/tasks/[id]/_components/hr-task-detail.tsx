"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Clock, Download, FileText, History, Loader2, Paperclip, Send, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { readImageAsDataUrl } from "@/lib/images/downscale-image";
import { submitDelayExplanation } from "@/actions/hr-ops-followup.actions";
import { Checkbox } from "@/components/ui/checkbox";
import type { HrTaskStatus } from "@/lib/hr-ops/task-machine";
import {
  HR_TASK_ACTION_LABEL,
  HR_TASK_EVENT_LABEL,
  HR_TASK_NEEDS_NOTE,
  HR_TASK_PRIORITY_HUE,
  HR_TASK_PRIORITY_LABEL,
  HR_TASK_STATUS_HUE,
  HR_TASK_STATUS_LABEL,
  fmtIst,
} from "@/lib/hr-ops/labels";

type Task = Extract<Awaited<ReturnType<typeof getHrTask>>, { success: true }>["data"];

const istLocal = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16);

const SAFE_TO_OPEN = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/**
 * Open a stored evidence file. The type comes from the server's record (checked
 * against the file's bytes on upload), never from the data-URL itself, and
 * anything outside the safe list is downloaded rather than opened.
 */
function openDataUrl(dataUrl: string, fileName: string, storedMime: string) {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const mime = SAFE_TO_OPEN.includes(storedMime) ? storedMime : "application/octet-stream";
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const w = mime === "application/octet-stream" ? null : window.open(url, "_blank", "noopener");
  if (!w) {
    const a = document.createElement("a");
    a.href = url; a.download = fileName; a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-meta uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-body">{children}</div>
    </div>
  );
}

export function HrTaskDetail({ task }: { task: Task }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<HrTaskStatus | null>(null);
  const [note, setNote] = React.useState("");
  const [update, setUpdate] = React.useState("");
  const [comment, setComment] = React.useState("");
  const [ext, setExt] = React.useState({ due: istLocal(new Date(Date.parse(task.currentDueAt) + 86_400_000).toISOString()), reason: "" });
  const [decisionNote, setDecisionNote] = React.useState("");
  const [reassign, setReassign] = React.useState<{ open: boolean; options: { id: string; label: string }[] | null; to: string; reason: string }>({ open: false, options: null, to: "", reason: "" });
  const fileRef = React.useRef<HTMLInputElement>(null);

  async function run<T>(key: string, fn: () => Promise<{ success: true; data: T } | { success: false; error: string }>, done: string) {
    setBusy(key);
    const r = await fn();
    setBusy(null);
    if (!r.success) { toast.error(r.error); return false; }
    toast.success(done);
    router.refresh();
    return true;
  }

  async function move(to: HrTaskStatus, withNote?: string) {
    const ok = await run("status", () => changeHrTaskStatus(task.id, { to, note: withNote, expectedStatus: task.status }), `Now: ${HR_TASK_STATUS_LABEL[to]}.`);
    if (ok) { setPending(null); setNote(""); }
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    setBusy("evidence");
    try {
      const files = await Promise.all(Array.from(list).map(async (f) => ({ fileName: f.name, mimeType: f.type, data: await readImageAsDataUrl(f) })));
      setBusy(null);
      await run("evidence", () => addHrTaskEvidence(task.id, files), `Attached ${files.length} file${files.length === 1 ? "" : "s"}.`);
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

  const pendingExt = task.extensions.find((x) => x.status === "PENDING");

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        {task.can.explain && <ExplanationCard taskId={task.id} currentDueAt={task.currentDueAt} />}
        {/* What to do now — first on the page, so it is two taps from a notification. */}
        <Card>
          <CardContent className="space-y-3 pt-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill label={HR_TASK_STATUS_LABEL[task.status]} hue={HR_TASK_STATUS_HUE[task.status]} />
              <StatusPill label={`${HR_TASK_PRIORITY_LABEL[task.priority]} priority`} hue={HR_TASK_PRIORITY_HUE[task.priority]} />
              {task.overdue && <span className="rounded bg-destructive/10 px-2 py-0.5 text-detail font-semibold text-destructive">Overdue</span>}
              {task.can.readOnly && <span className="text-detail text-muted-foreground">Read-only (auditor)</span>}
            </div>
            {task.can.next.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {task.can.next.map((to) => (
                  <Button
                    key={to}
                    variant={to === "CANCELLED" || to === "REOPENED" ? "outline" : "default"}
                    disabled={!!busy}
                    onClick={() => (HR_TASK_NEEDS_NOTE[to] ? setPending(to) : move(to))}
                    className="gap-1.5"
                  >
                    {busy === "status" && <Loader2 className="size-4 animate-spin" />}
                    {HR_TASK_ACTION_LABEL[to]}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-detail text-muted-foreground">
                {task.status === "SUBMITTED" ? "Waiting for the verifier." : task.status === "COMPLETED" || task.status === "CANCELLED" ? "This task is closed." : "Nothing for you to do on this task right now."}
              </p>
            )}
            {task.evidenceRequired && task.attachments.length === 0 && task.can.addEvidence && (
              <p className="text-detail text-amber-700 dark:text-amber-300">Attach evidence before submitting.</p>
            )}
          </CardContent>
        </Card>

        {task.description && (
          <Card>
            <CardHeader><CardTitle className="text-copy">Details</CardTitle></CardHeader>
            <CardContent className="whitespace-pre-wrap text-body">{task.description}</CardContent>
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle className="text-copy">Progress</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-body">{task.latestUpdate ?? <span className="text-muted-foreground">No update yet.</span>}</p>
            {task.can.update && (
              <div className="space-y-2">
                <Textarea value={update} onChange={(e) => setUpdate(e.target.value)} rows={2} placeholder="What's been done, what's next" maxLength={2000} aria-label="Progress update" />
                <Button size="sm" className="gap-1.5" disabled={!!busy || update.trim().length < 3} onClick={async () => { if (await run("update", () => postHrTaskUpdate(task.id, update), "Update posted.")) setUpdate(""); }}>
                  {busy === "update" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Post update
                </Button>
              </div>
            )}
            {task.managementComment && (
              <div className="rounded-lg border bg-muted/40 p-3 text-body"><span className="font-medium">Management: </span>{task.managementComment}</div>
            )}
            {task.can.comment && (
              <div className="space-y-2">
                <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Comment for the assignee" maxLength={2000} aria-label="Comment" />
                <Button size="sm" variant="outline" disabled={!!busy || comment.trim().length < 2} onClick={async () => { if (await run("comment", () => addHrTaskComment(task.id, comment), "Comment added.")) setComment(""); }}>
                  {busy === "comment" && <Loader2 className="size-4 animate-spin" />} Add comment
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-copy">Evidence {task.evidenceRequired && <span className="text-detail font-normal text-muted-foreground">(required)</span>}</CardTitle>
            {task.can.addEvidence && (
              <>
                <input ref={fileRef} type="file" className="hidden" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => onFiles(e.target.files)} />
                <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => fileRef.current?.click()}>
                  {busy === "evidence" ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />} Attach
                </Button>
              </>
            )}
          </CardHeader>
          <CardContent>
            {task.attachments.length === 0 ? (
              <p className="text-detail text-muted-foreground">No files attached.</p>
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
                      openDataUrl(r.data.data, r.data.fileName, r.data.mimeType);
                    }}>
                      <Download className="size-4" /> Open
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {task.explanations.length > 0 && (
          <Card>
            <CardHeader><CardTitle className="text-copy">Delay explanations</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {task.explanations.map((x) => (
                <dl key={x.id} className="grid gap-1.5 rounded-lg border p-3 text-body">
                  <div className="text-meta text-muted-foreground">{x.by} · {fmtIst(x.at, true)} · for the deadline {fmtIst(x.dueAtExplained)}</div>
                  <div><dt className="inline font-medium">Why not completed: </dt><dd className="inline">{x.whyNotCompleted}</dd></div>
                  <div><dt className="inline font-medium">Done so far: </dt><dd className="inline">{x.completedSoFar}</dd></div>
                  <div><dt className="inline font-medium">What&apos;s preventing it: </dt><dd className="inline">{x.whatIsPreventing}</dd></div>
                  {x.responsibleOther && <div><dt className="inline font-medium">Waiting on: </dt><dd className="inline">{x.responsibleOther}</dd></div>}
                  <div><dt className="inline font-medium">Done to resolve it: </dt><dd className="inline">{x.actionsTaken}</dd></div>
                  {x.proposedCompletion && <div><dt className="inline font-medium">Will complete by: </dt><dd className="inline">{fmtIst(x.proposedCompletion)}</dd></div>}
                  <div><dt className="inline font-medium">Management help needed: </dt><dd className="inline">{x.managementNeeded ? "Yes" : "No"}</dd></div>
                </dl>
              ))}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-copy"><History className="size-4" /> History</CardTitle></CardHeader>
          <CardContent>
            <ol className="space-y-3 border-l pl-4">
              {task.events.map((e) => (
                <li key={e.id} className="text-body">
                  <div className="font-medium">
                    {HR_TASK_EVENT_LABEL[e.kind] ?? e.kind}
                    {e.kind === "STATUS" && e.toStatus ? `: ${HR_TASK_STATUS_LABEL[(e.fromStatus ?? "ASSIGNED") as HrTaskStatus]} → ${HR_TASK_STATUS_LABEL[e.toStatus as HrTaskStatus]}` : ""}
                  </div>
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
          </CardContent>
        </Card>
      </div>

      <div className="space-y-5">
        <Card>
          <CardContent className="grid grid-cols-2 gap-3 pt-5">
            <Fact label="Assigned to">{task.assigneeName}</Fact>
            <Fact label="Assigned by">{task.assignedByName}</Fact>
            <Fact label="Assigned">{fmtIst(task.assignedAt)}</Fact>
            <Fact label="Deadline">
              <span className={task.overdue ? "font-semibold text-destructive" : undefined}>{fmtIst(task.currentDueAt)}</span>
            </Fact>
            {task.extensionCount > 0 && (
              <div className="col-span-2 text-detail text-muted-foreground">
                Original deadline {fmtIst(task.originalDueAt)} · extended {task.extensionCount}×
              </div>
            )}
            {task.dependsOnText && <div className="col-span-2"><Fact label="Waiting on">{task.dependsOnText}</Fact></div>}
            <Fact label="Acknowledged">{fmtIst(task.acknowledgedAt)}</Fact>
            <Fact label="Submitted">{fmtIst(task.submittedAt)}</Fact>
            <Fact label="Completed">{fmtIst(task.completedAt)}</Fact>
            <Fact label="Verification">
              {task.verificationStatus === "VERIFIED" ? `Verified by ${task.verifiedBy ?? "—"}` : task.verificationStatus === "AUTO_VERIFIED" ? "Auto-verified" : task.verificationStatus === "PENDING" ? "Pending" : task.verificationStatus === "REJECTED" ? "Sent back" : "Not submitted"}
            </Fact>
            {task.cancelledReason && <div className="col-span-2"><Fact label="Cancelled because">{task.cancelledReason}</Fact></div>}
          </CardContent>
        </Card>

        {(pendingExt || task.can.requestExtension) && (
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 text-copy"><Clock className="size-4" /> Deadline</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {pendingExt ? (
                <div className="space-y-2">
                  <p className="text-body">{pendingExt.requestedBy} asked to move the deadline to <span className="font-medium">{fmtIst(pendingExt.requestedDueAt)}</span>.</p>
                  <p className="whitespace-pre-wrap text-detail">{pendingExt.reason}</p>
                  <p className="text-meta text-muted-foreground">Decision due {fmtIst(pendingExt.dueAt)}</p>
                  {task.can.decideExtension && (
                    <>
                      <Textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} rows={2} placeholder="Note (required to reject)" aria-label="Decision note" />
                      <div className="flex gap-2">
                        <Button size="sm" disabled={!!busy} onClick={() => run("ext", () => decideHrTaskExtension(pendingExt.id, { approve: true, note: decisionNote }), "Deadline moved.")}>Approve</Button>
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("ext", () => decideHrTaskExtension(pendingExt.id, { approve: false, note: decisionNote }), "Request rejected.")}>Reject</Button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="ext-due" className="text-detail">Ask for a new deadline (IST)</Label>
                  <Input id="ext-due" type="datetime-local" value={ext.due} onChange={(e) => setExt((x) => ({ ...x, due: e.target.value }))} />
                  <Textarea value={ext.reason} onChange={(e) => setExt((x) => ({ ...x, reason: e.target.value }))} rows={2} placeholder="Why more time is needed" aria-label="Reason for more time" />
                  <Button size="sm" variant="outline" disabled={!!busy || ext.reason.trim().length < 10} onClick={async () => {
                    if (await run("ext", () => requestHrTaskExtension(task.id, { newDueAt: new Date(`${ext.due}:00+05:30`).toISOString(), reason: ext.reason }), "Request sent to management.")) setExt((x) => ({ ...x, reason: "" }));
                  }}>
                    Request more time
                  </Button>
                  <p className="text-meta text-muted-foreground">The deadline changes only if management approves.</p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {task.can.reassign && (
          <Button variant="outline" className="w-full gap-1.5" onClick={openReassign}><UserCog className="size-4" /> Reassign</Button>
        )}
      </div>

      {/* Transitions that need words */}
      <Dialog open={pending !== null} onOpenChange={(o) => { if (!o && !busy) setPending(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{pending ? HR_TASK_ACTION_LABEL[pending] : ""}</DialogTitle>
            <DialogDescription>{pending ? HR_TASK_NEEDS_NOTE[pending] : ""}</DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} autoFocus aria-label="Reason" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)} disabled={!!busy}>Back</Button>
            <Button onClick={() => pending && move(pending, note)} disabled={!!busy || note.trim().length < 3} className="gap-1.5">
              {busy === "status" && <Loader2 className="size-4 animate-spin" />} Confirm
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
                <SelectTrigger aria-label="New assignee"><SelectValue placeholder="Choose who takes it…" /></SelectTrigger>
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
              {busy === "reassign" && <Loader2 className="size-4 animate-spin" />} Reassign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The seven questions (spec 4.2). Stays on top of the task until answered. */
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
    toast.success(r.data.extensionRequested ? "Explanation saved; your new date was sent to management as a request." : "Explanation saved.");
    router.refresh();
  }
  const ready = f.whyNotCompleted.trim().length >= 5 && f.completedSoFar.trim().length >= 2 && f.whatIsPreventing.trim().length >= 2 && f.actionsTaken.trim().length >= 2;
  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-copy text-destructive">This task is overdue — explain the delay</CardTitle>
        <p className="text-detail text-muted-foreground">Deadline was {fmtIst(currentDueAt)}. Until you answer, you can&apos;t change this task&apos;s status. The rest of the CRM works as normal.</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        {q("whyNotCompleted", "1. Why was the task not completed?")}
        {q("completedSoFar", "2. What has been completed so far?")}
        {q("whatIsPreventing", "3. What is preventing completion?")}
        {q("responsibleOther", "4. Is another person or department responsible? Who? (optional)")}
        {q("actionsTaken", "5. What has been done to resolve it?")}
        <div className="space-y-1">
          <Label htmlFor="x-proposed" className="text-detail">6. When will it be completed? (IST) — this becomes a request, not a new deadline</Label>
          <Input id="x-proposed" type="datetime-local" value={f.proposed} onChange={(e) => set("proposed", e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-body">
          <Checkbox checked={f.managementNeeded} onCheckedChange={(v) => set("managementNeeded", v === true)} />
          7. Management intervention is required
        </label>
        <div><Button onClick={submit} disabled={busy || !ready} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />} Submit explanation</Button></div>
      </CardContent>
    </Card>
  );
}
