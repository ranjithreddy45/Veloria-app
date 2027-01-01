"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDate } from "@/lib/utils";
import { REGULARIZATION_OPTIONS, parseClock } from "@/lib/hr/regularization";
import { WEEK_OFF_PLAN_AHEAD_DAYS } from "@/lib/hr/work-week";
import {
  requestRegularization, getRegularizationLeaveOptions, cancelRegularization,
} from "@/actions/hr-attendance.actions";
import { SectionCard, listToolClass } from "@/components/ui/list-card";

type LeaveOption = Awaited<ReturnType<typeof getRegularizationLeaveOptions>>[number];

function fmtTime(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
}
function istToday(aheadDays = 0): string {
  return new Date(Date.now() + 330 * 60_000 + aheadDays * 86_400_000).toISOString().slice(0, 10);
}
function fmtDays(n: number) {
  const r = Math.round(n * 10) / 10;
  return `${r} day${r === 1 ? "" : "s"}`;
}

export function RegularizeDialog({ triggerClassName }: {
  /** The look of the button that opens it (default: a small card tool). */
  triggerClassName?: string;
} = {}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [date, setDate] = React.useState("");
  const [option, setOption] = React.useState<string>("PRESENT");
  const [checkIn, setCheckIn] = React.useState("");
  const [checkOut, setCheckOut] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [leaveOpts, setLeaveOpts] = React.useState<LeaveOption[] | null>(null);

  // Balances are per calendar year, so reload them when the year changes.
  const year = date ? date.slice(0, 4) : istToday().slice(0, 4);
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    getRegularizationLeaveOptions(date || undefined).then((r) => { if (live) setLeaveOpts(r); }).catch(() => { if (live) setLeaveOpts([]); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, year]);

  const def = REGULARIZATION_OPTIONS.find((o) => o.value === option);
  const isAttendance = def?.kind === "ATTENDANCE";
  // A week off is booked ahead; everything else fixes a day already gone.
  const maxDate = def?.kind === "WEEK_OFF" ? istToday(WEEK_OFF_PLAN_AHEAD_DAYS) : istToday();
  const leaveCode = def && "leaveCode" in def ? def.leaveCode : null;
  const leaveInfo = leaveCode ? leaveOpts?.find((l) => l.code === leaveCode) : null;
  const leaveShort = !!leaveInfo && leaveInfo.leaveTypeId != null && !leaveInfo.allowNegative && (leaveInfo.available ?? 0) < 1;
  const overnight = isAttendance && checkIn && checkOut && (parseClock(checkOut) ?? 0) <= (parseClock(checkIn) ?? 0);

  function reset() {
    setDate(""); setOption("PRESENT"); setCheckIn(""); setCheckOut(""); setReason(""); setError(null);
  }

  async function submit() {
    setError(null);
    if (!date) { setError("Pick the date."); return; }
    if (date > maxDate) { setError("Only a week off can be booked for a future day."); return; }
    if (isAttendance && !checkIn && !checkOut) { setError("Enter the In time, the Out time, or both."); return; }
    if (leaveCode && leaveInfo && leaveInfo.leaveTypeId == null) { setError("That leave type isn't set up yet. Ask HR."); return; }
    if (leaveShort) { setError(`Not enough ${leaveInfo?.name ?? "leave"} balance for this.`); return; }
    if (!reason.trim()) { setError("Give a reason."); return; }
    setSaving(true);
    const res = await requestRegularization({
      date, requestedStatus: option, reason,
      checkIn: isAttendance ? checkIn || undefined : undefined,
      checkOut: isAttendance ? checkOut || undefined : undefined,
    });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    toast.success("Sent for approval");
    setOpen(false); reset();
    router.refresh();
  }

  const leaveLabel = (code: string, fallback: string) => {
    const l = leaveOpts?.find((x) => x.code === code);
    if (!leaveOpts) return fallback;
    if (!l || l.leaveTypeId == null) return `${fallback} (not set up)`;
    return l.allowNegative ? (l.name ?? fallback) : `${l.name ?? fallback}: ${fmtDays(Math.max(0, l.available ?? 0))} left`;
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <button type="button" className={triggerClassName ?? listToolClass()}><CalendarPlus className="size-4 text-emerald-600" aria-hidden /> Regularize</button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Regularize attendance</DialogTitle>
          <DialogDescription>Fix a missed or wrong punch, mark a day as leave, or book your weekly off. Your manager approves it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label className="text-detail">Date</Label>
            <Input type="date" value={date} max={maxDate} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-detail">Mark as</Label>
            <Select value={option} onValueChange={(v) => { setOption(v); setError(null); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Attendance</SelectLabel>
                  {REGULARIZATION_OPTIONS.filter((o) => o.kind === "ATTENDANCE").map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>Leave / off</SelectLabel>
                  {REGULARIZATION_OPTIONS.filter((o) => o.kind !== "ATTENDANCE").map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {"leaveCode" in o ? leaveLabel(o.leaveCode, o.label) : o.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {isAttendance ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label className="text-detail">In</Label>
                  <Input type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></div>
                <div className="space-y-1.5"><Label className="text-detail">Out{overnight ? " (next day)" : ""}</Label>
                  <Input type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></div>
              </div>
              <p className="text-meta text-muted-foreground">
                India time. Fill only the punch you missed; the other one stays as recorded. Hours and half-day are worked out from these times.
              </p>
            </>
          ) : leaveCode ? (
            <p className={leaveShort ? "text-detail text-destructive" : "text-meta text-muted-foreground"}>
              {leaveInfo && leaveInfo.leaveTypeId == null
                ? "This leave type isn't set up yet. Ask HR to add it under Leave settings."
                : leaveShort
                  ? `Not enough ${leaveInfo?.name} balance. Pick another option.`
                  : "One full day is deducted from this balance once approved. In/Out times aren't needed."}
            </p>
          ) : (
            <p className="text-meta text-muted-foreground">
              Your one day off this week: any day, booked up to {WEEK_OFF_PLAN_AHEAD_DAYS} days ahead. No leave is deducted. In Sales and Operations at most 2 people can be off on the same day.
            </p>
          )}

          <div className="space-y-1.5"><Label className="text-detail">Reason</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={isAttendance ? "Forgot to check out, system down…" : "Fever, family function, rotating off…"} /></div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || leaveShort} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Submit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// What a regularization asks for, in words: "Present · 9:30 AM → 6:15 PM".
// ---------------------------------------------------------------------------
export interface RegnSummaryInput {
  requestedStatus: string;
  requestedCheckIn: string | Date | null;
  requestedCheckOut: string | Date | null;
  leaveType?: { code: string; name: string } | null;
}
const STATUS_WORDS: Record<string, string> = {
  PRESENT: "Present", WFH: "Work from home", HALF_DAY: "Half day", ON_LEAVE: "Leave", WEEKEND: "Week off",
};
export function regnAsk(r: RegnSummaryInput): string {
  if (r.requestedStatus === "ON_LEAVE") return r.leaveType?.name ?? "Leave";
  if (r.requestedStatus === "WEEKEND") return "Week off";
  const label = STATUS_WORDS[r.requestedStatus] ?? r.requestedStatus;
  if (!r.requestedCheckIn && !r.requestedCheckOut) return label;
  const inT = r.requestedCheckIn ? fmtTime(r.requestedCheckIn) : "as punched";
  const outT = r.requestedCheckOut ? fmtTime(r.requestedCheckOut) : "as punched";
  return `${label} · In ${inT} → Out ${outT}`;
}
export function punchesText(p: { checkInAt: string | Date | null; checkOutAt: string | Date | null } | null | undefined): string {
  if (!p || (!p.checkInAt && !p.checkOutAt)) return "No punches";
  return `In ${fmtTime(p.checkInAt)} → Out ${fmtTime(p.checkOutAt)}`;
}

const REGN_STATUS_HUE: Record<string, "amber" | "emerald" | "red" | "slate"> = {
  PENDING: "amber", APPROVED: "emerald", REJECTED: "red", CANCELLED: "slate",
};
const REGN_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled",
};

export interface MyRegnRow extends RegnSummaryInput {
  id: string;
  date: string | Date;
  status: string;
  reason: string;
  decisionNote: string | null;
  originalRecordExisted: boolean | null;
  originalCheckIn: string | Date | null;
  originalCheckOut: string | Date | null;
}

/** The employee's own requests, with Cancel (pending) / Undo (approved). */
export function MyRegularizations({ rows }: { rows: MyRegnRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState<string | null>(null);
  if (rows.length === 0) return null;

  async function cancel(id: string) {
    setBusy(id);
    const res = await cancelRegularization(id);
    setBusy(null); setConfirming(null);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Cancelled. The day is back to how it was.");
    router.refresh();
  }

  return (
    <SectionCard title="My regularization requests" flush>
      <ul className="divide-y divide-border border-t border-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-body">
                <span className="numeric font-medium">{formatDate(r.date)}</span>
                <StatusPill label={REGN_STATUS_LABEL[r.status] ?? r.status} hue={REGN_STATUS_HUE[r.status] ?? "slate"} size="xs" />
              </div>
              <p className="text-detail">{regnAsk(r)}</p>
              {r.status === "APPROVED" && r.originalRecordExisted != null && (
                <p className="text-meta text-muted-foreground">
                  Originally: {r.originalRecordExisted ? punchesText({ checkInAt: r.originalCheckIn, checkOutAt: r.originalCheckOut }) : "no attendance"}
                </p>
              )}
              {r.decisionNote && <p className="text-meta text-muted-foreground">Note: {r.decisionNote}</p>}
            </div>
            {(r.status === "PENDING" || (r.status === "APPROVED" && r.originalRecordExisted != null)) && (
              confirming === r.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-meta text-muted-foreground">{r.status === "APPROVED" ? "Restore the original day?" : "Withdraw this request?"}</span>
                  <Button size="sm" variant="outline" onClick={() => setConfirming(null)} disabled={busy === r.id}>No</Button>
                  <Button size="sm" onClick={() => cancel(r.id)} disabled={busy === r.id} className="gap-1.5">
                    {busy === r.id && <Loader2 className="size-3.5 animate-spin" />} Yes
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setConfirming(r.id)}>
                  <Undo2 className="size-3.5" /> {r.status === "APPROVED" ? "Undo" : "Cancel"}
                </Button>
              )
            )}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
