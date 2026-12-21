"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createHrTask, getHrTaskFormOptions } from "@/actions/hr-ops-task.actions";
import { HR_TASK_PRIORITY_LABEL, type HrTaskPriority } from "@/lib/hr-ops/labels";

type Options = Extract<Awaited<ReturnType<typeof getHrTaskFormOptions>>, { success: true }>["data"];

/** Default deadline: tomorrow 18:00 IST, as a datetime-local value. */
function defaultDue(): string {
  const d = new Date(Date.now() + 330 * 60_000 + 86_400_000);
  return `${d.toISOString().slice(0, 10)}T18:00`;
}

export function NewHrTaskButton() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [opts, setOpts] = React.useState<Options | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [dups, setDups] = React.useState<{ id: string; code: string; title: string }[] | null>(null);
  const [f, setF] = React.useState({
    title: "", description: "", categoryId: "", legalEntityId: "", assigneeEmployeeId: "", priority: "MEDIUM" as HrTaskPriority,
    due: defaultDue(), evidenceRequired: false, dependsOnText: "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF((p) => ({ ...p, [k]: v })); setDups(null); };

  async function openDialog() {
    setOpen(true);
    if (!opts) {
      const r = await getHrTaskFormOptions();
      if (!r.success) { toast.error(r.error); setOpen(false); return; }
      setOpts(r.data);
      setF((p) => ({ ...p, legalEntityId: r.data.entities[0]?.id ?? "", categoryId: r.data.categories[0]?.id ?? "" }));
    }
  }

  async function submit(confirmDuplicate = false) {
    setBusy(true);
    // datetime-local has no zone: the person means India time.
    const dueAt = new Date(`${f.due}:00+05:30`).toISOString();
    const r = await createHrTask({
      title: f.title, description: f.description || undefined, categoryId: f.categoryId, legalEntityId: f.legalEntityId,
      assigneeEmployeeId: f.assigneeEmployeeId, priority: f.priority, dueAt, evidenceRequired: f.evidenceRequired,
      dependsOnText: f.dependsOnText || null, confirmDuplicate,
    });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    if ("duplicates" in r.data) { setDups(r.data.duplicates); return; }
    toast.success(`${r.data.code} assigned${r.data.assigneeNotified ? " — they've been notified" : " — they have no login, so they weren't notified"}.`);
    setOpen(false);
    setDups(null);
    setF((p) => ({ ...p, title: "", description: "", dependsOnText: "" }));
    router.push(`/hr-ops/tasks/${r.data.id}`);
  }

  const ready = f.title.trim().length >= 3 && f.categoryId && f.legalEntityId && f.assigneeEmployeeId && f.due;

  return (
    <>
      <Button size="sm" className="gap-1.5" onClick={openDialog}><Plus className="size-4" /> New task</Button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Assign an HR task</DialogTitle>
            <DialogDescription>The person is notified at once. The deadline can later move only through an approved request.</DialogDescription>
          </DialogHeader>
          {!opts ? (
            <div className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
          ) : (
            <div className="grid gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="t-title">Task</Label>
                <Input id="t-title" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Collect joining documents for new stewards" maxLength={200} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-desc">Details (optional)</Label>
                <Textarea id="t-desc" value={f.description} onChange={(e) => set("description", e.target.value)} rows={3} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Assign to</Label>
                  <Select value={f.assigneeEmployeeId} onValueChange={(v) => set("assigneeEmployeeId", v)}>
                    <SelectTrigger aria-label="Assign to"><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>{opts.employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.label}{e.hasLogin ? "" : " (no login)"}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="t-due">Deadline (IST)</Label>
                  <Input id="t-due" type="datetime-local" value={f.due} onChange={(e) => set("due", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Priority</Label>
                  <Select value={f.priority} onValueChange={(v) => set("priority", v as HrTaskPriority)}>
                    <SelectTrigger aria-label="Priority"><SelectValue /></SelectTrigger>
                    <SelectContent>{(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((p) => <SelectItem key={p} value={p}>{HR_TASK_PRIORITY_LABEL[p]}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Category</Label>
                  <Select value={f.categoryId} onValueChange={(v) => set("categoryId", v)}>
                    <SelectTrigger aria-label="Category"><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>{opts.categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="col-span-2 space-y-1.5">
                  <Label>Company</Label>
                  <Select value={f.legalEntityId} onValueChange={(v) => set("legalEntityId", v)}>
                    <SelectTrigger aria-label="Company"><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>{opts.entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-dep">Depends on (optional)</Label>
                <Input id="t-dep" value={f.dependsOnText} onChange={(e) => set("dependsOnText", e.target.value)} placeholder="A person or department it waits on" maxLength={300} />
              </div>
              <label className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
                <Checkbox checked={f.evidenceRequired} onCheckedChange={(v) => set("evidenceRequired", v === true)} className="mt-0.5" />
                <span className="text-body">Evidence required before it can be submitted</span>
              </label>
              {dups && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-body dark:border-amber-800 dark:bg-amber-950/40">
                  <p className="font-medium">This looks like a task they already have:</p>
                  <ul className="mt-1 list-disc pl-5 text-detail">{dups.map((d) => <li key={d.id}>{d.code} — {d.title}</li>)}</ul>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            {dups ? (
              <Button onClick={() => submit(true)} disabled={busy} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />} Assign anyway</Button>
            ) : (
              <Button onClick={() => submit(false)} disabled={busy || !ready} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />} Assign task</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
