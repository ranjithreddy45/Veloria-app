"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { recordRecruitmentCost, reverseRecruitmentCost } from "@/actions/hr-ops-reports.actions";
import { COST_KINDS, COST_KIND_LABEL, type CostKind } from "@/lib/hr-ops/reports";

// Record a recruitment cost (management, HR head). Never a salary or an offer figure.
export function RecordCostForm({ companies, requisitions, today }: { companies: { id: string; label: string }[]; requisitions: { id: string; legalEntityId: string; label: string }[]; today: string }) {
  const router = useRouter();
  const [company, setCompany] = React.useState(companies[0]?.id ?? "");
  const [req, setReq] = React.useState("");
  const [kind, setKind] = React.useState<CostKind>("AGENCY");
  const [amount, setAmount] = React.useState("");
  const [on, setOn] = React.useState(today);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const sel = "h-9 rounded-md border bg-background px-2 text-detail text-foreground";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await recordRecruitmentCost({ legalEntityId: company, requisitionId: req || null, kind, amount: Number(amount), incurredOn: on, note });
    setBusy(false);
    if (!r.success) return void toast.error(r.error);
    toast.success("Cost recorded");
    setAmount("");
    setNote("");
    router.refresh();
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-3">
      <label className="grid gap-1 text-meta text-muted-foreground">Company
        <select className={sel} value={company} onChange={(e) => { setCompany(e.target.value); setReq(""); }}>{companies.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
      </label>
      <label className="grid gap-1 text-meta text-muted-foreground">Position (optional)
        <select className={sel} value={req} onChange={(e) => setReq(e.target.value)}>
          <option value="">Not for one position</option>
          {requisitions.filter((r) => r.legalEntityId === company).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-meta text-muted-foreground">Kind
        <select className={sel} value={kind} onChange={(e) => setKind(e.target.value as CostKind)}>{COST_KINDS.map((k) => <option key={k} value={k}>{COST_KIND_LABEL[k]}</option>)}</select>
      </label>
      <label className="grid gap-1 text-meta text-muted-foreground">Amount (₹)
        <input className={`${sel} w-32`} type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <label className="grid gap-1 text-meta text-muted-foreground">Date
        <input className={sel} type="date" max={today} value={on} onChange={(e) => setOn(e.target.value)} required />
      </label>
      <label className="grid min-w-56 flex-1 gap-1 text-meta text-muted-foreground">Note
        <input className={sel} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Invoice number, vendor, what it paid for" required />
      </label>
      <button type="submit" disabled={busy} className="h-9 rounded-md border border-primary bg-primary px-3 text-detail font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">Record</button>
    </form>
  );
}

export function ReverseCostButton({ id }: { id: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  if (!open) return <button type="button" className="text-meta underline" onClick={() => setOpen(true)}>Reverse</button>;
  return (
    <span className="inline-flex items-center gap-1">
      <input className="h-7 w-48 rounded-md border bg-background px-2 text-meta" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why it is reversed" aria-label="Why the cost is reversed" />
      <button
        type="button"
        className="h-7 rounded-md border px-2 text-meta hover:bg-muted/40"
        onClick={async () => {
          const r = await reverseRecruitmentCost({ id, note });
          if (!r.success) return void toast.error(r.error);
          toast.success("Reversed");
          router.refresh();
        }}
      >
        Confirm
      </button>
    </span>
  );
}
