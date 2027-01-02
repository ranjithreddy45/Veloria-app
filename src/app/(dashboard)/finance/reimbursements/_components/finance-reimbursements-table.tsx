"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarClock, BadgeCheck, History, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle } from "@/components/ui/table";
import { Face, ListBody, ListCard, ListTab, ListTabs } from "@/components/ui/list-card";
import { EmptyState } from "@/components/ui/empty-state";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { ClaimTrailDialog } from "@/components/hr/claim-trail-dialog";
import { CLAIM_STATUS_HUE, CLAIM_STATUS_LABEL } from "@/lib/hr/claim-labels";
import { PAYMENT_MODES, PAYMENT_MODE_LABEL, todayIst } from "@/lib/hr/claim-payment";
import { INDIA_TZ } from "@/lib/india-time";
import {
  markReimbursementPaid,
  scheduleReimbursementPayment,
  type listFinanceReimbursements,
} from "@/actions/hr-reimbursement.actions";

type Row = Awaited<ReturnType<typeof listFinanceReimbursements>>[number];

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
const MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (d: string | Date | null) =>
  d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: INDIA_TZ }) : null;

function fyOptions(): string[] {
  const now = new Date();
  const start = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  const out: string[] = [];
  for (let s = start + 1; s >= start - 1; s--) out.push(`${s}-${String((s + 1) % 100).padStart(2, "0")}`);
  return out;
}

/** `canPay`: the FINANCE role. Everyone else who can read this page only sees it. */
export function FinanceReimbursementsTable({ rows, canPay }: { rows: Row[]; canPay: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useRememberedState<"APPROVED" | "PAID" | "ALL">(
    "finance-reimbursements-table:status",
    "APPROVED",
    { accept: (v) => v === "APPROVED" || v === "PAID" || v === "ALL" }
  );
  const [trailId, setTrailId] = React.useState<string | null>(null);
  const [schedule, setSchedule] = React.useState<Row | null>(null);
  const [pay, setPay] = React.useState<Row | null>(null);
  const [busy, setBusy] = React.useState(false);

  const fys = React.useMemo(() => fyOptions(), []);
  const [fy, setFy] = React.useState(fys[1] ?? fys[0]);
  const [month, setMonth] = React.useState(String(new Date().getMonth() + 1));
  const [taxable, setTaxable] = React.useState(false);
  const [paidOn, setPaidOn] = React.useState(todayIst());
  const [paidAmount, setPaidAmount] = React.useState("");
  const [mode, setMode] = React.useState("");
  const [reference, setReference] = React.useState("");

  function openPay(r: Row) {
    setPaidOn(todayIst());
    setPaidAmount(String(r.amount));
    setMode("");
    setReference("");
    setPay(r);
  }

  const visible = filter === "ALL" ? rows : rows.filter((r) => r.status === filter);

  async function doSchedule() {
    if (!schedule) return;
    setBusy(true);
    const res = await scheduleReimbursementPayment(schedule.id, { payFy: fy, payMonth: Number(month), taxable });
    setBusy(false);
    if (!res.success) { toast.error(res.error); return; }
    toast.success(`Scheduled on the ${MONTHS[Number(month)]} · FY ${fy} pay run.`);
    setSchedule(null);
    router.refresh();
  }
  async function doPay() {
    if (!pay) return;
    setBusy(true);
    const res = await markReimbursementPaid(pay.id, { paidOn, amount: paidAmount, mode, reference });
    setBusy(false);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Marked as paid — the employee has been notified.");
    setPay(null);
    router.refresh();
  }

  return (
    <ListCard>
      {/* The status filter is the card's tab row (it was a select). */}
      <ListTabs label="Claims by status">
        <ListTab active={filter === "APPROVED"} count={rows.filter((r) => r.status === "APPROVED").length} onClick={() => setFilter("APPROVED")}>
          Ready to pay
        </ListTab>
        <ListTab active={filter === "PAID"} count={rows.filter((r) => r.status === "PAID").length} onClick={() => setFilter("PAID")}>
          Paid
        </ListTab>
        <ListTab active={filter === "ALL"} count={rows.length} onClick={() => setFilter("ALL")}>
          All
        </ListTab>
      </ListTabs>
      <p className="border-b border-[color:var(--look-rule,var(--border))] px-[15px] py-3 text-[12.5px] leading-snug text-muted-foreground sm:px-[22px]">
        Every claim here is approved. Open Bills &amp; history for the receipts and who approved it, and when.
      </p>

      {visible.length === 0 ? (
        <EmptyState
          icon={<BadgeCheck className="size-5" />}
          tone={filter === "APPROVED" ? "success" : "neutral"}
          title={filter === "APPROVED" ? "Nothing waiting for payment" : "No claims match this filter"}
          description={filter === "APPROVED" ? "A claim shows here as soon as it is approved." : "Choose another tab above to see other claims."}
        />
      ) : (
        <ListBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Claim</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Approvals</TableHead>
                <TableHead>Payment</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.name} />} sub={`${r.empCode}${r.department ? ` · ${r.department}` : ""}`}>{r.name}</RowTitle>
                  </TableCell>
                  <TableCell className="max-w-[240px] whitespace-normal">
                    <div className="text-body text-foreground">{r.title}</div>
                    <div className="text-detail text-muted-foreground">{r.category} · {new Date(r.claimDate).toLocaleDateString("en-IN", { timeZone: INDIA_TZ })}</div>
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-foreground">
                    {inr(r.amount)}
                    {r.taxable && <div className="text-meta font-medium text-amber-700 dark:text-amber-300">Taxable</div>}
                  </TableCell>
                  <TableCell className="text-detail">
                    {r.approvals.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      r.approvals.map((a, i) => (
                        <div key={i} className={i === r.approvals.length - 1 ? "" : "text-muted-foreground"}>
                          {a.label}: {a.by}{a.at ? ` · ${when(a.at)}` : ""}
                        </div>
                      ))
                    )}
                  </TableCell>
                  <TableCell className="max-w-[220px] whitespace-normal text-detail text-muted-foreground">
                    {r.status === "PAID"
                      ? r.payment ?? `Paid ${when(r.paidAt) ?? ""}`
                      : r.payFy && r.payMonth
                        ? `Pay run ${MONTHS[r.payMonth]} · FY ${r.payFy}${r.runId ? " · on the computed run, paid with it" : ""}`
                        : "Not scheduled"}
                  </TableCell>
                  <TableCell>
                    <StatusPill label={CLAIM_STATUS_LABEL[r.status] ?? r.status} hue={CLAIM_STATUS_HUE[r.status] ?? "slate"} size="xs" />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {canPay && r.status === "APPROVED" && !r.runId && (
                        <>
                          <Button size="sm" variant="outline" className="h-8 gap-1 max-sm:h-10" onClick={() => { setTaxable(r.taxable); setSchedule(r); }}>
                            <CalendarClock className="size-4" /> {r.payFy ? "Reschedule" : "Pay run"}
                          </Button>
                          <Button size="sm" className="h-8 gap-1 max-sm:h-10" onClick={() => openPay(r)}>
                            <BadgeCheck className="size-4" /> Mark as Paid
                          </Button>
                        </>
                      )}
                      <Button size="sm" variant="ghost" className="h-8 gap-1 text-muted-foreground max-sm:h-10" onClick={() => setTrailId(r.id)}>
                        <History className="size-4" /> Bills &amp; history
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListBody>
      )}

      {/* Schedule on a pay run */}
      <Dialog open={schedule !== null} onOpenChange={(o) => { if (!o && !busy) setSchedule(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Schedule on a pay run</DialogTitle>
            <DialogDescription>Payroll disburses the claim with that month&apos;s salary and marks it paid automatically.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-detail">Financial year</Label>
              <Select value={fy} onValueChange={setFy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{fys.map((f) => <SelectItem key={f} value={f}>FY {f}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Month</Label>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{MONTHS.slice(1).map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <label className="flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5">
            <Checkbox checked={taxable} onCheckedChange={(v) => setTaxable(v === true)} className="mt-0.5" />
            <span>
              <span className="block text-body font-medium">Taxable reimbursement</span>
              <span className="block text-detail text-muted-foreground">Leave off for a standard non-taxable expense claim.</span>
            </span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSchedule(null)} disabled={busy}>Cancel</Button>
            <Button onClick={doSchedule} disabled={busy} className="gap-1.5">
              {busy && <Loader2 className="size-4 animate-spin" />} Schedule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mark as Paid — every field required (lib/hr/claim-payment.ts checks it again on the server). */}
      <Dialog open={pay !== null} onOpenChange={(o) => { if (!o && !busy) setPay(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark as Paid</DialogTitle>
            <DialogDescription>Record how this claim was paid. The employee and the approver will see these details.</DialogDescription>
          </DialogHeader>
          {pay && (
            <div className="rounded-lg border bg-muted/40 px-3.5 py-2.5 text-body">
              <span className="font-medium">{pay.name}</span> · {pay.title} · <span className="font-semibold tabular-nums">{inr(pay.amount)}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-date" className="text-detail">Payment date</Label>
              <Input id="pay-date" type="date" value={paidOn} max={todayIst()} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount" className="text-detail">Amount paid (₹)</Label>
              <Input id="pay-amount" inputMode="decimal" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Payment mode</Label>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger aria-label="Payment mode"><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_MODES.map((m) => <SelectItem key={m} value={m}>{PAYMENT_MODE_LABEL[m]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-ref" className="text-detail">{mode === "CASH" ? "Receipt / voucher no." : "Transaction / UTR no."}</Label>
              <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={mode === "CASH" ? "Voucher no." : "UTR / transaction ref"} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPay(null)} disabled={busy}>Cancel</Button>
            <Button onClick={doPay} disabled={busy || !paidOn || !paidAmount.trim() || !mode || !reference.trim()} className="gap-1.5">
              {busy && <Loader2 className="size-4 animate-spin" />} Mark as Paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ClaimTrailDialog claimId={trailId} open={trailId !== null} onOpenChange={(o) => { if (!o) setTrailId(null); }} />
    </ListCard>
  );
}
