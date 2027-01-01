"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { Checkbox } from "@/components/ui/checkbox";
import { approvePayments } from "@/actions/finance-ops.actions";
import { shortRupees } from "@/lib/finance-ops/checks";
import type { RunView } from "@/lib/finance-ops/server/views";
import { RunBanner } from "@/app/(dashboard)/finance/_components/run-banner";
import { LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";

type Data = { runs: RunView[]; bank: { amount: number; asOf: string; adjusted?: boolean } | null };

export function ApprovePayments({ data }: { data: Data }) {
  if (data.runs.length === 0) {
    return (
      <SectionCard>
        <EmptyState
          icon={<CheckCircle2 className="size-5" />}
          title="No payments are waiting for you"
          description="Finance prepares the Monday and Thursday runs. A run shows here once it is sent to you."
        />
      </SectionCard>
    );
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
    <section className="space-y-4" aria-label={run.title}>
      <RunBanner
        icon={<CalendarDays />}
        title={run.title}
        sub={
          <>
            Prepared by {run.preparedBy}
            {run.reason ? ` · Outside a run: ${run.reason}` : ""}
          </>
        }
        figure={shortRupees(allReady)}
        figureLabel="Ready to approve"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:items-start">
        <div className="min-w-0 space-y-6">
          <SectionCard
            title={ready.length > 0 && ready.every((r) => r.outsideRunOnly) ? "Advance: no bill yet, the other checks passed" : "Ready, every check passed"}
            action={<span className="text-[12.5px] text-muted-foreground">{ready.length} {ready.length === 1 ? "item" : "items"}</span>}
            flush
          >
            {ready.length === 0 && (
              <EmptyState
                icon={<ShieldAlert className="size-5" />}
                title="Nothing has passed every check"
                description="The payments in this run are held. Finance clears the reasons listed below."
              />
            )}
            {ready.map((r) => (
              <label key={r.id} className={`${LOOK_LINE} cursor-pointer ${on[r.id] ? "bg-accent/60" : ""}`}>
                <Checkbox checked={!!on[r.id]} onCheckedChange={(v) => { setDone(null); setOn((s) => ({ ...s, [r.id]: v === true })); }} />
                <Face name={r.payee} className="max-sm:hidden" />
                <span className="min-w-0 flex-1">
                  <span className={`${LOOK_ROW_NAME} truncate`}>{r.payee}</span>
                  <span className={`${LOOK_ROW_SUB} truncate`}>{r.why}{r.billNumber ? ` · ${r.billNumber}` : ""}</span>
                </span>
                <b className="shrink-0 text-[13.5px] tabular-nums text-foreground">{shortRupees(r.amount)}</b>
                <Badge variant={r.outsideRunOnly ? "gold" : "teal"} dot className="max-sm:hidden">{r.outsideRunOnly ? "Advance" : "Ready"}</Badge>
              </label>
            ))}
          </SectionCard>

          {held.length > 0 && (
            <SectionCard title="Held by the system" action={<span className="text-[12.5px] text-muted-foreground">{held.length} {held.length === 1 ? "item" : "items"}</span>} flush>
              {held.map((r) => (
                <div key={r.id} className={`${LOOK_LINE} hover:bg-transparent`}>
                  <Face name={r.payee} className="max-sm:hidden" />
                  <span className="min-w-0 flex-1">
                    <span className={`${LOOK_ROW_NAME} truncate`}>{r.payee}</span>
                    <span className={`${LOOK_ROW_SUB} text-destructive!`}>{r.reasons.join(" · ")}</span>
                  </span>
                  <span className="shrink-0 text-[13.5px] tabular-nums">{shortRupees(r.amount)}</span>
                  <Badge variant="red" dot className="max-sm:hidden">Held</Badge>
                </div>
              ))}
            </SectionCard>
          )}
        </div>

        <SectionCard title="Approve" className="lg:sticky lg:top-24">
          <p className="font-serif text-[34px] font-[510] leading-none tracking-[-0.04em] tabular-nums text-primary">{shortRupees(sum)}</p>
          <p className="mt-2 text-[12.5px] text-muted-foreground">
            {n} of {ready.length} {ready.length === 1 ? "payment" : "payments"} picked
          </p>
          <p className="mt-4 rounded-[11px] bg-muted/60 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted-foreground">
            {bank
              ? `Bank after paying all: ${shortRupees(bank.amount - allReady)} (statement of ${new Date(bank.asOf).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}${bank.adjusted ? ", with money in and out since" : ""})`
              : "Bank balance unknown: no bank statement has been imported yet."}
          </p>
          {approved.length > 0 && (
            <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
              Already approved in this run: {approved.length}, {shortRupees(approved.reduce((t, r) => t + r.amount, 0))}. Finance pays them and records the proof.
            </p>
          )}
          {ready.length > 0 && (
            <Button className="mt-4 h-11 w-full" size="lg" disabled={!n || busy || done != null} onClick={send}>
              {busy && <Loader2 className="size-4 animate-spin" />} {label}
            </Button>
          )}
        </SectionCard>
      </div>
    </section>
  );
}
