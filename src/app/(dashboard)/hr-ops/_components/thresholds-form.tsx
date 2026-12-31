"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveDashboardSettings } from "@/actions/hr-ops-dashboard.actions";
import type { AttentionSettings, DashboardSettings } from "@/lib/hr-ops/dashboards";
import { LOOK_BUTTON_MAIN, LOOK_LABEL } from "@/lib/ui/workspace-look";

// Management edits the limits behind Team numbers and Needs your attention (audited on the server).
const DASH: { key: keyof DashboardSettings; label: string }[] = [
  { key: "freshWorkingDays", label: "Up to date: touched within (working days)" },
  { key: "stuckAfterDays", label: "Candidate stuck after (days in one stage)" },
  { key: "repeatedExtensions", label: "Given more time again and again: times" },
];
const ATTN: { key: keyof AttentionSettings; label: string }[] = [
  { key: "criticalOverdueWorkingDays", label: "Critical overdue after (working days)" },
  { key: "highPriorityNoUpdateWorkingDays", label: "High priority with no update for (working days)" },
  { key: "repeatedExtensions", label: "Needs attention after more time given: times" },
  { key: "lookbackDays", label: "Daily reports and checks: look back (days)" },
  { key: "attendancePendingHours", label: "Attendance corrections waiting over (hours)" },
  { key: "qualityDropPp", label: "Hiring quality: drop of (points)" },
  { key: "qualityMinSample", label: "Hiring quality: minimum hires each side" },
  { key: "qualityWindowMonths", label: "Hiring quality: months compared" },
  { key: "scoreDropPoints", label: "Monthly score: fall of (points)" },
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
    toast.success("Limits saved");
    router.refresh();
  };
  const field = (label: string, value: number, set: (n: number) => void) => (
    <label key={label} className={`grid gap-1.5 ${LOOK_LABEL}`}>
      {label}
      <input type="number" step="any" value={value} disabled={!canEdit} onChange={(e) => set(Number(e.target.value))} className="h-10 w-32 rounded-[10px] border border-border bg-card px-2.5 text-base text-foreground outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60 md:text-[13px]" />
    </label>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">{DASH.map((x) => field(x.label, d[x.key], (n) => setD({ ...d, [x.key]: n })))}</div>
      <div className="flex flex-wrap items-end gap-3">{ATTN.map((x) => field(x.label, a[x.key], (n) => setA({ ...a, [x.key]: n })))}</div>
      {canEdit ? (
        <button type="button" onClick={save} disabled={busy} className={LOOK_BUTTON_MAIN}>Save limits</button>
      ) : (
        <p className="text-meta text-muted-foreground">Only management changes these.</p>
      )}
    </div>
  );
}
