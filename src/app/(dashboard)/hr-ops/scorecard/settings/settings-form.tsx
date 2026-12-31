"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveScorecardSettings, saveScorecardVersion, type ScorecardSettings } from "@/actions/hr-ops-scorecard.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { INDICATOR_LABEL, type IndicatorKey, type ScorecardDefinition } from "@/lib/hr-ops/scorecard";

const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

export function ScorecardSettingsForm({ s, titles }: { s: ScorecardSettings; titles: Record<string, string> }) {
  const router = useRouter();
  const current = s.versions[0];
  const [def, setDef] = React.useState<ScorecardDefinition>(() => JSON.parse(JSON.stringify(current.definition)));
  const [effectiveFrom, setEffectiveFrom] = React.useState("");
  const [vNote, setVNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [st, setSt] = React.useState({ firstLivePeriod: s.firstLivePeriod ?? "", snapshotDay: String(s.snapshotDay), qohMinSample: String(s.qohMinSample), reason: "" });
  const [ind, setInd] = React.useState(s.indicators);
  const [integ, setInteg] = React.useState<Record<string, number>>({ ...s.integrity });
  const total = Object.values(def.kpis).reduce((a, k) => a + k.points, 0);

  const setPart = (kpi: string, part: string, field: "target" | "halfLimit" | "minSample" | "share", v: number | null) =>
    setDef((d) => ({ ...d, kpis: { ...d.kpis, [kpi]: { ...d.kpis[kpi as keyof typeof d.kpis], parts: { ...d.kpis[kpi as keyof typeof d.kpis].parts, [part]: { ...d.kpis[kpi as keyof typeof d.kpis].parts[part], [field]: v } } } } }));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Points and targets — version {current.version}</CardTitle>
          <CardDescription>Applies from {current.effectiveFrom}. A change is saved as a new version from a month you choose; stored months keep the version they were scored with. Total: {total} points.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full text-detail">
              <thead><tr className="text-left text-meta text-muted-foreground"><th className="py-1 pr-2">KPI</th><th className="pr-2">Points</th><th className="pr-2">Part</th><th className="pr-2">Share</th><th className="pr-2">Target</th><th className="pr-2">Half up to</th><th>Min sample</th></tr></thead>
              <tbody>
                {Object.entries(def.kpis).map(([key, k]) =>
                  Object.entries(k.parts).map(([pk, p], n) => (
                    <tr key={`${key}:${pk}`} className="border-t">
                      <td className="py-1 pr-2">{n === 0 ? titles[key] ?? key : ""}</td>
                      <td className="pr-2">{n === 0 && <Input className="h-8 w-16" type="number" value={k.points} onChange={(e) => setDef((d) => ({ ...d, kpis: { ...d.kpis, [key]: { ...k, points: num(e.target.value) } } }))} aria-label={`${key} points`} />}</td>
                      <td className="pr-2 text-muted-foreground">{pk}</td>
                      <td className="pr-2"><Input className="h-8 w-16" type="number" step="0.1" value={p.share} onChange={(e) => setPart(key, pk, "share", num(e.target.value))} aria-label={`${key} ${pk} share`} /></td>
                      <td className="pr-2"><Input className="h-8 w-20" type="number" value={p.target} onChange={(e) => setPart(key, pk, "target", num(e.target.value))} aria-label={`${key} ${pk} target`} /></td>
                      <td className="pr-2"><Input className="h-8 w-20" type="number" value={p.halfLimit ?? ""} onChange={(e) => setPart(key, pk, "halfLimit", e.target.value === "" ? null : num(e.target.value))} aria-label={`${key} ${pk} half limit`} /></td>
                      <td><Input className="h-8 w-16" type="number" value={p.minSample} onChange={(e) => setPart(key, pk, "minSample", num(e.target.value))} aria-label={`${key} ${pk} minimum sample`} /></td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1"><Label>Half points within (percentage points)</Label><Input type="number" value={def.halfBandPp} onChange={(e) => setDef({ ...def, halfBandPp: num(e.target.value) })} /></div>
            <div className="space-y-1"><Label>Minimum measurable points for a rating</Label><Input type="number" value={def.minMeasurablePoints} onChange={(e) => setDef({ ...def, minMeasurablePoints: num(e.target.value) })} /></div>
            <div className="space-y-1"><Label>Applies from month (YYYY-MM)</Label><Input value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} placeholder="2027-02" /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            {def.ratingBands.map((b, n) => (
              <div key={b.rating} className="space-y-1"><Label>{b.rating} from</Label><Input type="number" value={b.min} onChange={(e) => setDef({ ...def, ratingBands: def.ratingBands.map((x, k) => (k === n ? { ...x, min: num(e.target.value) } : x)) })} /></div>
            ))}
          </div>
          <Textarea rows={2} value={vNote} onChange={(e) => setVNote(e.target.value)} placeholder="What changed and why (kept with the version)" aria-label="Version note" />
          <Button size="sm" disabled={busy} onClick={async () => {
            setBusy(true);
            // The server ignores the version number in it and assigns the next one.
            const r = await saveScorecardVersion({ effectiveFrom, note: vNote, definition: def as never });
            setBusy(false);
            if (!r.success) { toast.error(r.error); return; }
            toast.success(`Saved as version ${r.data.version}.`);
            router.refresh();
          }}>{busy && <Loader2 className="size-4 animate-spin" />} Save as a new version</Button>
          <details className="text-detail">
            <summary className="cursor-pointer text-muted-foreground">Earlier versions ({s.versions.length})</summary>
            <ul className="mt-2 space-y-1">{s.versions.map((v) => <li key={v.id}>Version {v.version} · from {v.effectiveFrom} · {fmtIst(v.createdAt, true)} · {v.note}</li>)}</ul>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-copy">Shadow and live, indicators, integrity</CardTitle>
          <CardDescription>Months before the first live month run in shadow: calculated and shown, with no rating (spec 8.3). Leave it empty to keep every month in shadow.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1"><Label>First live month (YYYY-MM)</Label><Input value={st.firstLivePeriod} onChange={(e) => setSt({ ...st, firstLivePeriod: e.target.value })} placeholder="empty = shadow" /></div>
            <div className="space-y-1"><Label>Snapshot day of the month (1–28)</Label><Input type="number" value={st.snapshotDay} onChange={(e) => setSt({ ...st, snapshotDay: e.target.value })} /></div>
            <div className="space-y-1"><Label>Quality of hire: minimum sample to rank</Label><Input type="number" value={st.qohMinSample} onChange={(e) => setSt({ ...st, qohMinSample: e.target.value })} /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {(Object.keys(ind) as IndicatorKey[]).map((k) => (
              <div key={k} className="space-y-1">
                <Label>{INDICATOR_LABEL[k]} — {ind[k].attentionBelow != null ? "attention below %" : "attention above"}</Label>
                <Input type="number" value={ind[k].attentionBelow ?? ind[k].attentionAbove ?? ""} onChange={(e) => setInd({ ...ind, [k]: ind[k].attentionBelow != null ? { ...ind[k], attentionBelow: num(e.target.value) } : { ...ind[k], attentionAbove: num(e.target.value) } })} />
              </div>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {Object.entries(integ).map(([k, v]) => (
              <div key={k} className="space-y-1"><Label>Integrity: {k}</Label><Input type="number" step={k === "duplicateSimilarity" ? "0.05" : "1"} value={v} onChange={(e) => setInteg({ ...integ, [k]: num(e.target.value) })} /></div>
            ))}
          </div>
          <Textarea rows={2} value={st.reason} onChange={(e) => setSt({ ...st, reason: e.target.value })} placeholder="Why (kept in the audit trail)" aria-label="Reason" />
          <Button size="sm" disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await saveScorecardSettings({ firstLivePeriod: st.firstLivePeriod.trim() || null, snapshotDay: num(st.snapshotDay), qohMinSample: num(st.qohMinSample), indicators: ind, integrity: integ, reason: st.reason });
            setBusy(false);
            if (!r.success) { toast.error(r.error); return; }
            toast.success("Saved.");
            router.refresh();
          }}>Save settings</Button>
        </CardContent>
      </Card>
    </div>
  );
}
