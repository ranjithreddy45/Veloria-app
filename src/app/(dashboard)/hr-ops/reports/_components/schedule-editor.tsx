"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveSchedule } from "@/actions/hr-ops-reports.actions";
import { HR_OPS_ROLES, HR_OPS_ROLE_LABEL, type HrOpsRole } from "@/lib/hr-ops/access";
import { WEEKDAY_SHORT, fmtIst } from "@/lib/hr-ops/labels";

// ============================================================
// One report schedule (management). Deliveries carry a title and a link
// only; the reader opens the report with their own permissions. Email is
// logged instead of sent outside production.
// ============================================================

export interface ScheduleProps {
  id: string;
  title: string;
  frequency: string;
  time: string;
  weekday: number | null;
  monthDay: number | null;
  workingDaysOnly: boolean;
  recipientRoles: string[];
  recipientUserIds: string[];
  channels: string[];
  active: boolean;
  next: string[];
  /** Roles that can open the report: the only ones offered (A9, D186). */
  audience: string[];
}

export function ScheduleEditor({ s, canEdit }: { s: ScheduleProps; canEdit: boolean }) {
  const router = useRouter();
  const [f, setF] = React.useState(s);
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof ScheduleProps>(k: K, v: ScheduleProps[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const save = async () => {
    setBusy(true);
    const r = await saveSchedule({
      id: f.id,
      frequency: f.frequency as "DAILY" | "WEEKLY" | "MONTHLY",
      time: f.time,
      weekday: f.frequency === "WEEKLY" ? (f.weekday ?? 1) : null,
      monthDay: f.frequency === "MONTHLY" ? (f.monthDay ?? 1) : null,
      workingDaysOnly: f.workingDaysOnly,
      recipientRoles: f.recipientRoles as HrOpsRole[],
      recipientUserIds: f.recipientUserIds,
      channels: f.channels as ("IN_APP" | "EMAIL")[],
      active: f.active,
    });
    setBusy(false);
    if (!r.success) return void toast.error(r.error);
    toast.success("Schedule saved");
    router.refresh();
  };
  const sel = "h-8 rounded-md border bg-background px-2 text-detail";
  return (
    <details className="rounded-lg border p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-detail">
        <span className="font-medium">{s.title}</span>
        <span className={s.active ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>{s.active ? "On" : "Off"}</span>
        <span className="text-muted-foreground">
          {s.frequency.toLowerCase()} at {s.time} IST{s.frequency === "WEEKLY" && s.weekday != null ? ` on ${WEEKDAY_SHORT[s.weekday]}` : ""}{s.frequency === "MONTHLY" && s.monthDay ? ` on day ${s.monthDay}` : ""}
          {s.next[0] ? ` · next ${fmtIst(s.next[0])}` : ""}
        </span>
      </summary>
      <fieldset disabled={!canEdit || busy} className="mt-3 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-meta text-muted-foreground">
            How often
            <select className={sel} value={f.frequency} onChange={(e) => set("frequency", e.target.value)}>
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </select>
          </label>
          {f.frequency === "WEEKLY" && (
            <label className="grid gap-1 text-meta text-muted-foreground">
              Day
              <select className={sel} value={f.weekday ?? 1} onChange={(e) => set("weekday", Number(e.target.value))}>
                {WEEKDAY_SHORT.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
          )}
          {f.frequency === "MONTHLY" && (
            <label className="grid gap-1 text-meta text-muted-foreground">
              Day of month (1–28)
              <input type="number" min={1} max={28} className={`${sel} w-20`} value={f.monthDay ?? 1} onChange={(e) => set("monthDay", Number(e.target.value))} />
            </label>
          )}
          <label className="grid gap-1 text-meta text-muted-foreground">
            Time (IST)
            <input type="time" className={sel} value={f.time} onChange={(e) => set("time", e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-detail">
            <input type="checkbox" checked={f.workingDaysOnly} onChange={(e) => set("workingDaysOnly", e.target.checked)} /> Working days only
          </label>
          <label className="flex items-center gap-2 text-detail">
            <input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> On
          </label>
        </div>
        <div className="flex flex-wrap gap-3 text-detail">
          <span className="text-meta text-muted-foreground">Send to:</span>
          {/* A role already set that can't open the report is still listed, so it can be unticked. */}
          {HR_OPS_ROLES.filter((r) => s.audience.includes(r) || s.recipientRoles.includes(r)).map((r) => (
            <label key={r} className="flex items-center gap-1.5">
              <input type="checkbox" checked={f.recipientRoles.includes(r)} onChange={() => set("recipientRoles", toggle(f.recipientRoles, r))} /> {HR_OPS_ROLE_LABEL[r]}
              {!s.audience.includes(r) && <span className="text-meta text-red-700 dark:text-red-400">(can&apos;t open this report)</span>}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 text-detail">
          <span className="text-meta text-muted-foreground">By:</span>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.channels.includes("IN_APP")} onChange={() => set("channels", toggle(f.channels, "IN_APP"))} /> In the app</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.channels.includes("EMAIL")} onChange={() => set("channels", toggle(f.channels, "EMAIL"))} /> Email (a title and a link only)</label>
        </div>
        {f.recipientUserIds.length > 0 && <p className="text-meta text-muted-foreground">Plus {f.recipientUserIds.length} named person(s).</p>}
        {canEdit && (
          <button type="button" onClick={save} className="h-8 rounded-md border border-primary bg-primary px-3 text-detail font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">Save schedule</button>
        )}
      </fieldset>
    </details>
  );
}
