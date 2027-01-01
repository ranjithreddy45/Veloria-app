"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { approvePayments } from "@/actions/finance-ops.actions";
import { shortRupees } from "@/lib/finance-ops/checks";
import type { RunView } from "@/lib/finance-ops/server/views";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";

type Data = { runs: RunView[]; bank: { amount: number; asOf: string; adjusted?: boolean } | null };

export function ApprovePayments({ data }: { data: Data }) {
  if (data.runs.length === 0) {
    return <p className="text-muted-foreground text-body">No payments are waiting for you. Finance prepares the Monday and Thursday runs.</p>;
  }
  return (
    <div className="space-y-8">
      {data.runs.map((run) => (
        <Run key={run.id} run={run} bank={data.bank} />
      ))}
    </div>
  );
}

function Run({ run, bank }: { run: RunView; bank: Data["bank"] }) {
  const router = useRouter();
  const ready = run.rows.filter((r) => r.ready && r.status === "PENDING");
  const held = run.rows.filter((r) => !r.ready && r.status === "PENDING");
  const approved = run.rows.filter((r) => r.status === "APPROVED");
  const [on, setOn] = React.useState<Record<string, boolean>>(() => Object.fromEntries(ready.map((r) => [r.id, !r.outsideRunOnly]))); // an advance has no bill: the MD ticks it
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<number | null>(null);

  const picked = ready.filter((r) => on[r.id]);
  const sum = picked.reduce((t, r) => t + r.amount, 0);
  const n = picked.length;
  const allReady = ready.reduce((t, r) => t + r.amount, 0);

  async function send() {
    if (!n || busy) return;
    setBusy(true);
    const r = await approvePayments({ runId: run.id, payoutIds: picked.map((p) => p.id) });
    setBusy(false);
    if (!r.success) {
      toast.error(r.error);
      router.refresh();
      return;
    }
    setDone(r.data.total);
    toast.success(`Approved ${r.data.approved} ${r.data.approved === 1 ? "payment" : "payments"}, ${shortRupees(r.data.total)}`);
    router.refresh();
  }

  const label = done != null ? `Approved, ${shortRupees(done)}` : n ? `Approve ${n} ${n === 1 ? "payment" : "payments"}, ${shortRupees(sum)}` : "Pick at least one payment";

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">{run.title}</h2>
        <p className="text-muted-foreground text-meta">
          {bank
            ? `Bank after paying all: ${shortRupees(bank.amount - allReady)} (statement of ${new Date(bank.asOf).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}${bank.adjusted ? ", with money in and out since" : ""})`
            : "Bank balance unknown: no bank statement has been imported yet."}
          {" · "}Prepared by {run.preparedBy}
          {run.reason ? ` · Outside a run: ${run.reason}` : ""}
        </p>
      </div>

      <Card className={CARD_LOOK}>
        <CardContent className="space-y-1 p-4">
          <p className="text-meta font-semibold text-muted-foreground">
            {ready.length > 0 && ready.every((r) => r.outsideRunOnly) ? "Advance: no bill yet, the other checks passed" : "Ready, every check passed"}
          </p>
          {ready.length === 0 && <p className="text-body text-muted-foreground py-2">Nothing in this run has passed every check.</p>}
          {ready.map((r) => (
            <label key={r.id} className="flex cursor-pointer items-center gap-3 rounded-md px-1 py-2 hover:bg-muted/50">
              <Checkbox checked={!!on[r.id]} onCheckedChange={(v) => { setDone(null); setOn((s) => ({ ...s, [r.id]: v === true })); }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium">{r.payee}</span>
                <span className="block truncate text-meta text-muted-foreground">{r.why}{r.billNumber ? ` · ${r.billNumber}` : ""}</span>
              </span>
              <span className="text-body font-semibold tabular-nums">{shortRupees(r.amount)}</span>
            </label>
          ))}
        </CardContent>
      </Card>

      {held.length > 0 && (
        <Card className={CARD_LOOK}>
          <CardContent className="space-y-1 p-4">
            <p className="text-meta font-semibold text-muted-foreground">Held by the system</p>
            {held.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-1 py-2 opacity-80">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{r.payee}</span>
                  <span className="block text-meta text-destructive">{r.reasons.join(" · ")}</span>
                </span>
                <span className="text-body tabular-nums">{shortRupees(r.amount)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {approved.length > 0 && (
        <p className="text-meta text-muted-foreground">
          Already approved in this run: {approved.length}, {shortRupees(approved.reduce((t, r) => t + r.amount, 0))}. Finance pays them and records the proof.
        </p>
      )}

      {ready.length > 0 && (
        <Button className="w-full" size="lg" disabled={!n || busy || done != null} onClick={send}>
          {busy && <Loader2 className="size-4 animate-spin" />} {label}
        </Button>
      )}
    </section>
  );
}
