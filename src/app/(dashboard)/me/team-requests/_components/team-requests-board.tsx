"use client";

// ============================================================
// /me/team-requests: the two queues waiting on this manager (leave requests and
// attendance corrections) drawn as ONE "Requests" list, with the counts above
// it. Same data and the same two server actions as the HR queues
// (ApprovalQueue, RegnQueue): only the layout is this page's own.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X, Loader2, CalendarCheck2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard, Face } from "@/components/ui/list-card";
import { StatusPill } from "@/components/shared/status-pill";
import { cn, formatDate } from "@/lib/utils";
import { ATTENDANCE_STATUS_LABELS } from "@/lib/hr/constants";
import { decideLeave } from "@/actions/hr-leave.actions";
import { decideRegularization } from "@/actions/hr-attendance.actions";
import { regnAsk, punchesText } from "@/app/(dashboard)/people/attendance/_components/regularize-dialog";
import {
  LOOK_ROW_NAME, LOOK_ROW_SUB, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON,
} from "@/lib/ui/workspace-look";

// When a request was sent, as India's day (a real moment: on UTC the server named the day before for a request
// sent between midnight and 5:30 am, and the browser then changed it).
const ASKED_DAY = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
function askedDay(value: Date | string): string {
  return ASKED_DAY.format(new Date(value));
}

interface Person { id: string; firstName: string; lastName: string; empCode: string }

export interface LeaveRow {
  id: string; startDate: string; endDate: string; days: number; reason: string | null;
  appliedOnTime: boolean | null;
  createdAt?: string | Date;
  leaveType: { name: string; code: string; color: string };
  employee: Person;
}

export interface RegnRow {
  id: string; date: string; requestedStatus: string; reason: string;
  requestedCheckIn: string | null; requestedCheckOut: string | null;
  createdAt?: string | Date;
  leaveType: { code: string; name: string } | null;
  attendanceRecord: { checkInAt: string | null; checkOutAt: string | null; status: string; workedMinutes: number } | null;
  employee: Person;
  // Attendance guard: past the monthly limit, and why this viewer can't decide.
  needsManagement?: boolean;
  monthCountAtRequest?: number | null;
  blockedWhy?: string | null;
}

type Filter = "all" | "leave" | "attendance";

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const fullName = (p: Person) => `${p.firstName} ${p.lastName}`.trim();

// The columns of the list on a laptop; on a phone each request stacks.
const COLS = "xl:grid xl:grid-cols-[minmax(0,1fr)_128px_132px_340px] xl:items-center xl:gap-x-5";
const PAD = "px-[15px] sm:px-[22px]";

export function TeamRequestsBoard({
  leave, regn, showLeave, showAttendance, linkEmployee,
}: {
  leave: LeaveRow[]; regn: RegnRow[];
  /** The leave / attendance features are on (a switched-off one has no tile, no tab and no rows). */
  showLeave: boolean; showAttendance: boolean;
  /** Employee profile links point into /people, which only hr:read can open. */
  linkEmployee: boolean;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const both = showLeave && showAttendance;
  const total = leave.length + regn.length;

  const leaveDays = leave.reduce((s, r) => s + Number(r.days || 0), 0);
  const pastLimit = regn.filter((r) => r.needsManagement).length;
  // Both queues arrive oldest first, so the oldest request is one of the two heads.
  const oldest = [leave[0]?.createdAt, regn[0]?.createdAt]
    .filter((d): d is string | Date => d != null)
    .map((d) => new Date(d))
    .sort((a, b) => a.getTime() - b.getTime())[0];

  const shownLeave = filter === "attendance" ? [] : leave;
  const shownRegn = filter === "leave" ? [] : regn;
  const shown = shownLeave.length + shownRegn.length;

  const options: { value: Filter; label: string; count: number }[] = [
    { value: "all", label: "All", count: total },
    { value: "leave", label: "Leave", count: leave.length },
    { value: "attendance", label: "Attendance", count: regn.length },
  ];

  const tileButton = (value: Filter, label: string, tile: React.ReactNode) => (
    <button
      type="button"
      onClick={() => setFilter(value)}
      aria-pressed={filter === value}
      aria-label={`Show ${label}`}
      className="block w-full rounded-[13px] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring sm:rounded-[15px]"
    >
      {tile}
    </button>
  );

  return (
    <>
      <div className={cn("grid grid-cols-2 gap-3 lg:gap-4", both ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
        {both && tileButton("all", "all requests", (
          <StatTile
            label="Waiting for you"
            value={total}
            sub={total === 0 ? "Nothing to decide" : oldest ? `Oldest asked on ${askedDay(oldest)}` : "To approve or reject"}
          />
        ))}
        {showLeave && tileButton("leave", "leave requests", (
          <StatTile
            label="Leave requests"
            value={leave.length}
            sub={leave.length === 0 ? "None waiting" : `${plural(leaveDays, "day", "days")} asked in all`}
          />
        ))}
        {showAttendance && tileButton("attendance", "attendance corrections", (
          <StatTile
            label="Attendance corrections"
            value={regn.length}
            sub={regn.length === 0 ? "None waiting" : pastLimit > 0 ? `${pastLimit} past the monthly limit` : "Missed or wrong punches"}
          />
        ))}
      </div>

      <SectionCard
        title="Requests"
        flush
        action={both ? (
          <div role="group" aria-label="Show requests by kind" className={LOOK_SWITCH}>
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                aria-pressed={filter === o.value}
                onClick={() => setFilter(o.value)}
                className={cn(LOOK_SWITCH_ITEM, filter === o.value && LOOK_SWITCH_ON)}
              >
                {o.label}
                <span className="tabular-nums opacity-70">{o.count}</span>
              </button>
            ))}
          </div>
        ) : undefined}
      >
        {shown === 0 ? (
          <EmptyState
            icon={<CalendarCheck2 />}
            title={total === 0 ? "Nothing waiting for you" : filter === "leave" ? "No leave requests waiting" : "No attendance corrections waiting"}
            description={
              total === 0
                ? "When someone who reports to you asks for leave or an attendance correction, it shows here for you to approve or reject."
                : "Pick All to see the other requests that are waiting for you."
            }
            action={total > 0 ? <Button variant="outline" onClick={() => setFilter("all")}>Show all requests</Button> : undefined}
          />
        ) : (
          <>
            <div
              aria-hidden
              className={cn(
                "hidden h-[41px] border-y border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] text-[11.25px] font-[650] uppercase tracking-[0.038em] text-[#756972] dark:text-muted-foreground",
                COLS, PAD,
              )}
            >
              <span>Request</span>
              <span>Dates</span>
              <span>Status</span>
              <span className="text-right">Your decision</span>
            </div>
            <ul className="divide-y divide-[color:var(--look-rule,var(--border))] border-t border-[color:var(--look-rule,var(--border))] xl:border-t-0">
              {shownLeave.map((r) => <LeaveItem key={`l-${r.id}`} row={r} linkEmployee={linkEmployee} />)}
              {shownRegn.map((r) => <RegnItem key={`r-${r.id}`} row={r} linkEmployee={linkEmployee} />)}
            </ul>
          </>
        )}
      </SectionCard>
    </>
  );
}

function Who({ person, link, what }: { person: Person; link: boolean; what: string }) {
  const name = fullName(person);
  return (
    <span className={LOOK_ROW_NAME}>
      {link ? (
        <Link href={`/people/${person.id}`} className="rounded-[4px] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{name}</Link>
      ) : (
        // Managers outside HR can't open /people profiles (hr:read-gated).
        name
      )}
      <span className="font-[520] text-muted-foreground"> · {what}</span>
    </span>
  );
}

function LeaveItem({ row, linkEmployee }: { row: LeaveRow; linkEmployee: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"APPROVED" | "REJECTED" | null>(null);
  const [note, setNote] = React.useState("");

  async function decide(decision: "APPROVED" | "REJECTED") {
    setBusy(decision);
    const res = await decideLeave(row.id, decision, note || undefined);
    if (!res.success) {
      toast.error(res.error);
      setBusy(null);
      return;
    }
    setBusy(null);
    router.refresh();
  }

  const name = fullName(row.employee);
  const oneDay = row.endDate === row.startDate || formatDate(row.endDate) === formatDate(row.startDate);

  return (
    <li className={cn("flex flex-col gap-3 py-4", COLS, PAD)}>
      <div className="flex min-w-0 items-start gap-[11px]">
        <Face name={name} />
        <div className="min-w-0">
          <Who person={row.employee} link={linkEmployee} what={row.leaveType.name} />
          <span className={cn(LOOK_ROW_SUB, "flex flex-wrap items-center gap-x-2 gap-y-1")}>
            <span className="numeric">{row.employee.empCode}</span>
            <StatusPill label={row.leaveType.code} hue={row.leaveType.color as never} size="xs" />
            <span className="tabular-nums">{plural(Number(row.days), "day", "days")}</span>
          </span>
          {row.reason && <span className={LOOK_ROW_SUB}>“{row.reason}”</span>}
        </div>
      </div>
      <div className="text-[13px] tabular-nums text-[color:var(--look-cell,var(--foreground))] max-xl:pl-[45px]">
        <span className="whitespace-nowrap">{formatDate(row.startDate)}</span>
        {!oneDay && <> <span className="whitespace-nowrap"><span className="text-muted-foreground">to</span> {formatDate(row.endDate)}</span></>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 max-xl:pl-[45px]">
        <Badge variant="gold" dot>Pending</Badge>
        {/* 25th-cutoff punctuality: "On time", "Late", nothing for older requests. */}
        {row.appliedOnTime != null && (
          row.appliedOnTime ? <Badge variant="teal">On time</Badge> : <Badge variant="red">Late</Badge>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 max-xl:pl-[45px] xl:flex-nowrap xl:justify-end">
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          aria-label={`Note for ${name}'s leave request (optional)`}
          className="h-9 min-w-0 basis-full text-[13px] xl:w-32 xl:flex-none xl:basis-auto"
        />
        <Button variant="outline" size="sm" className="gap-1.5" disabled={!!busy} onClick={() => decide("REJECTED")}>
          {busy === "REJECTED" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Reject
        </Button>
        <Button size="sm" className="gap-1.5" disabled={!!busy} onClick={() => decide("APPROVED")}>
          {busy === "APPROVED" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Approve
        </Button>
      </div>
    </li>
  );
}

function RegnItem({ row, linkEmployee }: { row: RegnRow; linkEmployee: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"APPROVED" | "REJECTED" | null>(null);

  async function decide(d: "APPROVED" | "REJECTED") {
    setBusy(d);
    const res = await decideRegularization(row.id, d);
    setBusy(null);
    if (!res.success) { toast.error(res.error); return; }
    router.refresh();
  }

  const name = fullName(row.employee);
  const recorded = row.attendanceRecord?.status;
  const nth = row.monthCountAtRequest != null && row.monthCountAtRequest > 1 ? row.monthCountAtRequest : null;

  return (
    <li className={cn("flex flex-col gap-3 py-4", COLS, PAD)}>
      <div className="flex min-w-0 items-start gap-[11px]">
        <Face name={name} />
        <div className="min-w-0">
          <Who person={row.employee} link={linkEmployee} what="attendance correction" />
          <span className={LOOK_ROW_SUB}>
            <span className="numeric">{row.employee.empCode}</span>
            {" · "}Asks for: <span className="font-[600] text-foreground">{regnAsk(row)}</span>
          </span>
          <span className={LOOK_ROW_SUB}>
            Recorded: {recorded ? `${ATTENDANCE_STATUS_LABELS[recorded] ?? recorded} · ` : ""}{punchesText(row.attendanceRecord)}
          </span>
          <span className={LOOK_ROW_SUB}>“{row.reason}”</span>
        </div>
      </div>
      <div className="text-[13px] tabular-nums text-[color:var(--look-cell,var(--foreground))] max-xl:pl-[45px]">
        {formatDate(row.date)}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 max-xl:pl-[45px]">
        <Badge variant="gold" dot>Pending</Badge>
        {nth != null && (
          <Badge variant={row.needsManagement ? "red" : "grey"}>{ordinal(nth)} this month</Badge>
        )}
      </div>
      {row.blockedWhy ? (
        <p className="text-[12.5px] leading-snug text-muted-foreground max-xl:pl-[45px] xl:max-w-[16rem] xl:justify-self-end xl:text-right">
          {row.needsManagement ? "Past the monthly limit, so Management decides. " : ""}{row.blockedWhy}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2 max-xl:pl-[45px] xl:flex-nowrap xl:justify-end">
          {row.needsManagement && <span className="text-[12px] font-medium text-warning">Past the monthly limit</span>}
          <Button variant="outline" size="sm" className="gap-1.5" disabled={!!busy} onClick={() => decide("REJECTED")}>
            {busy === "REJECTED" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Reject
          </Button>
          <Button size="sm" className="gap-1.5" disabled={!!busy} onClick={() => decide("APPROVED")}>
            {busy === "APPROVED" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Approve
          </Button>
        </div>
      )}
    </li>
  );
}
