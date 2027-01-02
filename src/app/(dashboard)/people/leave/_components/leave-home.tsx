"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Loader2, CalendarOff, X, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDate } from "@/lib/utils";
import { LEAVE_STATUS_HUE, LEAVE_STATUS_LABELS } from "@/lib/hr/constants";
import { applyLeave, cancelLeave } from "@/actions/hr-leave.actions";
import { LeaveApplyCalendar } from "./leave-apply-calendar";
import { StatTile } from "@/components/ui/stat-tile";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";
import { LEAVE_APPLY_EVENT } from "./leave-apply-button";
import { LOOK_BUTTON_MAIN, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { INDIA_TZ } from "@/lib/india-time";

interface LeaveType { id: string; name: string; code: string; color: string; allowHalfDay: boolean }
interface Balance {
  id: string; entitled: number; carriedForward: number; used: number; pending: number;
  leaveType: { id: string; name: string; code: string; color: string };
}
interface RequestRow {
  id: string; startDate: string; endDate: string; days: number; status: string; reason: string | null;
  appliedOnTime: boolean | null;
  leaveType: { name: string; code: string; color: string };
  approver: { firstName: string; lastName: string } | null;
}

// 25th-cutoff punctuality badge: green "On time", red "Late", nothing for legacy (null).
function PunctualityBadge({ onTime }: { onTime: boolean | null }) {
  if (onTime == null) return null;
  return onTime ? (
    <span className="inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-meta font-medium text-success">On time</span>
  ) : (
    <span className="inline-flex items-center rounded-full bg-destructive/10 px-2 py-0.5 text-meta font-medium text-destructive">Late</span>
  );
}
interface HolidayItem { id: string; name: string; date: string }

// The switch on "My leave requests" (the owner's design: All, Pending,
// Approved, Declined). It only narrows the rows already on the page.
// "Closed" holds both rejected and cancelled requests.
type RequestFilter = "ALL" | "PENDING" | "APPROVED" | "CLOSED";
const REQUEST_FILTERS: { value: RequestFilter; label: string; has: (status: string) => boolean }[] = [
  { value: "ALL", label: "All", has: () => true },
  { value: "PENDING", label: "Pending", has: (s) => s === "PENDING" },
  { value: "APPROVED", label: "Approved", has: (s) => s === "APPROVED" },
  { value: "CLOSED", label: "Closed", has: (s) => s === "REJECTED" || s === "CANCELLED" },
];

export function LeaveHome({
  balances, requests, types, holidays = [], applyInHeading = false, filterRequests = false,
}: {
  balances: Balance[]; requests: RequestRow[]; types: LeaveType[]; holidays?: HolidayItem[];
  /**
   * True when the page draws <LeaveApplyButton /> in its heading. Otherwise
   * the "Apply for leave" button is drawn here, above the balances.
   */
  applyInHeading?: boolean;
  /** Draw the All / Pending / Approved / Closed switch on "My leave requests". */
  filterRequests?: boolean;
}) {
  const [filter, setFilter] = React.useState<RequestFilter>("ALL");
  const activeFilter = REQUEST_FILTERS.find((f) => f.value === filter) ?? REQUEST_FILTERS[0];
  const shownRequests = filterRequests ? requests.filter((r) => activeFilter.has(r.status)) : requests;
  const bookedThisYear = balances.reduce((s, b) => s + b.used, 0);
  const pendingTotal = balances.reduce((s, b) => s + b.pending, 0);

  // Controlled apply dialog so the calendar can open it prefilled with a range.
  const [applyOpen, setApplyOpen] = React.useState(false);
  const [seed, setSeed] = React.useState<{ start?: string; end?: string }>({});

  function openApply(start?: string, end?: string) {
    setSeed({ start, end });
    setApplyOpen(true);
  }

  // "Apply for leave" sits in the page heading (LeaveApplyButton) and asks for
  // the dialog with this event.
  React.useEffect(() => {
    const open = () => { setSeed({}); setApplyOpen(true); };
    window.addEventListener(LEAVE_APPLY_EVENT, open);
    return () => window.removeEventListener(LEAVE_APPLY_EVENT, open);
  }, []);

  return (
    <div className="space-y-5">
      {!applyInHeading && (
        <div className="flex justify-end">
          <button type="button" className={LOOK_BUTTON_MAIN} onClick={() => openApply()}><Plus className="size-4" aria-hidden /> Apply for leave</button>
        </div>
      )}

      {/* One tile per leave type (the days left, then what they are out of),
        * then the days still waiting for a decision. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {balances.map((b) => {
          const total = b.entitled + b.carriedForward;
          const available = total - b.used - b.pending;
          return (
            <StatTile
              key={b.id}
              label={b.leaveType.name}
              value={`${available} ${available === 1 ? "day" : "days"}`}
              sub={`${b.leaveType.code} · of ${total} · ${b.used} booked${b.pending > 0 ? ` · ${b.pending} pending` : ""}`}
            />
          );
        })}
        <StatTile
          label="Pending"
          value={`${pendingTotal} ${pendingTotal === 1 ? "day" : "days"}`}
          sub={`Waiting for approval · ${bookedThisYear} booked this year`}
        />
      </div>

      {/* Click-to-apply calendar + upcoming holidays */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <LeaveApplyCalendar onSelectRange={(start, end) => openApply(start, end)} />
        </div>

        <SectionCard title="Upcoming holidays" flush>
          {holidays.length === 0 ? (
            <EmptyState
              icon={<PartyPopper />}
              title="No holidays coming up"
              description="HR adds public holidays under Leave set-up. They are then left out when your leave days are counted."
            />
          ) : (
            holidays.map((h) => (
              <ListRow
                key={h.id}
                lead={<IconTile tone="gold"><PartyPopper /></IconTile>}
                title={h.name}
                sub={new Date(h.date).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: INDIA_TZ })}
              />
            ))
          )}
        </SectionCard>
      </div>

      <ApplyLeaveDialog
        types={types}
        open={applyOpen}
        onOpenChange={setApplyOpen}
        initialStart={seed.start}
        initialEnd={seed.end}
      />

      <SectionCard
        title="My leave requests"
        flush
        action={
          filterRequests && requests.length > 0 ? (
            <div role="group" aria-label="Show requests" className={LOOK_SWITCH}>
              {REQUEST_FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={cn(LOOK_SWITCH_ITEM, filter === f.value && LOOK_SWITCH_ON)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          ) : undefined
        }
      >
        {requests.length === 0 ? (
          <EmptyState
            icon={<CalendarOff className="size-5" />}
            title="No leave requests yet"
            description="Use “Apply for leave”, or pick the days on the calendar. Weekends and public holidays are left out for you."
          />
        ) : shownRequests.length === 0 ? (
          <EmptyState
            icon={<CalendarOff className="size-5" />}
            title={`No ${activeFilter.label.toLowerCase()} requests`}
            description="Choose “All” to see every request you have made."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead className="text-right">Days</TableHead>
                <TableHead>Approver</TableHead>
                <TableHead>Status</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shownRequests.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><StatusPill label={r.leaveType.code} hue={r.leaveType.color as never} size="xs" /></TableCell>
                  {/* Free-text reason in a whitespace-nowrap cell used to widen
                    * the table to the length of the sentence. Cap and wrap it. */}
                  <TableCell className="max-w-[220px] whitespace-normal text-body">
                    <span className="whitespace-nowrap"><span className="numeric text-detail">{formatDate(r.startDate)}</span>{r.endDate !== r.startDate ? ` → ${formatDate(r.endDate)}` : ""}</span>
                    {r.reason && <div className="text-detail break-words text-muted-foreground">{r.reason}</div>}
                  </TableCell>
                  <TableCell className="numeric text-right font-medium">{r.days}</TableCell>
                  <TableCell>
                    {r.approver ? `${r.approver.firstName} ${r.approver.lastName}` : "HR"}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <StatusPill label={LEAVE_STATUS_LABELS[r.status]} hue={LEAVE_STATUS_HUE[r.status] as never} size="xs" />
                      <PunctualityBadge onTime={r.appliedOnTime} />
                    </div>
                  </TableCell>
                  <TableCell>
                    {(r.status === "PENDING" || r.status === "APPROVED") && <CancelButton id={r.id} />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}

function CancelButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      variant="ghost" size="sm" className="gap-1 text-muted-foreground hover:text-destructive md:h-7"
      disabled={busy}
      onClick={async () => { setBusy(true); await cancelLeave(id); setBusy(false); router.refresh(); }}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Cancel
    </Button>
  );
}

function ApplyLeaveDialog({
  types, open, onOpenChange, initialStart, initialEnd,
}: {
  types: LeaveType[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialStart?: string;
  initialEnd?: string;
}) {
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [leaveTypeId, setLeaveTypeId] = React.useState("");
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [startPart, setStartPart] = React.useState("FULL");
  const [endPart, setEndPart] = React.useState("FULL");
  const [reason, setReason] = React.useState("");

  // Seed / reset the form each time the dialog opens (dates come from the
  // calendar selection when present, otherwise a blank form).
  React.useEffect(() => {
    if (open) {
      setStartDate(initialStart ?? "");
      setEndDate(initialEnd ?? initialStart ?? "");
      setStartPart("FULL");
      setEndPart("FULL");
      setError(null);
    }
  }, [open, initialStart, initialEnd]);

  const selected = types.find((t) => t.id === leaveTypeId);
  const singleDay = startDate && startDate === endDate;

  async function submit() {
    setError(null);
    if (!leaveTypeId) { setError("Pick a leave type."); return; }
    if (!startDate || !endDate) { setError("Pick the dates."); return; }
    setSaving(true);
    const res = await applyLeave({
      leaveTypeId, startDate, endDate,
      startPart: startPart as never, endPart: singleDay ? (startPart as never) : (endPart as never),
      reason: reason || undefined,
    });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    onOpenChange(false);
    setLeaveTypeId(""); setStartDate(""); setEndDate(""); setStartPart("FULL"); setEndPart("FULL"); setReason("");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Apply for leave</DialogTitle>
          <DialogDescription>Weekends and holidays are excluded automatically.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Leave type</Label>
            <Select value={leaveTypeId} onValueChange={setLeaveTypeId}>
              <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
              <SelectContent>
                {types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} ({t.code})</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label className="text-detail">From</Label>
              <Input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); if (!endDate) setEndDate(e.target.value); }} /></div>
            <div className="space-y-1.5"><Label className="text-detail">To</Label>
              <Input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} /></div>
          </div>
          {selected?.allowHalfDay && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-detail">{singleDay ? "Day" : "First day"}</Label>
                <Select value={startPart} onValueChange={setStartPart}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="FULL">Full day</SelectItem>
                    <SelectItem value="SECOND_HALF">{singleDay ? "Second half" : "Second half only"}</SelectItem>
                    {singleDay && <SelectItem value="FIRST_HALF">First half</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              {!singleDay && (
                <div className="space-y-1.5">
                  <Label className="text-detail">Last day</Label>
                  <Select value={endPart} onValueChange={setEndPart}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="FULL">Full day</SelectItem>
                      <SelectItem value="FIRST_HALF">First half only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-detail">Reason (optional)</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Family function, travel…" />
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Submit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
