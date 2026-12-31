"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getRecruitmentSettings, saveBandPolicy, saveRecruitmentSettings } from "@/actions/hr-ops-recruitment.actions";
import type { ClockKind } from "@/lib/hr-ops/recruitment";

type Data = Extract<Awaited<ReturnType<typeof getRecruitmentSettings>>, { success: true }>["data"];
type Policy = Data["policies"][number];

function PolicyRow({ p, canEdit, skippable }: { p: Policy; canEdit: boolean; skippable: Data["skippable"] }) {
  const router = useRouter();
  const [f, setF] = React.useState({ shortlistDays: String(p.shortlistDays), offerDays: String(p.offerDays), joinDays: String(p.joinDays), optional: new Set(p.optionalStages), active: p.active });
  const [busy, setBusy] = React.useState(false);
  async function save() {
    setBusy(true);
    const r = await saveBandPolicy({
      band: p.band, urgency: p.urgency, complexity: p.complexity, shortlistDays: Number(f.shortlistDays), offerDays: Number(f.offerDays), joinDays: Number(f.joinDays),
      countFrom: p.countFrom, optionalStages: [...f.optional], active: f.active,
    });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    toast.success("Saved. Applies to hiring requests approved from now on; approved ones keep their deadlines.");
    router.refresh();
  }
  const day = (k: "shortlistDays" | "offerDays" | "joinDays", label: string) => (
    <label className="grid gap-1 text-meta text-muted-foreground">{label}
      <Input className="w-20" inputMode="numeric" disabled={!canEdit} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value.replace(/\D/g, "") }))} />
    </label>
  );
  return (
    <div className="rounded-lg border p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <div className="font-medium">{p.bandLabel}{p.urgency ? ` · ${p.urgency.toLowerCase()}` : ""}{p.complexity ? ` · ${p.complexity.toLowerCase()}` : ""}</div>
          <div className="text-meta text-muted-foreground">Counts from {p.countFrom === "SIGNING" ? "the venue signing date" : "approval"} · version {p.version}</div>
        </div>
        {day("shortlistDays", p.band === "LAUNCH" ? "Shortlist (bench)" : "Shortlist")}
        {day("offerDays", "Offer accepted")}
        {day("joinDays", "Joined")}
        {(p.urgency || p.complexity) && <label className="flex items-center gap-2 text-detail"><Switch checked={f.active} disabled={!canEdit} onCheckedChange={(v) => setF((x) => ({ ...x, active: v }))} /> Active</label>}
        {canEdit && <Button size="sm" disabled={busy} onClick={save}>Save</Button>}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-detail">
        <span className="text-muted-foreground">Optional stages:</span>
        {skippable.map((s) => (
          <label key={s.stage} className="flex items-center gap-1.5">
            <Checkbox disabled={!canEdit} checked={f.optional.has(s.stage)} onCheckedChange={(v) => setF((x) => { const o = new Set(x.optional); if (v) o.add(s.stage); else o.delete(s.stage); return { ...x, optional: o }; })} />
            {s.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export function RecruitSettings({ data }: { data: Data }) {
  const router = useRouter();
  const [inactivity, setInactivity] = React.useState(String(data.settings.inactivityDays));
  const [hours, setHours] = React.useState<Record<ClockKind, string>>(Object.fromEntries(Object.entries(data.settings.clockHours).map(([k, v]) => [k, String(v)])) as Record<ClockKind, string>);
  const [busy, setBusy] = React.useState(false);
  async function save() {
    setBusy(true);
    const r = await saveRecruitmentSettings({ inactivityDays: Number(inactivity), clockHours: Object.fromEntries(Object.entries(hours).map(([k, v]) => [k, Number(v)])) as Record<ClockKind, number> });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    toast.success("Saved.");
    router.refresh();
  }
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Band deadlines (calendar days)</CardTitle>
          <CardDescription>Seeded from the HR charter. Deadlines fall at the end of the day (IST) and are fixed for a hiring request when it is approved. A more specific row (urgent, complex) wins over the band&apos;s base row. Optional stages may be skipped without approval.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.policies.map((p) => <PolicyRow key={p.key} p={p} canEdit={data.canEdit} skippable={data.skippable} />)}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Inactivity and management&apos;s time to decide</CardTitle>
          <CardDescription>Inactivity counts working days on the owner&apos;s calendar since the last candidate added, moved, interviewed or offered (notes don&apos;t count). Management&apos;s time to decide runs in calendar hours.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1 text-meta text-muted-foreground">Inactive after (working days)
            <Input className="w-24" inputMode="numeric" disabled={!data.canEdit} value={inactivity} onChange={(e) => setInactivity(e.target.value.replace(/\D/g, ""))} />
          </label>
          {(Object.keys(data.clockLabels) as ClockKind[]).map((k) => (
            <label key={k} className="grid gap-1 text-meta text-muted-foreground">{data.clockLabels[k]} (hours)
              <Input className="w-24" inputMode="numeric" disabled={!data.canEdit} value={hours[k]} onChange={(e) => setHours((h) => ({ ...h, [k]: e.target.value.replace(/\D/g, "") }))} />
            </label>
          ))}
          {data.canEdit && <Button size="sm" disabled={busy} onClick={save}>Save</Button>}
        </CardContent>
      </Card>
    </div>
  );
}
