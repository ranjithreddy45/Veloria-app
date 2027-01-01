"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  addDuePayment,
  approveCorporateCredit,
  cancelDuePayment,
  closeEvent,
  linkDuePayout,
  markDuePaid,
  recordCorporateCredit,
  setMoneyTargets,
  setWarningLevel,
} from "@/actions/finance-ops-money.actions";
import type { Targets } from "@/lib/finance-ops/five-numbers";

type R = { success: true; data: unknown } | { success: false; error: string };

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = async (fn: () => Promise<R>, done: string) => {
    if (busy) return false;
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) {
      toast.error(r.error);
      return false;
    }
    toast.success(done);
    router.refresh();
    return true;
  };
  return { busy, run };
}

const Spin = ({ on }: { on: boolean }) => (on ? <Loader2 className="size-4 animate-spin" /> : null);

export function ApproveCreditButton({ id }: { id: string }) {
  const { busy, run } = useRun();
  return (
    <Button size="lg" disabled={busy} onClick={() => run(() => approveCorporateCredit({ id }), "Credit approved: the event is due on the credit date.")}>
      <Spin on={busy} /> Approve credit
    </Button>
  );
}

type Unclear = { vendorId: string; vendorName: string; agreed: number; billed: number };
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Closing freezes the cost, so an unclear vendor is answered first. */
export function CloseEventButton({ eventKey, unclear = [] }: { eventKey: string; unclear?: Unclear[] }) {
  const { busy, run } = useRun();
  const [asking, setAsking] = React.useState(false);
  const [answers, setAnswers] = React.useState<Record<string, "SAME" | "SEPARATE">>({});
  const ready = unclear.every((u) => answers[u.vendorId]);
  const close = () => run(() => closeEvent({ eventKey, services: answers }), "Event closed with its final cost.");
  if (!asking) {
    return (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => (unclear.length ? setAsking(true) : close())}>
        <Spin on={busy} /> Close with final cost
      </Button>
    );
  }
  return (
    <div className="ml-auto max-w-[300px] space-y-3 text-left whitespace-normal">
      {unclear.map((u) => (
        <div key={u.vendorId} className="space-y-1">
          <Label htmlFor={`svc-${eventKey}-${u.vendorId}`} className="text-meta leading-snug">
            {u.vendorName}: {rupees(u.agreed)} agreed and {rupees(u.billed)} billed. Same service?
          </Label>
          <select
            id={`svc-${eventKey}-${u.vendorId}`}
            className="h-9 w-full rounded-md border bg-background px-2 text-meta"
            value={answers[u.vendorId] ?? ""}
            onChange={(e) => setAnswers((a) => ({ ...a, [u.vendorId]: e.target.value as "SAME" | "SEPARATE" }))}
          >
            <option value="" disabled>Pick one</option>
            <option value="SAME">Same service: count it once</option>
            <option value="SEPARATE">Separate services: count both</option>
          </select>
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Back</Button>
        <Button size="sm" disabled={busy || !ready} onClick={close}>
          <Spin on={busy} /> Close event
        </Button>
      </div>
    </div>
  );
}

export function MarkPaidButton({ id, today }: { id: string; today: string }) {
  const { busy, run } = useRun();
  const [bankDay, setBankDay] = React.useState(today);
  return (
    <span className="inline-flex items-end gap-2">
      <span className="space-y-1 text-left">
        <Label htmlFor={`bank-day-${id}`} className="text-meta text-muted-foreground">Left the bank on</Label>
        <Input id={`bank-day-${id}`} type="date" className="h-9 w-[150px] max-sm:h-10" max={today} value={bankDay} onChange={(e) => setBankDay(e.target.value)} />
      </span>
      <Button size="sm" className="h-9 max-sm:h-10" disabled={busy || !bankDay} onClick={() => run(() => markDuePaid({ id, bankDay }), "Marked paid.")}>
        <Spin on={busy} /> Mark paid
      </Button>
    </span>
  );
}

/** Review fix 9: link an owner payout recorded as due to the payout that pays it. */
export function LinkPayoutForm({ id, options }: { id: string; options: { id: string; label: string }[] }) {
  const { busy, run } = useRun();
  const [pick, setPick] = React.useState("");
  if (!options.length) return <span className="text-meta text-muted-foreground">No owner payout of this amount to link</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <select aria-label="Owner payout that pays this" className="h-9 max-w-[220px] rounded-[var(--look-r-field,0.375rem)] border border-input bg-card px-2 text-meta max-sm:h-10" value={pick} onChange={(e) => setPick(e.target.value)}>
        <option value="">Paid by payout…</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <Button size="sm" variant="outline" className="h-9 max-sm:h-10" disabled={busy || !pick} onClick={() => run(() => linkDuePayout({ id, payoutId: pick }), "Linked: counted once, as the payout.")}>
        <Spin on={busy} /> Link
      </Button>
    </span>
  );
}

export function UnlinkPayoutButton({ id }: { id: string }) {
  const { busy, run } = useRun();
  return (
    <Button size="sm" variant="ghost" className="h-9 max-sm:h-10" disabled={busy} onClick={() => run(() => linkDuePayout({ id, payoutId: null }), "Link removed.")}>
      Unlink
    </Button>
  );
}

export function CancelDueButton({ id }: { id: string }) {
  const { busy, run } = useRun();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-9 max-sm:h-10"
      disabled={busy}
      onClick={() => {
        const reason = window.prompt("Why is this no longer due?") ?? "";
        if (reason.trim()) void run(() => cancelDuePayment({ id, reason }), "Removed from payments due.");
      }}
    >
      Remove
    </Button>
  );
}

export function CreditForm({ events }: { events: { invoiceId: string; name: string }[] }) {
  const { busy, run } = useRun();
  const [invoiceId, setInvoiceId] = React.useState("");
  const [po, setPo] = React.useState("");
  const [date, setDate] = React.useState("");
  return (
    <form
      className="grid gap-3 sm:grid-cols-4 sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => recordCorporateCredit({ invoiceId, poNumber: po, creditDate: date }), "Corporate credit recorded.")) {
          setPo("");
          setDate("");
        }
      }}
    >
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="credit-event">Event</Label>
        <select id="credit-event" className="h-10 w-full rounded-md border bg-background px-3 text-body" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} required>
          <option value="">Pick the event</option>
          {events.map((e) => (
            <option key={e.invoiceId} value={e.invoiceId}>
              {e.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="credit-po">Purchase order</Label>
        <Input id="credit-po" value={po} onChange={(e) => setPo(e.target.value)} required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="credit-date">Credit date</Label>
        <Input id="credit-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </div>
      <Button type="submit" disabled={busy} className="sm:col-span-4">
        <Spin on={busy} /> Record corporate credit
      </Button>
    </form>
  );
}

const KINDS = [
  ["TAX", "Tax"],
  ["RENT", "Rent"],
  ["SALARY", "Salaries"],
  ["UTILITY", "Electricity, water, internet"],
  ["OWNER_PAYOUT", "Owner payout"],
  ["OTHER", "Other"],
] as const;

export function DuePaymentForm() {
  const { busy, run } = useRun();
  const [kind, setKind] = React.useState("TAX");
  const [label, setLabel] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState("");
  return (
    <form
      className="grid gap-3 sm:grid-cols-2 sm:items-end lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto]"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => addDuePayment({ kind, label, amount: Number(amount), dueDate: date }), "Added to payments due.")) {
          setLabel("");
          setAmount("");
          setDate("");
        }
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="due-kind">For</Label>
        <select id="due-kind" className="h-10 w-full rounded-[var(--look-r-field,0.375rem)] border border-input bg-card px-3 text-body" value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="due-label">What</Label>
        <Input id="due-label" placeholder="GST for December" value={label} onChange={(e) => setLabel(e.target.value)} required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="due-amount">Amount (₹)</Label>
        <Input id="due-amount" type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="due-date">Due on</Label>
        <Input id="due-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </div>
      <Button type="submit" disabled={busy} className="h-10 sm:col-span-2 lg:col-span-1">
        <Spin on={busy} /> Add payment due
      </Button>
    </form>
  );
}

export function SettingsForm({ targets, warningLevel }: { targets: Targets; warningLevel: number }) {
  const { busy, run } = useRun();
  const [t, setT] = React.useState<Record<keyof Targets, string>>(() => Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, String(v)])) as Record<keyof Targets, string>);
  const [w, setW] = React.useState(String(warningLevel));
  const field = (k: keyof Targets, label: string, suffix: string) => (
    <div className="space-y-1">
      <Label htmlFor={`t-${k}`}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input id={`t-${k}`} type="number" value={t[k]} onChange={(e) => setT((s) => ({ ...s, [k]: e.target.value }))} />
        <span className="text-meta text-muted-foreground">{suffix}</span>
      </div>
    </div>
  );
  return (
    <div className="space-y-6">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => setMoneyTargets(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Number(v)]))), "Targets saved.");
        }}
      >
        {field("paid3d", "Events fully paid 3 days before", "%")}
        {field("matched", "Receipts matched to bank next day", "%")}
        {field("onTime", "Bills, owners and taxes paid on time", "%")}
        {field("profit7d", "Event profit ready in 7 days", "%")}
        {field("closeDay", "Last month closed by day", "of the month")}
        <Button type="submit" disabled={busy} className="sm:col-span-2">
          <Spin on={busy} /> Save targets
        </Button>
      </form>
      <form
        className="grid gap-3 sm:grid-cols-2 sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => setWarningLevel({ amount: Number(w) }), "Warning level saved.");
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="warn">Warn me when cash falls below (₹)</Label>
          <Input id="warn" type="number" min="0" value={w} onChange={(e) => setW(e.target.value)} />
        </div>
        <Button type="submit" disabled={busy}>
          <Spin on={busy} /> Save warning level
        </Button>
      </form>
    </div>
  );
}
