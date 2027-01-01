"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { UserMinus, Loader2, Calculator, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { formatINR, formatDate } from "@/lib/utils";
import { computeFnfPreview, saveFnf, type FnfBreakdown } from "@/actions/hr-fnf.actions";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { Face, ListBody, ListCard, ListFooter, ListTab, ListTabs } from "@/components/ui/list-card";

interface EmpLite {
  id: string; empCode: string; firstName: string; lastName: string;
  status: string; dateOfJoining: string | null; dateOfExit: string | null;
}
interface FnfRow {
  id: string; empCode: string; name: string; lastWorkingDay: string; status: string;
  gratuityAmt: number; leaveEncashAmt: number; pendingSalaryAmt: number; netPayable: number; createdAt: string;
}

const STATUS_HUE: Record<string, "slate" | "amber" | "emerald"> = {
  DRAFT: "slate", APPROVED: "amber", PAID: "emerald",
};

export function FnfHome({ settlements }: { settlements: FnfRow[] }) {
  const [tab, setTab] = React.useState<"ALL" | "DRAFT" | "APPROVED" | "PAID">("ALL");
  const count = (st: string) => settlements.filter((s) => s.status === st).length;
  const shown = tab === "ALL" ? settlements : settlements.filter((s) => s.status === tab);

  return (
    <ListCard>
      <ListTabs label="Settlements by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={settlements.length}>All</ListTab>
        <ListTab active={tab === "DRAFT"} onClick={() => setTab("DRAFT")} count={count("DRAFT")}>Draft</ListTab>
        <ListTab active={tab === "APPROVED"} onClick={() => setTab("APPROVED")} count={count("APPROVED")}>Approved</ListTab>
        <ListTab active={tab === "PAID"} onClick={() => setTab("PAID")} count={count("PAID")}>Paid</ListTab>
      </ListTabs>
      <ListBody>
        {shown.length === 0 ? (
          <EmptyState
            icon={<UserMinus />}
            title={settlements.length === 0 ? "No settlements yet" : "No settlement at this step"}
            description={settlements.length === 0
              ? "Start one with New settlement when an employee is on their way out."
              : "Pick another tab to see the other settlements."}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Last day</TableHead>
                <TableHead className="text-right">Gratuity</TableHead>
                <TableHead className="text-right">Leave encashment</TableHead>
                <TableHead className="text-right">Net payable</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <RowTitle
                      lead={<Face name={s.name} seed={s.empCode} />}
                      sub={<span className="numeric">{s.empCode}</span>}
                      href={`/people/payroll/fnf/${s.id}`}
                    >
                      {s.name}
                    </RowTitle>
                  </TableCell>
                  <TableCell>{formatDate(s.lastWorkingDay)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(s.gratuityAmt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(s.leaveEncashAmt)}</TableCell>
                  <TableCell className="text-right tabular-nums"><b>{formatINR(s.netPayable)}</b></TableCell>
                  <TableCell>
                    <StatusPill label={s.status[0] + s.status.slice(1).toLowerCase()} hue={STATUS_HUE[s.status] ?? "slate"} size="xs" />
                  </TableCell>
                  <TableRowChevron href={`/people/payroll/fnf/${s.id}`} label={`Open ${s.name}'s settlement`} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListBody>
      <ListFooter>
        <span>Net payable is gratuity, leave encashment and pending salary, less notice recovery and other deductions.</span>
      </ListFooter>
    </ListCard>
  );
}

export function NewSettlementDialog({ employees, initialEmployeeId }: { employees: EmpLite[]; initialEmployeeId?: string }) {
  const router = useRouter();
  // Pre-select only if the handed-off employee is actually in the picker.
  const prefill = initialEmployeeId && employees.some((e) => e.id === initialEmployeeId) ? initialEmployeeId : "";
  const [open, setOpen] = React.useState(Boolean(prefill));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [employeeId, setEmployeeId] = React.useState(prefill);
  const [lastWorkingDay, setLastWorkingDay] = React.useState("");
  const [noticeRecovery, setNoticeRecovery] = React.useState("");
  const [otherAdditions, setOtherAdditions] = React.useState("");
  const [otherDeductions, setOtherDeductions] = React.useState("");
  const [note, setNote] = React.useState("");
  const [preview, setPreview] = React.useState<FnfBreakdown | null>(null);

  function reset() {
    setEmployeeId(""); setLastWorkingDay(""); setNoticeRecovery("");
    setOtherAdditions(""); setOtherDeductions(""); setNote(""); setPreview(null); setError(null);
  }

  const inputPayload = () => ({
    lastWorkingDay,
    noticeRecovery: noticeRecovery ? Number(noticeRecovery) : undefined,
    otherAdditions: otherAdditions ? Number(otherAdditions) : undefined,
    otherDeductions: otherDeductions ? Number(otherDeductions) : undefined,
  });

  async function runPreview() {
    setError(null);
    if (!employeeId) { setError("Pick an employee."); return; }
    if (!lastWorkingDay) { setError("Set the last working day."); return; }
    setBusy(true);
    const res = await computeFnfPreview(employeeId, inputPayload());
    setBusy(false);
    if (!res.success) { setError(res.error); setPreview(null); return; }
    setPreview(res.data);
  }

  async function save() {
    setError(null);
    if (!preview) { await runPreview(); return; }
    setBusy(true);
    const res = await saveFnf(employeeId, { ...inputPayload(), note });
    setBusy(false);
    if (!res.success) { setError(res.error); return; }
    toast.success("Draft settlement saved.");
    setOpen(false);
    reset();
    router.push(`/people/payroll/fnf/${res.data.id}`);
    router.refresh();
  }

  const selected = employees.find((e) => e.id === employeeId);

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button className="gap-1.5"><UserMinus className="size-4" /> New settlement</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New full & final settlement</DialogTitle>
          <DialogDescription>Preview the computation, then save it as a draft for approval.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 py-2 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-detail">Employee</Label>
            <Select value={employeeId} onValueChange={(v) => { setEmployeeId(v); setPreview(null); }}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.firstName} {e.lastName} · {e.empCode}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selected?.dateOfExit && (
              <p className="text-meta text-muted-foreground">Recorded exit date: {formatDate(selected.dateOfExit)}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Last working day</Label>
            <Input type="date" value={lastWorkingDay}
              onChange={(e) => { setLastWorkingDay(e.target.value); setPreview(null); }} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Notice recovery (₹)</Label>
            <Input type="number" min={0} value={noticeRecovery}
              onChange={(e) => { setNoticeRecovery(e.target.value); setPreview(null); }} placeholder="0" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Other additions (₹)</Label>
            <Input type="number" min={0} value={otherAdditions}
              onChange={(e) => { setOtherAdditions(e.target.value); setPreview(null); }} placeholder="0" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Other deductions (₹)</Label>
            <Input type="number" min={0} value={otherDeductions}
              onChange={(e) => { setOtherDeductions(e.target.value); setPreview(null); }} placeholder="0" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-detail">Note (optional)</Label>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Anything to record about this settlement…" />
          </div>
        </div>

        {preview && <PreviewCard b={preview} />}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={runPreview} disabled={busy} className="gap-1.5">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Calculator className="size-4" />} Preview
          </Button>
          <Button onClick={save} disabled={busy || !preview} className="gap-1.5">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PreviewCard({ b }: { b: FnfBreakdown }) {
  const line = (label: string, value: string, sub?: string, sign?: "+" | "−") => (
    <div className="flex items-start justify-between gap-3 border-b border-dashed py-1.5 last:border-0">
      <div>
        <div className="text-body">{label}</div>
        {sub && <div className="text-meta text-muted-foreground">{sub}</div>}
      </div>
      <div className="whitespace-nowrap text-body font-medium tabular-nums">
        {sign && <span className="text-muted-foreground">{sign} </span>}{value}
      </div>
    </div>
  );
  return (
    <div className="rounded-xl border bg-muted/30 p-4">
      <div className={`${LOOK_LABEL} mb-2`}>Computation</div>
      {line("Gratuity", formatINR(b.gratuityAmt),
        `${b.gratuityEligibleYears} completed yr(s) · last-drawn basic ${formatINR(b.lastDrawnBasic)}`, "+")}
      {line("Leave encashment", formatINR(b.leaveEncashAmt),
        `${b.leaveEncashDays} paid-leave day(s) × ${formatINR(b.perDayRate)}/day`, "+")}
      {line("Pending salary", formatINR(b.pendingSalaryAmt),
        b.pendingSalaryEstimated ? "Estimated (one month CTC — exit month not yet run)" : "From locked payroll", "+")}
      {b.otherAdditions > 0 && line("Other additions", formatINR(b.otherAdditions), undefined, "+")}
      {b.noticeRecovery > 0 && line("Notice recovery", formatINR(b.noticeRecovery), undefined, "−")}
      {b.otherDeductions > 0 && line("Other deductions", formatINR(b.otherDeductions), undefined, "−")}
      <div className="mt-2 flex items-center justify-between rounded-lg bg-primary/10 px-3 py-2">
        <span className="text-body font-semibold text-primary">Net payable</span>
        <span className="text-copy font-bold tabular-nums text-primary">{formatINR(b.netPayable)}</span>
      </div>
      {b.notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-meta text-muted-foreground">
          {b.notes.map((n, i) => <li key={i}>• {n}</li>)}
        </ul>
      )}
    </div>
  );
}
