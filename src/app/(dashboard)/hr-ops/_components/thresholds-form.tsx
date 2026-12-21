"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveDashboardSettings } from "@/actions/hr-ops-dashboard.actions";
import type { AttentionSettings, DashboardSettings } from "@/lib/hr-ops/dashboards";

// Management edits the dashboard and attention thresholds (audited on the server).
const DASH: { key: keyof DashboardSettings; label: string }[] = [
  { key: "freshWorkingDays", label: "Up to date: touched within (working days)" },
  { key: "stuckAfterDays", label: "Candidate stuck after (days in one stage)" },
  { key: "repeatedExtensions", label: "Repeatedly extended: approved extensions" },
];
const ATTN: { key: keyof AttentionSettings; label: string }[] = [
  { key: "criticalOverdueWorkingDays", label: "Critical overdue after (working days)" },
  { key: "highPriorityNoUpdateWorkingDays", label: "High priority with no update for (working days)" },
  { key: "repeatedExtensions", label: "Repeatedly postponed: extensions" },
  { key: "lookbackDays", label: "Reports and checklists: look back (days)" },
  { key: "attendancePendingHours", label: "Attendance corrections waiting over (hours)" },
  { key: "qualityDropPp", label: "Quality of hire: drop of (points)" },
  { key: "qualityMinSample", label: "Quality of hire: minimum hires each side" },
  { key: "qualityWindowMonths", label: "Quality of hire: months compared" },
  { key: "scoreDropPoints", label: "Scorecard: fall of (points)" },
];

export function ThresholdsForm({ dashboards, attention, canEdit }: { dashboards: DashboardSettings; attention: AttentionSettings; canEdit: boolean }) {
  const router = useRouter();
  const [d, setD] = React.useState(dashboards);
  const [a, setA] = React.useState(attention);
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    const r = await saveDashboardSettings({ dashboards: d, attention: a });
    setBusy(false);
    if (!r.success) return void toast.error(r.error);
    toast.success("Thresholds saved");
    router.refresh();
  };
  const field = (label: string, value: number, set: (n: number) => void) => (
    <label key={label} className="grid gap-1 text-meta text-muted-foreground">
      {label}
      <input type="number" step="any" value={value} disabled={!canEdit} onChange={(e) => set(Number(e.target.value))} className="h-9 w-32 rounded-md border bg-background px-2 text-detail text-foreground" />
    </label>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">{DASH.map((x) => field(x.label, d[x.key], (n) => setD({ ...d, [x.key]: n })))}</div>
      <div className="flex flex-wrap gap-3">{ATTN.map((x) => field(x.label, a[x.key], (n) => setA({ ...a, [x.key]: n })))}</div>
      {canEdit ? (
        <button type="button" onClick={save} disabled={busy} className="h-9 rounded-md border border-primary bg-primary px-3 text-detail font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">Save thresholds</button>
      ) : (
        <p className="text-meta text-muted-foreground">Only management changes these.</p>
      )}
    </div>
  );
}
