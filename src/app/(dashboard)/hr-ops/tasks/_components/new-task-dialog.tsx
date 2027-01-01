"use client";

// ============================================================
// New task: title, who, due and priority up front; the rest behind "More
// options" with sensible defaults (category General, priority Medium, due
// tomorrow 6 pm IST, company = the person's own company, proof as the
// category says). The page loads the options on the server with
// getHrTaskFormOptions() and passes them in; createHrTask() re-checks
// everything.
//
// Shared: the Today page imports NewHrTaskDialog from here.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createHrTask, type getHrTaskFormOptions } from "@/actions/hr-ops-task.actions";
import { HR_TASK_PRIORITY_LABEL, type HrTaskPriority } from "@/lib/hr-ops/labels";
import { cn } from "@/lib/utils";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";

/** What getHrTaskFormOptions() returns on success: companies, categories and people the viewer may assign. */
export type HrTaskFormOptions = Extract<Awaited<ReturnType<typeof getHrTaskFormOptions>>, { success: true }>["data"];

export interface NewHrTaskDialogProps {
  /** From getHrTaskFormOptions(), loaded by the page. Render this only when that call succeeded. */
  options: HrTaskFormOptions;
  /** Button text. Default "New task". */
  label?: string;
  size?: "sm" | "default";
  className?: string;
  /** After a task is created. Default: open the new task. */
  onCreated?: (task: { id: string; code: string }) => void;
}

/** Default deadline: tomorrow 18:00 IST, as a datetime-local value. */
function defaultDue(): string {
  const d = new Date(Date.now() + 330 * 60_000 + 86_400_000);
  return `${d.toISOString().slice(0, 10)}T18:00`;
}

const generalCategory = (cats: HrTaskFormOptions["categories"]) => cats.find((c) => c.name.trim().toLowerCase() === "general") ?? cats[0];

export function NewHrTaskDialog({ options, label = "New task", size = "sm", className, onCreated }: NewHrTaskDialogProps) {
  const router = useRouter();
  const blank = React.useCallback(() => ({
    title: "", description: "", assigneeEmployeeId: "", priority: "MEDIUM" as HrTaskPriority, due: defaultDue(),
    categoryId: generalCategory(options.categories)?.id ?? "", legalEntityId: options.entities[0]?.id ?? "",
    companyTouched: false, evidence: null as boolean | null, dependsOnText: "",
  }), [options]);
  const [open, setOpen] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [dups, setDups] = React.useState<{ id: string; code: string; title: string }[] | null>(null);
  const [f, setF] = React.useState(blank);
  const set = <K extends keyof ReturnType<typeof blank>>(k: K, v: ReturnType<typeof blank>[K]) => { setF((p) => ({ ...p, [k]: v })); setDups(null); };

  const category = options.categories.find((c) => c.id === f.categoryId);
  // Proof: what the person picked, else what the category asks for.
  const evidenceRequired = f.evidence ?? category?.evidenceRequired ?? false;

  function pickPerson(id: string) {
    const person = options.employees.find((e) => e.id === id);
    setF((p) => ({
      ...p,
      assigneeEmployeeId: id,
      // The task belongs to the person's own company: picking a person always resets it.
      legalEntityId: person && options.entities.some((e) => e.id === person.legalEntityId) ? person.legalEntityId : p.legalEntityId,
      companyTouched: false,
    }));
    setDups(null);
  }

  async function submit(confirmDuplicate = false) {
    setBusy(true);
    // datetime-local has no zone: the person means India time.
    const dueAt = new Date(`${f.due}:00+05:30`).toISOString();
    const r = await createHrTask({
      title: f.title, description: f.description || undefined,
      // Empty category: the server files it under General. Empty company: the person's own.
      categoryId: f.categoryId || null, legalEntityId: f.legalEntityId || null,
      assigneeEmployeeId: f.assigneeEmployeeId, priority: f.priority, dueAt,
      // Untouched: the server applies the category's own rule.
      evidenceRequired: f.evidence ?? undefined,
      dependsOnText: f.dependsOnText || null, confirmDuplicate,
    });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    if ("duplicates" in r.data) { setDups(r.data.duplicates); return; }
    toast.success(`${r.data.code} assigned${r.data.assigneeNotified ? " — they've been notified" : " — they have no login, so they weren't notified"}.`);
    setOpen(false);
    setMore(false);
    setDups(null);
    setF(blank());
    if (onCreated) onCreated({ id: r.data.id, code: r.data.code });
    else router.push(`/hr-ops/tasks/${r.data.id}`);
  }

  // Only what has no sensible default is required: what, who and when.
  const missing = [
    f.title.trim().length < 3 && "what needs doing",
    !f.assigneeEmployeeId && "who does it",
    !f.due && "the due date",
  ].filter(Boolean) as string[];
  const ready = missing.length === 0;
  const person = options.employees.find((e) => e.id === f.assigneeEmployeeId);
  const company = options.entities.find((e) => e.id === f.legalEntityId);

  return (
    <>
      <button type="button" data-size={size} className={cn(LOOK_BUTTON_MAIN, className)} onClick={() => setOpen(true)}><Plus className="size-4" strokeWidth={2.4} aria-hidden /> {label}</button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Assign an HR task</DialogTitle>
            <DialogDescription>They&apos;re told at once. The deadline can move later only if Management agrees.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="t-title">What needs doing</Label>
              <Input id="t-title" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. File PF return for November" maxLength={200} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>Who</Label>
              <Select value={f.assigneeEmployeeId} onValueChange={pickPerson}>
                <SelectTrigger aria-label="Assign to" className="w-full"><SelectValue placeholder="Choose a person…" /></SelectTrigger>
                <SelectContent>{options.employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.label}{e.hasLogin ? "" : " (no login)"}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="t-due">Due (India time)</Label>
                <Input id="t-due" type="datetime-local" value={f.due} onChange={(e) => set("due", e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Priority</Label>
                <Select value={f.priority} onValueChange={(v) => set("priority", v as HrTaskPriority)}>
                  <SelectTrigger aria-label="Priority" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((p) => <SelectItem key={p} value={p}>{HR_TASK_PRIORITY_LABEL[p]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>

            <Collapsible open={more} onOpenChange={setMore}>
              <CollapsibleTrigger asChild>
                <button type="button" className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-body hover:bg-muted/50">
                  <span>
                    <span className="font-medium">More options</span>
                    {!more && (
                      <span className="ml-2 text-detail text-muted-foreground">
                        {category?.name ?? "—"}{options.entities.length > 1 && company ? ` · ${company.name}` : ""}{evidenceRequired ? " · proof needed" : ""}
                      </span>
                    )}
                  </span>
                  <ChevronDown className={cn("size-4 shrink-0 transition-transform", more && "rotate-180")} />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="grid gap-3 pt-3">
                <div className="space-y-1.5">
                  <Label htmlFor="t-desc">Details (optional)</Label>
                  <Textarea id="t-desc" value={f.description} onChange={(e) => set("description", e.target.value)} rows={3} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Category</Label>
                    <Select value={f.categoryId} onValueChange={(v) => set("categoryId", v)}>
                      <SelectTrigger aria-label="Category" className="w-full"><SelectValue placeholder="General" /></SelectTrigger>
                      <SelectContent>{options.categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Company</Label>
                    <Select value={f.legalEntityId} onValueChange={(v) => setF((p) => ({ ...p, legalEntityId: v, companyTouched: true }))}>
                      <SelectTrigger aria-label="Company" className="w-full"><SelectValue placeholder="Choose…" /></SelectTrigger>
                      <SelectContent>{options.entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                {person && company && person.legalEntityId !== company.id && (
                  <p className="flex flex-wrap items-center gap-x-2 text-detail text-amber-700 dark:text-amber-300">
                    <span>{person.label.split(" · ")[0]} works for {person.company}, not {company.name}.</span>
                    {options.entities.some((e) => e.id === person.legalEntityId) && (
                      <button type="button" className="font-medium underline" onClick={() => setF((p) => ({ ...p, legalEntityId: person.legalEntityId, companyTouched: false }))}>
                        Use {person.company}
                      </button>
                    )}
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="t-dep">Waits on (optional)</Label>
                  <Input id="t-dep" value={f.dependsOnText} onChange={(e) => set("dependsOnText", e.target.value)} placeholder="A person or team it depends on" maxLength={300} />
                </div>
                <label className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
                  <Checkbox checked={evidenceRequired} onCheckedChange={(v) => set("evidence", v === true)} className="mt-0.5" />
                  <span className="text-body">Proof needed before it can be sent for checking</span>
                </label>
              </CollapsibleContent>
            </Collapsible>

            {dups && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-body dark:border-amber-800 dark:bg-amber-950/40">
                <p className="font-medium">This looks like a task they already have:</p>
                <ul className="mt-1 list-disc pl-5 text-detail">{dups.map((d) => <li key={d.id}>{d.code} — {d.title}</li>)}</ul>
              </div>
            )}
          </div>
          {!ready && !dups && (f.title || f.assigneeEmployeeId) && (
            <p className="text-detail text-muted-foreground">Still needed: {missing.join(", ")}.</p>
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
