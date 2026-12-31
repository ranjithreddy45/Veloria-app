"use client";

import { Download, Gift, Users, ArrowRightLeft } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { TypeChip } from "./type-chip";
import { round2, stamp, type AllotmentRow } from "../_lib/types";
import { LOOK_CARD, LOOK_THEAD_ROW } from "@/lib/ui/workspace-look";
import { listToolClass } from "@/components/ui/list-card";

export function AllotmentView({ rows, year }: { rows: AllotmentRow[]; year: number }) {
  const employees = new Set(rows.map((r) => r.employeeId)).size;
  const totalAllotted = round2(rows.reduce((s, r) => s + r.allotted, 0));
  const totalCarried = round2(rows.reduce((s, r) => s + r.carriedForward, 0));

  function handleExport() {
    const headers = ["Employee", "Emp Code", "Leave Type", "Code", "Entitled", "Carried Forward", "Allotted"];
    const data = rows.map((r) => [
      r.name, r.empCode, r.leaveTypeName, r.leaveTypeCode, r.entitled, r.carriedForward, r.allotted,
    ]);
    downloadCSV(`leave-allotment-${year}-${stamp()}.csv`, toCSV(headers, data));
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Employees" value={employees} accent="blue" icon={<Users />} sub={`Granted for ${year}`} />
        <StatTile label="Total allotted" value={totalAllotted} accent="gold" icon={<Gift />} sub="Entitled + carried forward" />
        <StatTile label="Carried forward" value={totalCarried} accent="cyan" icon={<ArrowRightLeft />} sub="Brought in from last year" />
      </div>

      <div className="flex justify-end">
        <button type="button" className={listToolClass()} onClick={handleExport} disabled={rows.length === 0}>
          <Download className="size-4 text-emerald-600" aria-hidden /> Export CSV
        </button>
      </div>

      {rows.length === 0 ? (
        <EmptyState title="No allotments" description={`No leave was granted for ${year}.`} />
      ) : (
        <div className={`${LOOK_CARD} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr className={LOOK_THEAD_ROW}>
                <th className="px-4 py-2.5 font-medium">Employee</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 text-right font-medium">Entitled</th>
                <th className="px-4 py-2.5 text-right font-medium">Carried fwd</th>
                <th className="px-4 py-2.5 text-right font-medium">Allotted</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.employeeId}-${r.leaveTypeCode}`} className="border-b border-border/40 last:border-0 hover:bg-muted/30">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-foreground">{r.name}</div>
                    <div className="text-meta text-muted-foreground">{r.empCode}</div>
                  </td>
                  <td className="px-4 py-2.5"><TypeChip code={r.leaveTypeCode} color={r.color} /></td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.entitled}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.carriedForward}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-violet-600 dark:text-violet-400">{r.allotted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
