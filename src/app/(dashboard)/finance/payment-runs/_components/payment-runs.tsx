"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
        {rows.length === 0 && <p className="text-body text-muted-foreground">Nothing waiting.</p>}
        {rows.map((r) => (
          <label key={r.id} className={`flex items-start gap-3 ${r.canEnterRun ? "cursor-pointer" : "opacity-70"}`}>
            <Checkbox className="mt-1" disabled={!r.canEnterRun} checked={!!on[r.id]} onCheckedChange={(v) => setOn((s) => ({ ...s, [r.id]: v === true }))} />
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium">{r.payee} <span className="tabular-nums">{rupees(r.amount)}</span></span>
              <span className={`block text-meta ${r.ready ? "text-muted-foreground" : "text-destructive"}`}>{!r.ready ? r.reasons.join(" · ") : r.outsideRunOnly ? "Advance: send it outside a run and say why" : "Every check passed"}</span>
            </span>
          </label>
        ))}
        {rows.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <Button disabled={busy || picked.length === 0 || hasAdvance} onClick={() => go(() => addToRun({ payoutIds: picked }), "Added to the run").then((ok) => ok && setOn({}))}>
              Add {picked.length || ""} to the next run
            </Button>
            <div className="flex gap-2">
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
        {runs.length === 0 && <p className="text-body text-muted-foreground">No open runs.</p>}
        {runs.map((run) => (
          <div key={run.id} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-body font-semibold">{run.title} · {dayLabel(run.runDate)} <span className="text-meta font-normal text-muted-foreground">({run.status === "OPEN" ? "being prepared" : "with the MD"})</span></p>
              {canEdit && run.status === "OPEN" && (
                <Button size="sm" disabled={busy} onClick={() => go(() => submitRun({ runId: run.id }), "Sent to the MD")}>Send to MD</Button>
              )}
            </div>
            {run.reason && <p className="text-meta text-muted-foreground">Why: {run.reason}</p>}
            {run.rows.map((r) => (
              <div key={r.id} className="flex items-center gap-2 text-body">
                <span className="min-w-0 flex-1 break-words">{r.payee} <span className={`text-meta ${r.ready || r.status === "APPROVED" ? "text-muted-foreground" : "text-destructive"}`}>· {r.status === "APPROVED" ? "Approved" : r.why}</span></span>
                <span className="tabular-nums">{rupees(r.amount)}</span>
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
          <div key={a.id} className="space-y-2 rounded-md border p-3">
            <p className="text-body font-medium">{a.vendor}: {a.holder} · {a.account}</p>
            <p className="text-meta text-muted-foreground">Added by {a.addedBy} · {a.held} payment(s) held · Phone on file: {a.vendorPhone ?? "none"}</p>
            {a.calledAt ? (
              <p className="text-meta">Call recorded: {a.callNote}</p>
            ) : (
              <div className="flex gap-2">
                <Input placeholder="What the vendor confirmed on the call" value={notes[a.id] ?? ""} onChange={(e) => setNotes((s) => ({ ...s, [a.id]: e.target.value }))} />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => go(() => recordBankAccountCall({ accountId: a.id, note: notes[a.id] ?? "" }), "Call recorded")}>Record call</Button>
              </div>
            )}
            <div className="flex gap-2">
              {me.isMd && a.calledAt && a.createdById !== me.id && (
                <Button size="sm" disabled={busy} onClick={() => go(() => approveVendorBankAccount({ accountId: a.id }), "Account approved; payments are back with the MD")}>Approve account</Button>
              )}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { const reason = window.prompt("Why is this account turned down?"); if (reason) void go(() => rejectVendorBankAccount({ accountId: a.id, reason }), "Account turned down"); }}>
                Turn down
              </Button>
            </div>
          </div>
        ))}
        <div className="space-y-2 border-t pt-3">
          <p className="text-body font-medium">Add a vendor&apos;s bank account</p>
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
        {work.length === 0 && <p className="text-body text-muted-foreground">Nothing to confirm.</p>}
        {work.map((w) => (
          <div key={w.billId} className="flex items-center gap-2 text-body">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{w.vendor} <span className="tabular-nums">{rupees(w.amount)}</span></span>
              <span className="block truncate text-meta text-muted-foreground">{w.billNumber}{w.eventName ? ` · ${w.eventName}` : ""}{w.eventDate ? ` · ${w.eventDate}` : ""}</span>
            </span>
            <Button size="sm" variant="outline" disabled={busy || w.createdById === me.id} onClick={() => go(() => confirmVendorWork({ billId: w.billId }), "Work confirmed")}>
              Work done
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
