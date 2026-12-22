"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X, Loader2, ClipboardCheck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDate } from "@/lib/utils";
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_STATUS_HUE } from "@/lib/hr/constants";
import { decideRegularization, cancelRegularization } from "@/actions/hr-attendance.actions";
import { regnAsk, punchesText } from "@/app/(dashboard)/people/attendance/_components/regularize-dialog";

interface Row {
  id: string; date: string; requestedStatus: string; reason: string;
  requestedCheckIn: string | null; requestedCheckOut: string | null;
  leaveType: { code: string; name: string } | null;
  attendanceRecord: { checkInAt: string | null; checkOutAt: string | null; status: string; workedMinutes: number } | null;
  employee: { id: string; firstName: string; lastName: string; empCode: string };
  // Present on approved rows (the day before approval).
  originalRecordExisted?: boolean | null;
  originalCheckIn?: string | null;
  originalCheckOut?: string | null;
  decidedAt?: string | null;
  // Attendance guard: past the monthly limit, and why this viewer can't decide.
  needsManagement?: boolean;
  monthCountAtRequest?: number | null;
  blockedWhy?: string | null;
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

export function RegnQueue({ rows, linkEmployee = true }: { rows: Row[]; linkEmployee?: boolean }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed p-12 text-center">
        <ClipboardCheck className="mx-auto size-8 text-muted-foreground/50" />
        <p className="mt-3 text-sm font-medium">No regularization requests</p>
        <p className="mt-1 text-body text-muted-foreground">Attendance corrections routed to you appear here.</p>
      </div>
    );
  }
  return <div className="space-y-3">{rows.map((r) => <Card key={r.id} row={r} linkEmployee={linkEmployee} />)}</div>;
}

/** HR: recently approved requests, with Undo (restores the original punches). */
export function ApprovedRegnList({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return <p className="text-body text-muted-foreground">Nothing approved in the last 45 days.</p>;
  return <div className="space-y-3">{rows.map((r) => <Card key={r.id} row={r} linkEmployee mode="approved" />)}</div>;
}

function EmployeeName({ row, link }: { row: Row; link: boolean }) {
  return (
    <>
      {link ? (
        <Link href={`/people/${row.employee.id}`} className="font-medium hover:underline">
          {row.employee.firstName} {row.employee.lastName}
        </Link>
      ) : (
        // Managers outside HR can't open /people profiles (hr:read-gated).
        <span className="font-medium">{row.employee.firstName} {row.employee.lastName}</span>
      )}
      <span className="ml-2 text-detail text-muted-foreground">{row.employee.empCode}</span>
    </>
  );
}

function Card({ row, linkEmployee, mode = "pending" }: { row: Row; linkEmployee: boolean; mode?: "pending" | "approved" }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"APPROVED" | "REJECTED" | "UNDO" | null>(null);
  const [confirmUndo, setConfirmUndo] = React.useState(false);

  async function decide(d: "APPROVED" | "REJECTED") {
    setBusy(d);
    const res = await decideRegularization(row.id, d);
    setBusy(null);
    if (!res.success) { toast.error(res.error); return; }
    router.refresh();
  }
  async function undo() {
    setBusy("UNDO");
    const res = await cancelRegularization(row.id, "Undone by HR");
    setBusy(null); setConfirmUndo(false);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Undone. The original punches are back.");
    router.refresh();
  }

  const current = mode === "approved"
    ? (row.originalRecordExisted == null ? null : row.originalRecordExisted ? { checkInAt: row.originalCheckIn ?? null, checkOutAt: row.originalCheckOut ?? null } : null)
    : row.attendanceRecord;
  const currentLabel = mode === "approved" ? "Before" : "Recorded";
  const currentStatus = mode === "pending" ? row.attendanceRecord?.status : null;

  return (
    <div className="surface-glass rounded-[22px] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div><EmployeeName row={row} link={linkEmployee} /></div>
          <div className="flex flex-wrap items-center gap-2 text-body">
            <span className="numeric">{formatDate(row.date)}</span>
            {currentStatus && (
              <StatusPill label={ATTENDANCE_STATUS_LABELS[currentStatus] ?? currentStatus} hue={(ATTENDANCE_STATUS_HUE[currentStatus] ?? "slate") as never} size="xs" />
            )}
          </div>
          <p className="text-detail">
            <span className="text-muted-foreground">{currentLabel}: </span>
            {mode === "approved" && row.originalRecordExisted == null ? "not captured (approved before this was tracked)" : punchesText(current)}
          </p>
          <p className="text-detail">
            <span className="text-muted-foreground">{mode === "approved" ? "Applied" : "Asks for"}: </span>
            <span className="font-medium">{regnAsk(row)}</span>
          </p>
          <p className="text-detail text-muted-foreground">“{row.reason}”</p>
          {mode === "pending" && row.monthCountAtRequest != null && row.monthCountAtRequest > 1 && (
            <p className={row.needsManagement ? "text-detail font-medium text-warning" : "text-detail text-muted-foreground"}>
              {ordinal(row.monthCountAtRequest)} correction this month{row.needsManagement ? ": past the limit, so Management decides" : ""}
            </p>
          )}
        </div>
        {mode === "pending" && row.blockedWhy ? (
          <p className="max-w-[16rem] text-detail text-muted-foreground">{row.blockedWhy}</p>
        ) : mode === "pending" ? (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="gap-1.5" disabled={!!busy} onClick={() => decide("REJECTED")}>
              {busy === "REJECTED" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Reject
            </Button>
            <Button size="sm" className="gap-1.5" disabled={!!busy} onClick={() => decide("APPROVED")}>
              {busy === "APPROVED" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Approve
            </Button>
          </div>
        ) : row.originalRecordExisted == null ? null : confirmUndo ? (
          <div className="flex items-center gap-2">
            <span className="text-meta text-muted-foreground">Restore the original day?</span>
            <Button size="sm" variant="outline" onClick={() => setConfirmUndo(false)} disabled={!!busy}>No</Button>
            <Button size="sm" onClick={undo} disabled={!!busy} className="gap-1.5">
              {busy === "UNDO" && <Loader2 className="size-3.5 animate-spin" />} Yes, undo
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setConfirmUndo(true)}>
            <Undo2 className="size-3.5" /> Undo
          </Button>
        )}
      </div>
    </div>
  );
}
