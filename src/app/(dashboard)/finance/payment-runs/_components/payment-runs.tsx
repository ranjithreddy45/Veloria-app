"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face } from "@/components/ui/list-card";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  addToRun,
  addVendorBankAccount,
  approveVendorBankAccount,
  confirmVendorWork,
  recordBankAccountCall,
  rejectVendorBankAccount,
  removeFromRun,
  submitRun,
} from "@/actions/finance-ops.actions";
import { rupees } from "@/lib/finance-ops/checks";
import { dayLabel } from "@/lib/finance-ops/chase";
import type { BankAccountView, RowView, RunView, WorkView } from "@/lib/finance-ops/server/views";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";

type Data = { runs: RunView[]; pending: RowView[]; bankAccounts: BankAccountView[]; work: WorkView[]; vendors: { id: string; name: string }[] };
type Me = { id: string; isMd: boolean; isFinance: boolean; isEventOps: boolean };
type R = { success: true; data?: unknown } | { success: false; error: string };

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return {
    busy,
    async go(fn: () => Promise<R>, done: string) {
      setBusy(true);
      try {
        const r = await fn();
        if (!r.success) { toast.error(r.error); return false; }
        toast.success(done);
        router.refresh();
        return true;
      } finally {
        setBusy(false);
      }
    },
  };
}

export function PaymentRuns({ data, me }: { data: Data; me: Me }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {me.isFinance && <Waiting rows={data.pending} />}
      {(me.isFinance || me.isMd) && <Runs runs={data.runs} canEdit={me.isFinance} />}
      {(me.isFinance || me.isMd) && <BankAccounts accounts={data.bankAccounts} vendors={data.vendors} me={me} />}
      {me.isEventOps && <WorkDone work={data.work} me={me} />}
    </div>
  );
}

function Waiting({ rows }: { rows: RowView[] }) {
  const { busy, go } = useRun();
  const [on, setOn] = React.useState<Record<string, boolean>>({});
  const [reason, setReason] = React.useState("");
  const pickedRows = rows.filter((r) => on[r.id]);
  const picked = pickedRows.map((r) => r.id);
  const hasAdvance = pickedRows.some((r) => r.outsideRunOnly);
  return (
    <Card className={CARD_LOOK}>
      <CardHeader>
        <CardTitle>Payments waiting for a run</CardTitle>
        <CardDescription>Tick payments to put them in the next Monday or Thursday run. A vendor payment goes in only with an approved order, an approved bill and Event Operations&apos; confirmation that the work was done. A vendor advance has no bill yet, so it goes outside a run with a reason.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 && (
          <EmptyState
            icon={<CheckCircle2 className="size-5" />}
            title="Nothing is waiting"
            description="An approved payout shows here until it is put in a Monday or Thursday run."
          />
        )}
        {rows.length > 0 && (
          <div className="-mx-6 border-y border-[color:var(--look-rule,var(--border))]">
            {rows.map((r) => (
              <label key={r.id} className={`flex min-h-[64px] items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-6 py-3 first:border-t-0 ${r.canEnterRun ? "cursor-pointer hover:bg-[color:var(--look-hover,transparent)]" : "opacity-70"}`}>
                <Checkbox disabled={!r.canEnterRun} checked={!!on[r.id]} onCheckedChange={(v) => setOn((s) => ({ ...s, [r.id]: v === true }))} />
                <Face name={r.payee} className="max-sm:hidden" />
                <span className="min-w-0 flex-1">
                  <span className={LOOK_ROW_NAME}>{r.payee}</span>
                  <span className={`${LOOK_ROW_SUB} ${r.ready ? "" : "text-destructive!"}`}>{!r.ready ? r.reasons.join(" · ") : r.outsideRunOnly ? "Advance: send it outside a run and say why" : "Every check passed"}</span>
                </span>
                <b className="shrink-0 text-[13.5px] tabular-nums text-foreground">{rupees(r.amount)}</b>
                <Badge variant={!r.ready ? "red" : r.outsideRunOnly ? "gold" : "teal"} dot className="max-sm:hidden">
                  {!r.ready ? "Held" : r.outsideRunOnly ? "Advance" : "Ready"}
                </Badge>
              </label>
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <div className="space-y-2 pt-1">
            <Button disabled={busy || picked.length === 0 || hasAdvance} onClick={() => go(() => addToRun({ payoutIds: picked }), "Added to the run").then((ok) => ok && setOn({}))}>
              Add {picked.length || ""} to the next run
            </Button>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input placeholder="Can't wait, or an advance? Say why" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button variant="outline" disabled={busy || picked.length === 0 || reason.trim().length < 10} onClick={() => go(() => addToRun({ payoutIds: picked, outsideRunReason: reason }), "Sent to the MD outside a run").then((ok) => ok && (setOn({}), setReason("")))}>
                Outside a run
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Runs({ runs, canEdit }: { runs: RunView[]; canEdit: boolean }) {
  const { busy, go } = useRun();
  return (
    <Card className={CARD_LOOK}>
      <CardHeader>
        <CardTitle>Open runs</CardTitle>
        <CardDescription>Only the MD approves. Whoever prepared a run cannot approve it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {runs.length === 0 && (
          <EmptyState
            icon={<CalendarDays className="size-5" />}
            title="No open runs"
            description="A run opens when Finance adds the first waiting payment to it."
          />
        )}
        {runs.map((run) => (
          <div key={run.id} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-2 text-[13.7px] font-[650] tracking-[-0.012em] text-foreground">
                {run.title} · {dayLabel(run.runDate)}
                <Badge variant={run.status === "OPEN" ? "gold" : "blue"} dot>{run.status === "OPEN" ? "Being prepared" : "With the MD"}</Badge>
              </p>
              {canEdit && run.status === "OPEN" && (
                <Button size="sm" disabled={busy} onClick={() => go(() => submitRun({ runId: run.id }), "Sent to the MD")}>Send to MD</Button>
              )}
            </div>
            {run.reason && <p className="text-[12px] text-muted-foreground">Why: {run.reason}</p>}
            {run.rows.map((r) => (
              <div key={r.id} className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] py-2.5 text-[13px]">
                <Face name={r.payee} className="max-sm:hidden" />
                <span className="min-w-0 flex-1 break-words">
                  <span className={LOOK_ROW_NAME}>{r.payee}</span>
                  <span className={`${LOOK_ROW_SUB} ${r.ready || r.status === "APPROVED" ? "" : "text-destructive!"}`}>{r.status === "APPROVED" ? "Approved" : r.why}</span>
                </span>
                <b className="tabular-nums text-foreground">{rupees(r.amount)}</b>
                {canEdit && r.status === "PENDING" && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => go(() => removeFromRun({ payoutId: r.id }), "Taken out of the run")}>Remove</Button>
                )}
              </div>
            ))}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function BankAccounts({ accounts, vendors, me }: { accounts: BankAccountView[]; vendors: Data["vendors"]; me: Me }) {
  const { busy, go } = useRun();
  const [f, setF] = React.useState({ vendorId: "", holderName: "", accountNo: "", ifsc: "", upiId: "" });
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  return (
    <Card className={CARD_LOOK}>
      <CardHeader>
        <CardTitle>Vendor bank accounts</CardTitle>
        <CardDescription>A new account holds every unpaid payment to that vendor, approved ones included. Call the vendor on the number already on file, never one from the message asking for the change. The MD then approves the account and the payments again.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {accounts.map((a) => (
          <div key={a.id} className="space-y-2 rounded-[11px] border border-border p-3.5">
            <p className={LOOK_ROW_NAME}>{a.vendor}: {a.holder} · {a.account}</p>
            <p className="text-[12px] text-muted-foreground">Added by {a.addedBy} · {a.held} payment(s) held · Phone on file: {a.vendorPhone ?? "none"}</p>
            {a.calledAt ? (
              <p className="text-[12px]">Call recorded: {a.callNote}</p>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input placeholder="What the vendor confirmed on the call" value={notes[a.id] ?? ""} onChange={(e) => setNotes((s) => ({ ...s, [a.id]: e.target.value }))} />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => go(() => recordBankAccountCall({ accountId: a.id, note: notes[a.id] ?? "" }), "Call recorded")}>Record call</Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {me.isMd && a.calledAt && a.createdById !== me.id && (
                <Button size="sm" disabled={busy} onClick={() => go(() => approveVendorBankAccount({ accountId: a.id }), "Account approved; payments are back with the MD")}>Approve account</Button>
              )}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { const reason = window.prompt("Why is this account turned down?"); if (reason) void go(() => rejectVendorBankAccount({ accountId: a.id, reason }), "Account turned down"); }}>
                Turn down
              </Button>
            </div>
          </div>
        ))}
        <div className="space-y-2 border-t border-[color:var(--look-rule,var(--border))] pt-4">
          <p className={LOOK_ROW_NAME}>Add a vendor&apos;s bank account</p>
          <Select value={f.vendorId} onValueChange={(v) => setF({ ...f, vendorId: v })}>
            <SelectTrigger><SelectValue placeholder="Vendor" /></SelectTrigger>
            <SelectContent>{vendors.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
          </Select>
          <div className="grid gap-2 sm:grid-cols-2">
            <div><Label>Account holder</Label><Input value={f.holderName} onChange={(e) => setF({ ...f, holderName: e.target.value })} /></div>
            <div><Label>Account number</Label><Input inputMode="numeric" value={f.accountNo} onChange={(e) => setF({ ...f, accountNo: e.target.value })} /></div>
            <div><Label>IFSC</Label><Input value={f.ifsc} onChange={(e) => setF({ ...f, ifsc: e.target.value })} /></div>
            <div><Label>or UPI id</Label><Input value={f.upiId} onChange={(e) => setF({ ...f, upiId: e.target.value })} /></div>
          </div>
          <Button size="sm" disabled={busy || !f.vendorId} onClick={() => go(() => addVendorBankAccount(f), "Account added; the vendor's payments are held until it is approved").then((ok) => ok && setF({ vendorId: "", holderName: "", accountNo: "", ifsc: "", upiId: "" }))}>
            Add account
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function WorkDone({ work, me }: { work: WorkView[]; me: Me }) {
  const { busy, go } = useRun();
  return (
    <Card className={CARD_LOOK}>
      <CardHeader>
        <CardTitle>Confirm the work was done</CardTitle>
        <CardDescription>A vendor is paid only after someone from Event Operations confirms the work. You can&apos;t confirm a bill you entered or a payment you prepared.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {work.length === 0 && (
          <EmptyState
            icon={<CheckCircle2 className="size-5" />}
            title="Nothing to confirm"
            description="A vendor bill shows here once it is approved and waiting for someone to confirm the work."
          />
        )}
        {work.map((w) => (
          <div key={w.billId} className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] py-2.5 first:border-t-0">
            <Face name={w.vendor} className="max-sm:hidden" />
            <span className="min-w-0 flex-1">
              <span className={`${LOOK_ROW_NAME} truncate`}>{w.vendor}</span>
              <span className={`${LOOK_ROW_SUB} truncate`}>{w.billNumber}{w.eventName ? ` · ${w.eventName}` : ""}{w.eventDate ? ` · ${w.eventDate}` : ""}</span>
            </span>
            <b className="shrink-0 text-[13.5px] tabular-nums text-foreground">{rupees(w.amount)}</b>
            <Button size="sm" variant="outline" disabled={busy || w.createdById === me.id} onClick={() => go(() => confirmVendorWork({ billId: w.billId }), "Work confirmed")}>
              Work done
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
