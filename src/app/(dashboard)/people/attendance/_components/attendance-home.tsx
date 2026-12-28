"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, MapPin, LogIn, LogOut, Loader2, Clock, UserCog, CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { FileUpload } from "@/components/ui/file-upload";
import { formatDate } from "@/lib/utils";
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_STATUS_HUE } from "@/lib/hr/constants";
import { checkIn, checkOut, markAttendanceManually, startPunch } from "@/actions/hr-attendance.actions";
import { PunchCameraDialog, type PunchSession } from "./punch-camera-dialog";
import { PunchDetails, PunchDetailsDialog, type PunchDay } from "./punch-details";
import { RegularizeDialog, MyRegularizations, type MyRegnRow } from "./regularize-dialog";

interface Rec {
  id: string; date: string; checkInAt: string | null; checkOutAt: string | null;
  status: string; workedMinutes: number; isRegularized: boolean;
}
interface Stats { presentDays: number; halfDays: number; totalHours: number }
interface EmployeeOption { id: string; firstName: string; lastName: string; empCode: string }
type VisitType = "OFFICE" | "FIELD" | "CLIENT";
const VISIT_TYPE_LABELS: Record<VisitType, string> = { OFFICE: "Office visit", FIELD: "Field visit", CLIENT: "Client visit" };

function fmtTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
}
/** The record's calendar day (stored at UTC midnight) as YYYY-MM-DD. */
function dayOf(date: string | Date): string {
  return new Date(date).toISOString().slice(0, 10);
}
function fmtDur(min: number) {
  if (!min) return "—";
  const h = Math.floor(min / 60), m = min % 60;
  return `${h}h ${m}m`;
}

export function AttendanceHome({
  today, records, stats, canMarkManually = false, employees = [], regularizations = [],
}: {
  today: Rec | null; records: Rec[]; stats: Stats;
  canMarkManually?: boolean; employees?: EmployeeOption[];
  regularizations?: MyRegnRow[];
}) {
  const [viewing, setViewing] = React.useState<PunchDay | null>(null);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <CheckInCard today={today} />
        {/* Three stat tiles stay side-by-side even at 375px — they are short
         * numbers, and stacking them would push the month table below the fold
         * on the screen staff open most. The tiles shrink their padding instead. */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <Stat label="Present (mo.)" value={stats.presentDays} />
          <Stat label="Half days" value={stats.halfDays} />
          <Stat label="Hours logged" value={`${stats.totalHours}h`} />
        </div>
      </div>

      <div className="overflow-hidden surface-glass rounded-[22px]">
        {/* "Mark manually" + "Regularize" together are wider than 375px minus the
         * title, so the action pair drops to its own line on a phone. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3">
          <span className="text-body font-semibold">This month</span>
          <div className="flex items-center gap-2">
            {canMarkManually && <MarkManuallyDialog employees={employees} />}
            <RegularizeDialog />
          </div>
        </div>
        {records.length === 0 ? (
          <EmptyState
            icon={<CalendarClock className="size-5" />}
            title="Nothing recorded this month"
            description="Your check-ins and check-outs will appear here as soon as you punch in."
          />
        ) : (
          /* Five columns will not fit 375px. Cells tighten to px-2.5 on a phone
           * so the whole row fits without the container's scroll kicking in for
           * a typical record; desktop keeps the roomier px-4. */
          <Table className="[&_td]:px-2.5 [&_th]:px-2.5 sm:[&_td]:px-4 sm:[&_th]:px-4">
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>In</TableHead>
                <TableHead>Out</TableHead>
                <TableHead className="text-right">Worked</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:py-3.5">
              {records.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="numeric text-detail whitespace-nowrap">
                    {r.checkInAt ? (
                      <button
                        type="button"
                        onClick={() => setViewing({ day: dayOf(r.date) })}
                        title="See the photo and place"
                        className="inline-flex flex-col items-start gap-1 font-medium text-primary hover:underline sm:flex-row sm:items-center sm:gap-1.5"
                      >
                        {formatDate(r.date)} <Camera className="size-3.5" />
                      </button>
                    ) : formatDate(r.date)}
                  </TableCell>
                  <TableCell className="numeric text-detail">{fmtTime(r.checkInAt)}</TableCell>
                  <TableCell className="numeric text-detail">{fmtTime(r.checkOutAt)}</TableCell>
                  <TableCell className="numeric text-right text-detail font-medium">{fmtDur(r.workedMinutes)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <StatusPill label={ATTENDANCE_STATUS_LABELS[r.status]} hue={ATTENDANCE_STATUS_HUE[r.status] as never} size="xs" />
                      {r.isRegularized && <span className="text-meta text-muted-foreground">(regularized)</span>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <MyRegularizations rows={regularizations} />
      <PunchDetailsDialog target={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="surface-glass rounded-[22px] p-3 sm:p-5">
      <div className="text-meta uppercase leading-tight tracking-wide text-muted-foreground sm:text-meta">{label}</div>
      <div className="numeric mt-2 text-title font-semibold leading-none sm:mt-2.5 sm:text-h2">{value}</div>
    </div>
  );
}

// Browser fix worse than this (in metres) will be flagged by the server; we use
// it purely to pre-warn the user. The 100 m rule itself is enforced server-side.
const POOR_FIX_M = 100;

interface Pos { lat?: number; lng?: number; accuracyM?: number }

function CheckInCard({ today }: { today: Rec | null }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [visitType, setVisitType] = React.useState<VisitType>("OFFICE");
  const [pos, setPos] = React.useState<Pos | null>(null);
  const [selfieUrl, setSelfieUrl] = React.useState<string | null>(null);
  // Photo + location punch: set when the server says this person needs it.
  const [guarded, setGuarded] = React.useState<{ kind: "IN" | "OUT"; session: PunchSession } | null>(null);
  const [guardOn, setGuardOn] = React.useState(false);

  // Know up front whether the photo + location punch applies, to hide the old controls.
  React.useEffect(() => {
    let live = true;
    startPunch().then((r) => { if (live && r.success) setGuardOn(r.data.guard); }).catch(() => {});
    return () => { live = false; };
  }, []);

  /** Ask the server first: if photo + location is required, open the camera. */
  async function openGuard(kind: "IN" | "OUT"): Promise<boolean> {
    const r = await startPunch();
    if (!r.success) { setMsg(r.error); return true; }
    setGuardOn(r.data.guard);
    if (!r.data.guard || !r.data.token) return false;
    setGuarded({ kind, session: { token: r.data.token, serverNowMs: r.data.serverNowMs, name: r.data.name, minAwayReason: r.data.minAwayReason } });
    return true;
  }

  const checkedIn = !!today?.checkInAt;
  const checkedOut = !!today?.checkOutAt;
  const needsGps = visitType !== "CLIENT";
  const done = checkedIn && checkedOut;
  const poorFix = pos?.accuracyM != null && pos.accuracyM > POOR_FIX_M;

  function getPosition(): Promise<Pos> {
    return new Promise((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          // Required for a verified punch — a missing/poor fix gets flagged server-side.
          accuracyM: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : undefined,
        }),
        () => resolve({}),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }

  // Acquire a fix ahead of the punch so we can show live accuracy and pre-warn
  // on a poor fix. Only while there's still a punch to make, and only when a
  // geo-tag is expected (Office/Field). Never blocks the UI — a denial resolves
  // to no coords and the punch degrades to an unverified/flagged one server-side.
  React.useEffect(() => {
    if (done || !needsGps) { setPos(null); return; }
    let active = true;
    getPosition().then((p) => { if (active && (p.lat != null || p.lng != null)) setPos(p); });
    return () => { active = false; };
  }, [needsGps, done]);

  async function doCheckIn() {
    setBusy(true); setMsg(null);
    if (await openGuard("IN")) { setBusy(false); return; }
    // Client visits need no geo-tag; Office/Field capture GPS for verification.
    // Reuse the pre-acquired fix if we have one, else grab a fresh one.
    const p = needsGps ? (pos ?? await getPosition()) : {};
    const res = await checkIn({
      lat: p.lat, lng: p.lng, accuracyM: p.accuracyM,
      selfieUrl: selfieUrl ?? undefined,
      visitType,
    });
    setBusy(false);
    if (res.success) {
      const d = res.data;
      const detail = d.visitType === "CLIENT"
        ? " (client visit)"
        : d.flagged
          ? " — location not verified, flagged for review"
          : d.locationVerified
            ? ` — location match verified${d.siteName ? ` at ${d.siteName}` : ""}`
            : "";
      setMsg(`Checked in${detail}.`);
      setSelfieUrl(null);
      router.refresh();
    } else setMsg(res.error);
  }
  async function doCheckOut() {
    setBusy(true); setMsg(null);
    if (await openGuard("OUT")) { setBusy(false); return; }
    // Check-out is geo-verified too now. Attempt a fix (optional) — a denial or
    // timeout still lets the punch through; the server flags it if unverified.
    const p = pos ?? await getPosition();
    const res = await checkOut({ lat: p.lat, lng: p.lng, accuracyM: p.accuracyM });
    setBusy(false);
    if (res.success) {
      const d = res.data;
      const hrs = Math.round(d.workedMinutes / 60 * 10) / 10;
      const detail = d.flagged
        ? " — location not verified, flagged for review"
        : d.locationVerified
          ? " — location verified"
          : "";
      setMsg(`Checked out — ${hrs}h logged${detail}.`);
      router.refresh();
    } else setMsg(res.error);
  }

  return (
    <div className="surface-glass rounded-[22px] p-4 sm:p-5">
      <PunchCameraDialog
        open={!!guarded}
        onOpenChange={(v) => { if (!v) setGuarded(null); }}
        kind={guarded?.kind ?? "IN"}
        session={guarded?.session ?? null}
        submit={(p) => (guarded?.kind === "OUT" ? checkOut(p) : checkIn({ ...p, visitType: "OFFICE" }))}
        onDone={(m) => { setMsg(m); router.refresh(); }}
      />
      <div className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Clock className="size-3.5" /> Today
      </div>
      {/* Wraps at 375px: in-time + out-time + the status pill overflow a phone
       * row, and an un-wrapped flex would push the pill off the card edge. */}
      <div className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-3">
        <div>
          <div className="text-meta uppercase tracking-wide text-muted-foreground">Check-in</div>
          <div className="numeric mt-1 text-title font-semibold leading-none">{fmtTime(today?.checkInAt ?? null)}</div>
        </div>
        <div>
          <div className="text-meta uppercase tracking-wide text-muted-foreground">Check-out</div>
          <div className="numeric mt-1 text-title font-semibold leading-none">{fmtTime(today?.checkOutAt ?? null)}</div>
        </div>
        {today && (
          <div className="ml-auto">
            <StatusPill label={ATTENDANCE_STATUS_LABELS[today.status]} hue={ATTENDANCE_STATUS_HUE[today.status] as never} size="sm" />
          </div>
        )}
      </div>
      {!checkedIn && !guardOn && (
        <div className="mt-4 space-y-1.5">
          <Label className="text-meta text-muted-foreground">Visit type</Label>
          <Select value={visitType} onValueChange={(v) => setVisitType(v as VisitType)}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(VISIT_TYPE_LABELS) as VisitType[]).map((t) => (
                <SelectItem key={t} value={t}>{VISIT_TYPE_LABELS[t]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2 pt-1">
            <FileUpload
              accept="image/*"
              maxMB={1}
              label={selfieUrl ? "Retake selfie" : "Add selfie"}
              onUploaded={(dataUrl) => setSelfieUrl(dataUrl)}
            />
            {selfieUrl
              ? <span className="text-meta font-medium text-success">Selfie attached ✓</span>
              : <span className="text-meta text-muted-foreground">Optional</span>}
          </div>
        </div>
      )}
      <div className="mt-4">
        {/* The punch button is the single reason most staff open this app on a
         * phone, so it gets more than the 44px tap floor: a 52px hero target at
         * phone width, reverting to normal button density from sm: up. */}
        {!checkedIn ? (
          <Button onClick={doCheckIn} disabled={busy} className="h-13 w-full gap-1.5 text-copy sm:h-9 sm:text-body">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <LogIn className="size-4" />} Check in
          </Button>
        ) : !checkedOut ? (
          <Button onClick={doCheckOut} disabled={busy} variant="outline" className="h-13 w-full gap-1.5 text-copy sm:h-9 sm:text-body">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />} Check out
          </Button>
        ) : (
          <div className="rounded-lg bg-success/10 py-2 text-center text-body font-medium text-success">
            All done for today ✓
          </div>
        )}
      </div>
      {guardOn ? (
        <p className="mt-2 flex items-center gap-1 text-meta text-muted-foreground">
          <MapPin className="size-3" /> A photo and your location are needed to check in and out. The time is the server&apos;s.
        </p>
      ) : needsGps ? (
        <p className="mt-2 flex items-center gap-1 text-meta text-muted-foreground">
          <MapPin className="size-3" /> Location is captured to verify on-site attendance.
        </p>
      ) : (
        <p className="mt-2 flex items-center gap-1 text-meta text-muted-foreground">
          <MapPin className="size-3" /> Client visit — no location tag required.
        </p>
      )}
      {!guardOn && needsGps && !done && pos?.accuracyM != null && (
        <p className={`mt-1 text-meta ${poorFix ? "text-warning" : "text-muted-foreground"}`}>
          Location accuracy: ±{Math.round(pos.accuracyM)}m
          {poorFix && ` — this punch will be flagged for review.`}
        </p>
      )}
      {msg && <p className="mt-1.5 text-detail text-muted-foreground">{msg}</p>}
      {/* What was captured, so a punch never ends in an empty screen. */}
      {today?.checkInAt && (
        <div className="mt-4 border-t pt-4">
          <PunchDetails day={dayOf(today.date)} version={`${new Date(today.checkInAt).getTime()}:${today.checkOutAt ? new Date(today.checkOutAt).getTime() : ""}`} />
        </div>
      )}
    </div>
  );
}

// HR-only: enter/override a day's attendance from the backend.
const MANUAL_STATUS_OPTIONS = ["PRESENT", "ABSENT", "HALF_DAY", "WFH", "ON_LEAVE", "HOLIDAY"];

function MarkManuallyDialog({ employees }: { employees: EmployeeOption[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [employeeId, setEmployeeId] = React.useState("");
  const [date, setDate] = React.useState("");
  const [status, setStatus] = React.useState("PRESENT");
  const [note, setNote] = React.useState("");

  async function submit() {
    setError(null);
    if (!employeeId) { setError("Pick an employee."); return; }
    if (!date) { setError("Pick the date."); return; }
    setSaving(true);
    const res = await markAttendanceManually({ employeeId, date, status, note: note || undefined });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false); setEmployeeId(""); setDate(""); setStatus("PRESENT"); setNote("");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5"><UserCog className="size-3.5" /> Mark manually</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark attendance manually</DialogTitle>
          <DialogDescription>HR entry: set or override a day&apos;s attendance. When photo and location attendance is on, give a reason; someone else then checks the day.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label className="text-detail">Employee</Label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.empCode})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label className="text-detail">Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-detail">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {MANUAL_STATUS_OPTIONS.map((s) => <SelectItem key={s} value={s}>{ATTENDANCE_STATUS_LABELS[s]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label className="text-detail">Reason</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Manual entry reason…" /></div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
