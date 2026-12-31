"use client";

import * as React from "react";
import { Download, Users, CalendarCheck, UserX, Clock } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import {
  getMonthlySummary,
  type MonthlySummary,
} from "@/actions/hr-report-attendance.actions";
import { MonthControls } from "../../_components/shared";
import { MONTHS, fmtHm, hoursDecimal } from "../../_lib/format";
import { LOOK_CARD, LOOK_CARD_TITLE, LOOK_THEAD_ROW } from "@/lib/ui/workspace-look";
import { listToolClass } from "@/components/ui/list-card";

export function MonthlySummaryView({
  initialFy,
  initialMonth,
  initial,
}: {
  initialFy: string;
  initialMonth: number;
  initial: MonthlySummary | null;
}) {
  const [fy, setFy] = React.useState(initialFy);
  const [month, setMonth] = React.useState(initialMonth);
  const [data, setData] = React.useState<MonthlySummary | null>(initial);
  const [loading, setLoading] = React.useState(false);

  const load = React.useCallback((f: string, m: number) => {
    setFy(f);
    setMonth(m);
    setLoading(true);
    getMonthlySummary({ fy: f, month: m })
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  const rows = data?.rows ?? [];

  function handleExport() {
    if (!data) return;
    const headers = [
      "Employee", "Emp Code", "Department", "Present", "Absent", "Half-day",
      "WFH", "On leave", "Holiday", "Week-off", "Recorded days", "Worked hours",
      "Attended days", `Attendance % (of ${data.basisDays} days)`,
    ];
    const body = rows.map((r) => [
      r.name, r.empCode, r.department ?? "", r.present, r.absent, r.halfDay,
      r.wfh, r.onLeave, r.holiday, r.weekend, r.recordedDays, hoursDecimal(r.workedMinutes),
      r.attendedDays, r.attendancePct,
    ]);
    downloadCSV(
      `attendance-monthly-summary-${data.fy}-${String(data.month).padStart(2, "0")}.csv`,
      toCSV(headers, body),
    );
  }

  const t = data?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthControls fy={fy} month={month} onChange={load} loading={loading} />
        <button type="button" className={listToolClass()} onClick={handleExport} disabled={rows.length === 0}>
          <Download className="size-4 text-emerald-600" aria-hidden />
          Export CSV
        </button>
      </div>

      {t && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile label="Employees" value={t.headcount} accent="blue" icon={<Users />} sub={`${MONTHS[month - 1]} ${data?.year}`} />
          <StatTile label="Present days" value={t.present} accent="emerald" icon={<CalendarCheck />} sub={`+${t.halfDay} half · +${t.wfh} WFH`} />
          <StatTile label="Absent days" value={t.absent} accent="rose" icon={<UserX />} sub={`${t.onLeave} on leave`} />
          <StatTile label="Worked hours" value={Math.round(t.workedMinutes / 60)} accent="amber" icon={<Clock />} sub="Across all employees" />
          <StatTile label="Avg attendance" value={`${t.avgAttendancePct}%`} accent="teal" icon={<CalendarCheck />} sub={`Of a fixed ${data?.basisDays ?? 30}-day month`} />
        </div>
      )}

      <div className={`${LOOK_CARD} overflow-clip`}>
        <div className="border-b px-5 py-3.5">
          <h3 className={LOOK_CARD_TITLE}>Per-employee tally</h3>
          <p className="text-detail text-muted-foreground">
            Counts are days recorded with each status in the selected month. Attendance is measured against a fixed {data?.basisDays ?? 30}-day month (present and WFH in full, half-days as half), whatever the month&apos;s length. Worked hours sum the recorded workedMinutes.
          </p>
        </div>

        {rows.length === 0 ? (
          <EmptyState icon={<CalendarCheck />} title="No attendance in this month" description="Pick another month, or once punches are posted they tally here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-body">
              <thead>
                <tr className={LOOK_THEAD_ROW}>
                  <th className="px-5 py-2.5 font-medium">Employee</th>
                  <th className="px-3 py-2.5 text-right font-medium">Present</th>
                  <th className="px-3 py-2.5 text-right font-medium">Absent</th>
                  <th className="px-3 py-2.5 text-right font-medium">Half</th>
                  <th className="px-3 py-2.5 text-right font-medium">WFH</th>
                  <th className="px-3 py-2.5 text-right font-medium">Leave</th>
                  <th className="px-3 py-2.5 text-right font-medium">Holiday</th>
                  <th className="px-3 py-2.5 text-right font-medium">Week-off</th>
                  <th className="px-3 py-2.5 text-right font-medium">Worked</th>
                  <th className="px-3 py-2.5 pr-5 text-right font-medium">Attendance (of {data?.basisDays ?? 30})</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employeeId} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-2.5">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-meta text-muted-foreground">
                        {r.empCode}{r.department ? ` · ${r.department}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium text-success">{r.present}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-destructive">{r.absent || ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.halfDay || ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.wfh || ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.onLeave || ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{r.holiday || ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{r.weekend || ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium">{fmtHm(r.workedMinutes)}</td>
                    <td className="px-3 py-2.5 pr-5 text-right tabular-nums">
                      <span className="font-medium">{r.attendedDays}/{data?.basisDays ?? 30}</span>
                      <span className="ml-1.5 text-muted-foreground">{r.attendancePct}%</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
