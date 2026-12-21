"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getHrOpsRules, saveHrOpsRule, setEmployeeCalendar } from "@/actions/hr-ops-followup.actions";

type Data = Extract<Awaited<ReturnType<typeof getHrOpsRules>>, { success: true }>["data"];
const DEFAULT = "__default__";

const UNIT_LABEL: Record<string, string> = { MINUTES: "minutes", HOURS: "hours", WORKING_DAYS: "working days" };

function describe(amount: number, unit: string, working: boolean): string {
  if (unit === "WORKING_DAYS") return `${amount} working day${amount === 1 ? "" : "s"}`;
  return `${amount} ${working ? "working " : ""}${UNIT_LABEL[unit] ?? unit}`;
}

export function FollowupSettings({ data }: { data: Data }) {
  const router = useRouter();
  const [edits, setEdits] = React.useState<Record<string, { amount: string; unit: string }>>({});
  const [busy, setBusy] = React.useState<string | null>(null);

  async function saveRule(key: string, amount: number, unit: string, active: boolean) {
    setBusy(key);
    const r = await saveHrOpsRule({ key, amount, unit: unit as "MINUTES" | "HOURS" | "WORKING_DAYS", active });
    setBusy(null);
    if (!r.success) { toast.error(r.error); return; }
    toast.success(`Saved (version ${r.data.version}). Applies from now on.`);
    setEdits((e) => { const n = { ...e }; delete n[key]; return n; });
    router.refresh();
  }

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card className="xl:col-span-2">
        <CardHeader>
          <CardTitle className="text-copy">Reminders and escalations</CardTitle>
          <CardDescription>Working days and working hours count only the person&apos;s working time. Every change is recorded and applies from then on.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.rules.map((r) => {
            const e = edits[r.key] ?? { amount: String(r.amount), unit: r.unit };
            const n = Number(e.amount);
            const changed = e.amount !== String(r.amount) || e.unit !== r.unit;
            const editable = r.trigger !== "DUE" && r.trigger !== "DAILY_SUMMARY" && r.trigger !== "APPROVAL_DUE";
            return (
              <div key={r.key} className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
                <Switch checked={r.active} disabled={!!busy} aria-label={`${r.label} on or off`} onCheckedChange={(v) => saveRule(r.key, r.amount, r.unit, v)} />
                <div className="min-w-[240px] flex-1 text-body">
                  {r.label}
                  <div className="text-meta text-muted-foreground">{editable ? `Now: ${describe(r.amount, r.unit, r.workingTime)} · ` : ""}version {r.version}</div>
                </div>
                {editable && (
                  <div className="flex items-center gap-2">
                    <Input className="w-20" inputMode="numeric" aria-label={`${r.label}: amount`} value={e.amount} onChange={(ev) => setEdits((x) => ({ ...x, [r.key]: { ...e, amount: ev.target.value } }))} />
                    <Select value={e.unit} onValueChange={(v) => setEdits((x) => ({ ...x, [r.key]: { ...e, unit: v } }))}>
                      <SelectTrigger size="sm" className="w-[140px]" aria-label={`${r.label}: unit`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {(r.trigger === "BEFORE_DUE" ? ["MINUTES", "HOURS"] : ["MINUTES", "HOURS", "WORKING_DAYS"]).map((u) => <SelectItem key={u} value={u}>{UNIT_LABEL[u]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" disabled={!!busy || !changed || !Number.isInteger(n) || n < 0} onClick={() => saveRule(r.key, n, e.unit, r.active)}>Save</Button>
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Who works on which calendar</CardTitle>
          <CardDescription>People not listed on a calendar use the default one. Reminders and overdue time count only their working hours.</CardDescription>
        </CardHeader>
        <CardContent className="max-h-[420px] space-y-1.5 overflow-y-auto">
          {data.employees.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 text-body">
              <span className="truncate">{e.label}</span>
              <Select value={e.calendarId ?? DEFAULT} onValueChange={async (v) => {
                const r = await setEmployeeCalendar(e.id, v === DEFAULT ? null : v);
                if (!r.success) toast.error(r.error); else { toast.success("Saved."); router.refresh(); }
              }}>
                <SelectTrigger size="sm" className="w-[170px]" aria-label={`Calendar for ${e.label}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT}>Default</SelectItem>
                  {data.calendars.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Messages (last 7 days)</CardTitle>
          <CardDescription>Email logs instead of sending until &quot;Send HR-ops emails&quot; is on, and only in production. Failed messages are retried, then flagged to admins.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-3 text-body">
            {Object.keys(data.deliveries7d).length === 0 ? <span className="text-muted-foreground">No messages yet.</span> : Object.entries(data.deliveries7d).map(([k, v]) => <span key={k}>{k.toLowerCase()}: <b>{v}</b></span>)}
          </div>
          {data.failed.length > 0 && (
            <ul className="space-y-1.5 text-detail">
              {data.failed.map((f) => <li key={f.id} className="rounded border border-destructive/30 px-2 py-1">{f.channel} · {f.kind} · {f.title} — {f.lastError ?? "failed"} ({f.attempts} tries)</li>)}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
