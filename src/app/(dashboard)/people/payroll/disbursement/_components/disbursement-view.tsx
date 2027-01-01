"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Banknote, Download, Loader2, PauseCircle, PlayCircle, SearchX,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { holdSalary, releaseSalary, type DisbursementView as DisbData } from "@/actions/hr-salary-hold.actions";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { Face, ListSearch, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { PayrollSteps, type PayrollStep } from "../../_components/payroll-steps";

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STATUS_HUE: Record<string, Hue> = { DRAFT: "amber", LOCKED: "indigo", PAID: "emerald" };

interface RunOption { fy: string; month: number; label: string; status: string }

export function DisbursementView({
  data,
  runs,
  selectedFy,
  selectedMonth,
}: {
  data: DisbData | null;
  runs: RunOption[];
  selectedFy: string;
  selectedMonth: number;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [holdTarget, setHoldTarget] = React.useState<{ id: string; name: string } | null>(null);
  const [reason, setReason] = React.useState("");

  const selectValue = selectedFy && selectedMonth ? `${selectedFy}|${selectedMonth}` : "";

  function onSelectRun(value: string) {
    const [fy, month] = value.split("|");
    router.push(`/people/payroll/disbursement?fy=${encodeURIComponent(fy)}&month=${month}`);
  }

  async function submitHold() {
    if (!holdTarget) return;
    if (!reason.trim()) { toast.error("A reason is required to hold this salary."); return; }
    setBusyId(holdTarget.id);
    const res = await holdSalary(holdTarget.id, reason);
    setBusyId(null);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Salary held — excluded from the bank advice.");
    setHoldTarget(null);
    setReason("");
    router.refresh();
  }

  async function onRelease(id: string) {
    setBusyId(id);
    const res = await releaseSalary(id);
    setBusyId(null);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Salary released — now payable.");
    router.refresh();
  }

  function exportBankAdvice() {
    if (!data) return;
    // Bank advice: ONLY payable (non-held) rows go to the bank.
    const payable = data.rows.filter((r) => !r.onHold);
    if (payable.length === 0) { toast.error("No payable salaries to export."); return; }
    const headers = ["Emp Code", "Name", "Bank A/C", "IFSC", "Amount"];
    const rows = payable.map((r) => [
      r.empCode,
      r.name,
      r.bankAccountMasked ?? "",
      r.bankIfsc ?? "",
      r.net,
    ]);
    const csv = toCSV(headers, rows);
    downloadCSV(`bank-advice-${data.fy}-${String(data.month).padStart(2, "0")}.csv`, csv);
    toast.success(`Exported ${payable.length} payable row${payable.length === 1 ? "" : "s"}.`);
  }

  const runStatus = data?.runStatus ?? null;

  // Find an employee in the bank advice (name or code). Only narrows what is
  // drawn: the export and the totals always cover the whole run.
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const shown = !data ? [] : needle
    ? data.rows.filter((r) => r.name.toLowerCase().includes(needle) || r.empCode.toLowerCase().includes(needle))
    : data.rows;

  // Where this run stands on the payroll line, from the run's own status.
  const step: PayrollStep = runStatus === "PAID" ? "paid" : "disburse";
  const done: PayrollStep[] =
    runStatus === "PAID" ? ["compute", "review", "lock", "disburse"]
    : runStatus === "LOCKED" ? ["compute", "review", "lock"] : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Disbursement"
        description="Hold individual salaries and export the bank advice for the rest."
      >
        <div className="w-full sm:w-[252px]">
          <Select value={selectValue} onValueChange={onSelectRun}>
            <SelectTrigger aria-label="Payroll run" className={`${LOOK_BUTTON} w-full justify-between font-medium`}>
              <SelectValue placeholder="Select a payroll run" />
            </SelectTrigger>
            <SelectContent>
              {runs.length === 0 ? (
                <SelectItem value="none" disabled>No payroll runs</SelectItem>
              ) : (
                runs.map((r) => (
                  <SelectItem key={`${r.fy}|${r.month}`} value={`${r.fy}|${r.month}`}>
                    {r.label} · FY {r.fy}
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        </div>
        {data?.runExists && (
          <button type="button" className={LOOK_BUTTON} onClick={exportBankAdvice}>
            <Download className="size-4" aria-hidden /> Export bank advice
          </button>
        )}
        <Link href="/people/payroll" className={LOOK_BUTTON_MAIN}>Open payroll</Link>
      </PageHeader>

      <PayrollSteps current={step} done={done} />

      {!data || !data.runExists ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<Banknote />}
            title={runs.length === 0 ? "No payroll runs yet" : "Pick a payroll run"}
            description={runs.length === 0
              ? "Create and compute a run on the payroll page first. Its bank advice then shows here."
              : "Choose a run at the top of the page to see its bank advice."}
            action={runs.length === 0 ? <Link href="/people/payroll" className={LOOK_BUTTON}>Open payroll</Link> : undefined}
          />
        </div>
      ) : (
        <>
          <MetricStrip>
            <StatTile label="Employees" value={data.rows.length} sub="in this run" />
            <StatTile
              label="On hold"
              value={data.heldCount}
              sub={data.heldCount > 0 ? `${inr(data.heldTotal)} not disbursed` : "None held"}
            />
            <StatTile
              label="Eligible net"
              value={inr(data.payableTotal)}
              sub={`${data.payableCount} employee${data.payableCount === 1 ? "" : "s"} · excludes held`}
            />
            <StatTile label="Pay month" value={data.runLabel ?? "—"} sub={runStatus ? `Run is ${runStatus.toLowerCase()}` : undefined} />
          </MetricStrip>

          <SectionCard
            title="Bank advice"
            description="Net pay per employee. A held salary stays computed and visible, and is left out of the export until released."
            action={
              <ListSearch
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find employee"
                aria-label="Find employee"
                className="w-full sm:w-[246px] md:flex-none"
              />
            }
            flush
          >
            {shown.length === 0 ? (
              <EmptyState
                icon={<SearchX />}
                title={needle ? "No employee matches" : "No payslips in this run"}
                description={needle ? "Check the spelling, or clear the box to see everyone." : "Compute the run on the payroll page to fill its bank advice."}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Bank A/C</TableHead>
                    <TableHead>IFSC</TableHead>
                    <TableHead className="text-right">Net pay</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.payslipId} className={r.onHold ? "bg-warning/5" : undefined}>
                      <TableCell>
                        <RowTitle lead={<Face name={r.name} seed={r.payslipId} />} sub={<span className="numeric">{r.empCode}</span>}>{r.name}</RowTitle>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {r.bankAccountMasked ?? <span className="text-destructive">No bank a/c</span>}
                      </TableCell>
                      <TableCell className="tabular-nums">{r.bankIfsc ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums"><b>{inr(r.net)}</b></TableCell>
                      <TableCell>
                        {r.onHold ? (
                          <TooltipProvider delayDuration={150}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span><StatusPill label="On hold" hue="amber" /></span>
                              </TooltipTrigger>
                              <TooltipContent>{r.holdReason || "On hold"}</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <StatusPill label="Payable" hue="emerald" />
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {r.onHold ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1.5"
                            disabled={busyId === r.payslipId}
                            onClick={() => onRelease(r.payslipId)}
                          >
                            {busyId === r.payslipId ? <Loader2 className="size-4 animate-spin" /> : <PlayCircle className="size-4" />}
                            Release
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="gap-1.5 text-warning hover:text-warning/80"
                            disabled={busyId === r.payslipId || runStatus === "PAID"}
                            onClick={() => { setHoldTarget({ id: r.payslipId, name: r.name }); setReason(""); }}
                          >
                            <PauseCircle className="size-4" /> Hold
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>
        </>
      )}

      <Dialog open={!!holdTarget} onOpenChange={(o) => { if (!o) { setHoldTarget(null); setReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hold salary</DialogTitle>
            <DialogDescription>
              {holdTarget ? `Hold ${holdTarget.name}’s salary — it stays computed and visible but is excluded from the bank advice until released.` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="hold-reason">Reason <span className="text-destructive">*</span></Label>
            <Textarea
              id="hold-reason"
              placeholder="e.g. Pending exit clearance, disputed attendance, bank details missing…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setHoldTarget(null); setReason(""); }}>Cancel</Button>
            <Button
              onClick={submitHold}
              disabled={!reason.trim() || busyId === holdTarget?.id}
              className="gap-1.5"
            >
              {busyId === holdTarget?.id ? <Loader2 className="size-4 animate-spin" /> : <PauseCircle className="size-4" />}
              Hold salary
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
