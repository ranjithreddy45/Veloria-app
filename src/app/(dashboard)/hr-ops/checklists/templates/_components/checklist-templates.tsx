"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { saveChecklistItem, saveChecklistSettings, saveChecklistTemplate, saveRecurringTask, type ChecklistAdmin } from "@/actions/hr-ops-checklist.actions";
import type { HrOpsRole } from "@/lib/hr-ops/access";
import type { EvidenceRule, Frequency, Verification } from "@/lib/hr-ops/checklist";
import { HR_OPS_ROLE_DISPLAY } from "@/lib/hr-ops/labels";

type Template = ChecklistAdmin["templates"][number];
type Item = Template["items"][number];
type Recurring = ChecklistAdmin["recurring"][number];

const FREQ: Record<Frequency, string> = { DAILY: "Daily", WEEKLY: "Weekly", MONTHLY: "Monthly" };
const VERIF: Record<Verification, string> = { AUTO: "Checked from CRM data", EVIDENCE: "Proof attached by the owner", VERIFIER: "Checked by a checker" };
const EVID: Record<EvidenceRule, string> = { NONE: "Nothing", NOTE: "A note", FILE: "A file" };
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ANY = "__any__";
const LAST = "__last__";

function dueText(i: { frequency: Frequency; dueDay: number | null; dueTime: string | null }) {
  const time = i.dueTime ?? "end of working day";
  if (i.frequency === "DAILY") return `by ${time}`;
  if (i.dueDay == null) return `last working day, ${time}`;
  return i.frequency === "WEEKLY" ? `${WEEKDAYS[i.dueDay - 1]}, ${time}` : `day ${i.dueDay}, ${time}`;
}

function useSave() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  async function save<T>(fn: () => Promise<{ success: true; data: T } | { success: false; error: string }>, done: string) {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) { toast.error(r.error); return false; }
    toast.success(done);
    router.refresh();
    return true;
  }
  return { busy, save };
}

function DueFields({ frequency, dueDay, dueTime, onDay, onTime }: { frequency: Frequency; dueDay: number | null; dueTime: string; onDay: (v: number | null) => void; onTime: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {frequency !== "DAILY" ? (
        <div className="space-y-1">
          <Label>Due day</Label>
          <Select value={dueDay == null ? LAST : String(dueDay)} onValueChange={(v) => onDay(v === LAST ? null : Number(v))}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={LAST}>Last working day</SelectItem>
              {frequency === "WEEKLY"
                ? WEEKDAYS.map((d, i) => <SelectItem key={d} value={String(i + 1)}>{d}</SelectItem>)
                : Array.from({ length: 28 }, (_, i) => <SelectItem key={i} value={String(i + 1)}>Day {i + 1}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ) : <div />}
      <div className="space-y-1">
        <Label>Due time (blank = end of working day)</Label>
        <Input type="time" value={dueTime} onChange={(e) => onTime(e.target.value)} />
      </div>
    </div>
  );
}

function ItemDialog({ templateId, item, autoRules, onClose }: { templateId: string; item: Item | null; autoRules: ChecklistAdmin["autoRules"]; onClose: () => void }) {
  const { busy, save } = useSave();
  const [f, setF] = React.useState({
    title: item?.title ?? "", frequency: item?.frequency ?? ("DAILY" as Frequency), completionCriteria: item?.completionCriteria ?? "",
    verification: item?.verification ?? ("EVIDENCE" as Verification), autoRuleKey: item?.autoRuleKey ?? "", evidenceRule: item?.evidenceRule ?? ("NOTE" as EvidenceRule),
    dueDay: item?.dueDay ?? null, dueTime: item?.dueTime ?? "", active: item?.active ?? true,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>{item ? "Edit check" : "New check"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label>Title</Label><Input value={f.title} onChange={(e) => set("title", e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>How often</Label>
              <Select value={f.frequency} onValueChange={(v) => setF((x) => ({ ...x, frequency: v as Frequency, dueDay: null }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(FREQ) as Frequency[]).map((k) => <SelectItem key={k} value={k}>{FREQ[k]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>How it&apos;s proven</Label>
              <Select value={f.verification} onValueChange={(v) => setF((x) => ({ ...x, verification: v as Verification, evidenceRule: v === "AUTO" ? "NONE" : x.evidenceRule === "NONE" && v === "EVIDENCE" ? "NOTE" : x.evidenceRule }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(VERIF) as Verification[]).map((k) => <SelectItem key={k} value={k}>{VERIF[k]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {f.verification === "AUTO" ? (
            <div className="space-y-1">
              <Label>Data rule</Label>
              <Select value={f.autoRuleKey || undefined} onValueChange={(v) => set("autoRuleKey", v)}>
                <SelectTrigger><SelectValue placeholder="Choose what the CRM checks" /></SelectTrigger>
                <SelectContent>{autoRules.map((r) => <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          ) : (
            <div className="space-y-1">
              <Label>The owner attaches</Label>
              <Select value={f.evidenceRule} onValueChange={(v) => set("evidenceRule", v as EvidenceRule)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(EVID) as EvidenceRule[]).filter((k) => f.verification !== "EVIDENCE" || k !== "NONE").map((k) => <SelectItem key={k} value={k}>{EVID[k]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1"><Label>Done means</Label><Textarea rows={2} value={f.completionCriteria} onChange={(e) => set("completionCriteria", e.target.value)} /></div>
          <DueFields frequency={f.frequency} dueDay={f.dueDay} dueTime={f.dueTime} onDay={(v) => set("dueDay", v)} onTime={(v) => set("dueTime", v)} />
          <label className="flex items-center gap-2 text-body"><Switch checked={f.active} onCheckedChange={(v) => set("active", v)} /> Active</label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={async () => {
            const done = await save(() => saveChecklistItem({ id: item?.id ?? null, templateId, ...f, autoRuleKey: f.autoRuleKey || null, dueTime: f.dueTime || null }), item ? "Item saved — applies from the next period." : "Item added.");
            if (done) onClose();
          }}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TemplateCard({ t, data }: { t: Template; data: ChecklistAdmin }) {
  const { busy, save } = useSave();
  const [name, setName] = React.useState(t.name);
  const [role, setRole] = React.useState<HrOpsRole>(t.ownerRole);
  const [entity, setEntity] = React.useState(t.legalEntityId ?? ANY);
  const [editing, setEditing] = React.useState<Item | "new" | null>(null);
  const admin = data.canAdminister;
  const changed = name !== t.name || role !== t.ownerRole || (entity === ANY ? null : entity) !== t.legalEntityId;
  const submit = (active: boolean) => save(() => saveChecklistTemplate({ id: t.id, name, ownerRole: role, legalEntityId: entity === ANY ? null : entity, active }), "Checklist saved.");
  return (
    <Card className={t.active ? "" : "opacity-75"}>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {admin ? <Input className="max-w-xs font-medium" value={name} onChange={(e) => setName(e.target.value)} aria-label="Checklist name" /> : <CardTitle className="text-copy">{t.name}</CardTitle>}
          {!t.active && <StatusPill label="Off" hue="slate" size="xs" />}
          <span className="text-meta text-muted-foreground">version {t.version}</span>
          {admin && <label className="ml-auto flex items-center gap-2 text-detail"><Switch checked={t.active} disabled={busy} onCheckedChange={(v) => submit(v)} aria-label={`${t.name} on or off`} /> Active</label>}
        </div>
        {admin ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={role} onValueChange={(v) => setRole(v as HrOpsRole)}>
              <SelectTrigger size="sm" className="w-[220px]" aria-label="Owner role"><SelectValue /></SelectTrigger>
              <SelectContent>{data.roles.map((r) => <SelectItem key={r.key} value={r.key}>Owner: {HR_OPS_ROLE_DISPLAY[r.key] ?? r.label}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={entity} onValueChange={setEntity}>
              <SelectTrigger size="sm" className="w-[220px]" aria-label="Company"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Every company the owner covers</SelectItem>
                {data.entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {changed && <Button size="sm" disabled={busy} onClick={() => submit(t.active)}>Save</Button>}
          </div>
        ) : (
          <CardDescription>Owner: {HR_OPS_ROLE_DISPLAY[t.ownerRole as HrOpsRole] ?? data.roles.find((r) => r.key === t.ownerRole)?.label} · {t.legalEntityId ? data.entities.find((e) => e.id === t.legalEntityId)?.name : "every company the owner covers"}</CardDescription>
        )}
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y">
          {t.items.map((i) => (
            <li key={i.id} className={`flex flex-wrap items-center gap-2 px-5 py-2.5 ${i.active ? "" : "opacity-60"}`}>
              <span className="min-w-0 flex-1 text-body">{i.title}</span>
              <StatusPill label={FREQ[i.frequency]} hue="blue" size="xs" />
              <span className="text-detail text-muted-foreground">{dueText(i)} · {VERIF[i.verification]}{i.verification !== "AUTO" && i.evidenceRule !== "NONE" ? ` (${EVID[i.evidenceRule].toLowerCase()})` : ""}</span>
              {!i.active && <StatusPill label="Off" hue="slate" size="xs" />}
              {admin && <Button size="sm" variant="ghost" className="gap-1" onClick={() => setEditing(i)}><Pencil className="size-3.5" /> Edit</Button>}
            </li>
          ))}
        </ul>
        {admin && <div className="px-5 py-3"><Button size="sm" variant="outline" className="gap-1" onClick={() => setEditing("new")}><Plus className="size-4" /> Add item</Button></div>}
      </CardContent>
      {editing && <ItemDialog templateId={t.id} item={editing === "new" ? null : editing} autoRules={data.autoRules} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function SettingsCard({ data }: { data: ChecklistAdmin }) {
  const { busy, save } = useSave();
  const [s, setS] = React.useState({ ...data.eod, escalateHours: String(data.eod.escalateAfterWorkingMinutes / 60), pendingLimitHours: String(data.eod.pendingLimitHours) });
  const toggleRole = (r: HrOpsRole, on: boolean) => setS((x) => ({ ...x, roles: on ? [...x.roles, r] : x.roles.filter((y) => y !== r) }));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-copy">Daily report and automatic checks</CardTitle>
        <CardDescription>Times are IST. No report is due on a weekly off, holiday or approved leave.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <div className="space-y-1"><Label>Reminder</Label><Input type="time" value={s.remindAt} onChange={(e) => setS({ ...s, remindAt: e.target.value })} /></div>
          <div className="space-y-1"><Label>Due</Label><Input type="time" value={s.dueAt} onChange={(e) => setS({ ...s, dueAt: e.target.value })} /></div>
          <div className="space-y-1"><Label>Management summary</Label><Input type="time" value={s.summaryAt} onChange={(e) => setS({ ...s, summaryAt: e.target.value })} /></div>
          <div className="space-y-1"><Label>Tell the manager after (working hours late)</Label><Input inputMode="decimal" value={s.escalateHours} onChange={(e) => setS({ ...s, escalateHours: e.target.value })} /></div>
          <div className="space-y-1"><Label>Pending limit for leave and attendance checks (hours)</Label><Input inputMode="numeric" value={s.pendingLimitHours} onChange={(e) => setS({ ...s, pendingLimitHours: e.target.value })} /></div>
        </div>
        <div className="space-y-1">
          <Label>Who writes the report</Label>
          <div className="flex flex-wrap gap-3">
            {data.roles.map((r) => (
              <label key={r.key} className="flex items-center gap-2 text-body"><Checkbox checked={s.roles.includes(r.key)} onCheckedChange={(v) => toggleRole(r.key, v === true)} /> {HR_OPS_ROLE_DISPLAY[r.key] ?? r.label}</label>
            ))}
          </div>
        </div>
        <Button size="sm" disabled={busy} onClick={() => save(() => saveChecklistSettings({
          remindAt: s.remindAt, dueAt: s.dueAt, summaryAt: s.summaryAt, roles: s.roles,
          escalateAfterWorkingMinutes: Math.round(Number(s.escalateHours) * 60), pendingLimitHours: Math.round(Number(s.pendingLimitHours)),
        }), "Settings saved.")}>Save settings</Button>
      </CardContent>
    </Card>
  );
}

function RecurringDialog({ data, r, onClose }: { data: ChecklistAdmin; r: Recurring | null; onClose: () => void }) {
  const { busy, save } = useSave();
  const [f, setF] = React.useState({
    title: r?.title ?? "", description: r?.description ?? "", categoryId: r?.categoryId ?? "", legalEntityId: r?.legalEntityId ?? "", assigneeEmployeeId: r?.assigneeEmployeeId ?? "",
    priority: (r?.priority ?? "MEDIUM") as "CRITICAL" | "HIGH" | "MEDIUM" | "LOW", frequency: r?.frequency ?? ("WEEKLY" as Frequency), dueDay: r?.dueDay ?? null, dueTime: r?.dueTime ?? "",
    evidenceRequired: r?.evidenceRequired ?? false, active: r?.active ?? true,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>{r ? "Edit recurring task" : "New recurring task"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label>Title</Label><Input value={f.title} onChange={(e) => set("title", e.target.value)} /></div>
          <div className="space-y-1"><Label>Description</Label><Textarea rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Category</Label>
              <Select value={f.categoryId || undefined} onValueChange={(v) => set("categoryId", v)}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{data.categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-1"><Label>Company</Label>
              <Select value={f.legalEntityId || undefined} onValueChange={(v) => set("legalEntityId", v)}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{data.entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-1"><Label>Who does it</Label>
              <Select value={f.assigneeEmployeeId || undefined} onValueChange={(v) => set("assigneeEmployeeId", v)}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{data.employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-1"><Label>Priority</Label>
              <Select value={f.priority} onValueChange={(v) => set("priority", v as typeof f.priority)}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((p) => <SelectItem key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-1"><Label>How often</Label>
              <Select value={f.frequency} onValueChange={(v) => setF((x) => ({ ...x, frequency: v as Frequency, dueDay: null }))}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(FREQ) as Frequency[]).map((k) => <SelectItem key={k} value={k}>{FREQ[k]}</SelectItem>)}</SelectContent></Select>
            </div>
          </div>
          <DueFields frequency={f.frequency} dueDay={f.dueDay} dueTime={f.dueTime} onDay={(v) => set("dueDay", v)} onTime={(v) => set("dueTime", v)} />
          <label className="flex items-center gap-2 text-body"><Switch checked={f.evidenceRequired} onCheckedChange={(v) => set("evidenceRequired", v)} /> Evidence required</label>
          <label className="flex items-center gap-2 text-body"><Switch checked={f.active} onCheckedChange={(v) => set("active", v)} /> Active</label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={async () => {
            const done = await save(() => saveRecurringTask({ id: r?.id ?? null, ...f, description: f.description || null, dueTime: f.dueTime || null }), r ? "Recurring task saved." : "Recurring task added — the first task appears in its next period.");
            if (done) onClose();
          }}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChecklistTemplates({ data }: { data: ChecklistAdmin }) {
  const { busy, save } = useSave();
  const [editingRec, setEditingRec] = React.useState<Recurring | "new" | null>(null);
  const [newName, setNewName] = React.useState("");
  return (
    <div className="space-y-6">
      {data.canAdminister && <SettingsCard data={data} />}
      {data.templates.length === 0 && (
        <p className="text-body text-muted-foreground">No checklists yet. In HR settings, &ldquo;Add defaults&rdquo; adds the standard daily, weekly and monthly checks.</p>
      )}
      {data.templates.map((t) => <TemplateCard key={t.id} t={t} data={data} />)}
      {data.canAdminister && (
        <div className="flex flex-wrap items-center gap-2">
          <Input className="max-w-xs" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New checklist name" aria-label="New checklist name" />
          <Button size="sm" variant="outline" className="gap-1" disabled={busy || newName.trim().length < 2} onClick={async () => {
            if (await save(() => saveChecklistTemplate({ name: newName, ownerRole: "HR_HEAD", legalEntityId: null, active: true }), "Checklist added.")) setNewName("");
          }}><Plus className="size-4" /> Add checklist</Button>
        </div>
      )}

      {data.canAssign && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-copy">Recurring tasks</CardTitle>
              <CardDescription>A task made for the same person every day, week or month — on their working days, never already late.</CardDescription>
            </div>
            <Button size="sm" variant="outline" className="gap-1" onClick={() => setEditingRec("new")}><Plus className="size-4" /> New</Button>
          </CardHeader>
          <CardContent className="p-0">
            {data.recurring.length === 0 ? <p className="px-5 pb-4 text-body text-muted-foreground">None yet.</p> : (
              <ul className="divide-y">
                {data.recurring.map((r) => (
                  <li key={r.id} className={`flex flex-wrap items-center gap-2 px-5 py-2.5 ${r.active ? "" : "opacity-60"}`}>
                    <span className="min-w-0 flex-1 text-body">{r.title} <span className="text-muted-foreground">· {r.assignee} · {r.company}</span></span>
                    <StatusPill label={FREQ[r.frequency]} hue="blue" size="xs" />
                    <span className="text-detail text-muted-foreground">{dueText(r)}</span>
                    {!r.active && <StatusPill label="Off" hue="slate" size="xs" />}
                    <Button size="sm" variant="ghost" className="gap-1" onClick={() => setEditingRec(r)}><Pencil className="size-3.5" /> Edit</Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
      {editingRec && <RecurringDialog data={data} r={editingRec === "new" ? null : editingRec} onClose={() => setEditingRec(null)} />}
    </div>
  );
}
