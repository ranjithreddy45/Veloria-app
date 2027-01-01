"use client";

import * as React from "react";
import { FileText, Loader2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import {
  RowTitle, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { formatINR } from "@/lib/utils";
import { getStatutoryRegister, type StatutoryRegister } from "@/actions/hr-statutory-reports.actions";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

const MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
interface Period { fy: string; month: number; label: string; status: string; headcount: number }

const RUN_HUE: Record<string, "slate" | "amber" | "emerald"> = {
  DRAFT: "slate", LOCKED: "amber", PAID: "emerald",
};

export function RegistersView({ periods, initial }: { periods: Period[]; initial: StatutoryRegister | null }) {
  const [key, setKey] = React.useState(initial ? `${initial.fy}|${initial.month}` : "");
  const [reg, setReg] = React.useState<StatutoryRegister | null>(initial);
  const [loading, setLoading] = React.useState(false);

  async function select(k: string) {
    setKey(k);
    const [fy, m] = k.split("|");
    setLoading(true);
    const data = await getStatutoryRegister({ fy, month: Number(m) });
    setLoading(false);
    setReg(data);
  }

  if (periods.length === 0) {
    return (
      <div className={LOOK_CARD}>
        <EmptyState
          icon={<FileText />}
          title="No payroll runs yet"
          description="Run payroll for a month on the Payroll Runs page. Its PF, ESI, PT and TDS figures then show here."
        />
      </div>
    );
  }

  return (
    <SectionCard
      title="Statutory register"
      description="Each employee's gross pay, the statutory amounts taken from it, and net pay for the month."
      action={
        <>
          {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
          {reg?.runStatus && <StatusPill label={reg.runStatus} hue={RUN_HUE[reg.runStatus] ?? "slate"} size="sm" />}
          <div className="w-56 max-w-full">
            <Select value={key} onValueChange={select}>
              <SelectTrigger aria-label="Payroll period"><SelectValue placeholder="Select payroll period" /></SelectTrigger>
              <SelectContent>
                {periods.map((p) => (
                  <SelectItem key={`${p.fy}|${p.month}`} value={`${p.fy}|${p.month}`}>
                    {MONTHS[p.month]} · FY {p.fy} ({p.headcount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      }
      flush
    >
      {reg && reg.rows.length > 0 ? (
        <>
          {/* Eight columns of rupee figures cannot be squeezed into 375px and
            * must not be cut, so the register scrolls sideways inside its
            * card. Say so on phones only. */}
          <p className="px-[15px] pb-2 text-[12.5px] text-muted-foreground sm:hidden">
            Swipe the register sideways to see PF, ESI, PT, TDS and Net.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">PF</TableHead>
                <TableHead className="text-right">ESI</TableHead>
                <TableHead className="text-right">PT</TableHead>
                <TableHead className="text-right">TDS</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reg.rows.map((r) => (
                <TableRow key={r.employeeId}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.name} seed={r.empCode} />} sub={<span className="numeric">{r.empCode}</span>}>{r.name}</RowTitle>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(r.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(r.pf)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(r.esi)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(r.pt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(r.tds)}</TableCell>
                  <TableCell className="text-right tabular-nums"><b>{formatINR(r.net)}</b></TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-semibold">Totals ({reg.totals.headcount})</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(reg.totals.gross)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(reg.totals.pf)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(reg.totals.esi)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(reg.totals.pt)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(reg.totals.tds)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(reg.totals.net)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </>
      ) : (
        <EmptyState
          icon={<FileText />}
          title="No payslips in this period"
          description="Pick another period, or compute the payslips for this run on the Payroll Runs page."
        />
      )}
    </SectionCard>
  );
}
