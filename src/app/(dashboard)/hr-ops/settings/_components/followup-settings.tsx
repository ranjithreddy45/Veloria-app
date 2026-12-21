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

/** A rule's offset in the unit people think in. Whole days in working-time rules are working days. */
function describe(offset: number, working: boolean): string {
  if (working && offset > 0 && offset % 1440 === 0) return `${offset / 1440} working day${offset === 1440 ? "" : "s"}`;
  if (offset % 60 === 0) return `${offset / 60} ${working ? "working " : ""}hour${offset === 60 ? "" : "s"}`;
  return `${offset} ${working ? "working " : ""}minutes`;
}

export function FollowupSettings({ data }: { data: Data }) {
  const router = useRouter();
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);

  async function saveRule(key: string, offsetMinutes: number, active: boolean) {
    setBusy(key);
    const r = await saveHrOpsRule({ key, offsetMinutes, active });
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
          <CardDescription>Offsets are in minutes; in working-time rules a multiple of 1440 means whole working days. Every change is recorded and applies from then on.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.rules.map((r) => {
            const value = edits[r.key] ?? String(r.offsetMinutes);
            const n = Number(value);
            return (
              <div key={r.key} className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
                <Switch checked={r.active} disabled={!!busy} aria-label={`${r.label} on or off`} onCheckedChange={(v) => saveRule(r.key, r.offsetMinutes, v)} />
                <div className="min-w-[240px] flex-1 text-body">
                  {r.label}
                  <div className="text-meta text-muted-foreground">Now: {describe(r.offsetMinutes, r.workingTime)} · version {r.version}</div>
                </div>
                {r.trigger !== "DUE" && r.trigger !== "DAILY_SUMMARY" && r.trigger !== "APPROVAL_DUE" && (
                  <div className="flex items-center gap-2">
                    <Input className="w-24" inputMode="numeric" aria-label={`${r.label} offset in minutes`} value={value} onChange={(e) => setEdits((x) => ({ ...x, [r.key]: e.target.value }))} />
                    <Button size="sm" variant="outline" disabled={!!busy || value === String(r.offsetMinutes) || !Number.isInteger(n) || n < 0} onClick={() => saveRule(r.key, n, r.active)}>Save</Button>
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
