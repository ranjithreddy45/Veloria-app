"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/shared/status-pill";
import {
  addStatutoryFiling,
  closeGrievance,
  decideProbation,
  markFilingFiled,
  recordGrievance,
  recordPayrollCorrection,
  recordStatutoryNotice,
  setExitType,
  setProbationEnd,
  type RecordsPage,
} from "@/actions/hr-ops-records.actions";
import { fmtIst } from "@/lib/hr-ops/labels";

type R = { success: true } | { success: false; error: string };

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = async (fn: () => Promise<R>, done: string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) { toast.error(r.error); return false; }
    toast.success(done);
    router.refresh();
    return true;
  };
  return { busy, run };
}

const Select = ({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }) => (
  <select className="h-9 rounded-md border bg-background px-2 text-detail" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);

const readFile = (file: File) => new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] ?? ""); fr.onerror = rej; fr.readAsDataURL(file); });

function Filings({ p }: { p: RecordsPage }) {
  const { busy, run } = useRun();
  const cos = p.companies.filter((c) => c.canRecord);
  const [f, setF] = React.useState({ legalEntityId: cos[0]?.id ?? "", kind: "PF", periodKey: "", dueDate: "" });
  const [n, setN] = React.useState({ legalEntityId: cos[0]?.id ?? "", kind: "NOTICE", receivedOn: "", detail: "" });
  const name = (id: string) => p.companies.find((c) => c.id === id)?.name ?? id;
  return (
    <Card id="HrStatutoryFiling">
      <CardHeader><CardTitle className="text-copy">Statutory filings and notices</CardTitle><CardDescription>A filing is marked filed only with its proof, and then locked (KPI 6).</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="divide-y rounded-lg border">
          {p.filings.length === 0 && <p className="p-3 text-detail text-muted-foreground">No filings listed yet.</p>}
          {p.filings.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 p-3 text-detail">
              <span className="font-medium">{x.kind} {x.periodKey}</span>
              <span className="text-muted-foreground">{name(x.legalEntityId)} · due {x.dueDate.slice(0, 10)}</span>
              {x.filedAt ? <StatusPill label={`Filed ${fmtIst(x.filedAt)}${x.proofName ? ` · ${x.proofName}` : ""}`} hue="emerald" size="xs" /> : (
                <label className="ml-auto cursor-pointer text-primary">
                  Mark filed with proof
                  <input type="file" className="sr-only" disabled={busy} onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const data = await readFile(file);
                    await run(() => markFilingFiled({ id: x.id, proofName: file.name, proofMime: file.type || "application/octet-stream", proofData: data }), "Marked filed.");
                  }} />
                </label>
              )}
            </div>
          ))}
        </div>
        {cos.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <Select label="Company" value={f.legalEntityId} onChange={(v) => setF({ ...f, legalEntityId: v })} options={cos.map((c) => ({ value: c.id, label: c.name }))} />
            <Select label="Kind" value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={["PF", "ESI", "PT", "LWF", "SE"].map((k) => ({ value: k, label: k }))} />
            <Input className="w-28" placeholder="YYYY-MM" value={f.periodKey} onChange={(e) => setF({ ...f, periodKey: e.target.value })} aria-label="For month" />
            <Input className="w-40" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} aria-label="Due date" />
            <Button size="sm" disabled={busy} onClick={() => run(() => addStatutoryFiling({ ...f, kind: f.kind as "PF" }), "Filing added.")}>Add filing due</Button>
          </div>
        )}
        <div className="space-y-2">
          <p className="text-meta font-medium text-muted-foreground">Notices and penalties received</p>
          {p.notices.map((x) => <p key={x.id} className="text-detail">{x.receivedAt.slice(0, 10)} · {name(x.legalEntityId)} · {x.kind === "PENALTY" ? "Penalty" : "Notice"} — {x.detail}</p>)}
          {cos.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <Select label="Company" value={n.legalEntityId} onChange={(v) => setN({ ...n, legalEntityId: v })} options={cos.map((c) => ({ value: c.id, label: c.name }))} />
              <Select label="Kind" value={n.kind} onChange={(v) => setN({ ...n, kind: v })} options={[{ value: "NOTICE", label: "Notice" }, { value: "PENALTY", label: "Penalty" }]} />
              <Input className="w-40" type="date" value={n.receivedOn} onChange={(e) => setN({ ...n, receivedOn: e.target.value })} aria-label="Received on" />
              <Input className="min-w-60 flex-1" placeholder="What it says" value={n.detail} onChange={(e) => setN({ ...n, detail: e.target.value })} aria-label="Detail" />
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => recordStatutoryNotice({ ...n, kind: n.kind as "NOTICE" }), "Recorded.")}>Record</Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Payroll({ p }: { p: RecordsPage }) {
  const { busy, run } = useRun();
  const [c, setC] = React.useState({ payrollRunId: p.payrollRuns[0]?.id ?? "", reason: "" });
  if (p.corrections === null) return null;
  return (
    <Card id="HrPayrollCorrection">
      <CardHeader><CardTitle className="text-copy">Corrections after a payroll run</CardTitle><CardDescription>One row per correction, with the reason. No amounts are kept here (KPI 7b).</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        {p.corrections.map((x) => <p key={x.id} className="text-detail">{fmtIst(x.createdAt)} · {p.payrollRuns.find((r) => r.id === x.payrollRunId)?.label ?? "Payroll run"} — {x.reason}</p>)}
        {p.payrollRuns.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <Select label="Payroll run" value={c.payrollRunId} onChange={(v) => setC({ ...c, payrollRunId: v })} options={p.payrollRuns.map((r) => ({ value: r.id, label: r.label }))} />
            <Input className="min-w-60 flex-1" placeholder="What was corrected" value={c.reason} onChange={(e) => setC({ ...c, reason: e.target.value })} aria-label="Reason" />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => recordPayrollCorrection(c), "Recorded.")}>Record correction</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Grievances({ p }: { p: RecordsPage }) {
  const { busy, run } = useRun();
  const cos = p.companies.filter((c) => c.canGrievances || c.canPosh);
  const [g, setG] = React.useState({ legalEntityId: cos[0]?.id ?? "", type: cos[0]?.canGrievances ? "GENERAL" : "POSH", summary: "" });
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  if (!cos.length) return null;
  const co = cos.find((c) => c.id === g.legalEntityId);
  const types = [...(co?.canGrievances ? [{ value: "GENERAL", label: "Grievance" }, { value: "DISCIPLINE", label: "Disciplinary action" }] : []), ...(co?.canPosh ? [{ value: "POSH", label: "POSH complaint" }] : [])];
  return (
    <Card id="HrGrievance">
      <CardHeader><CardTitle className="text-copy">Grievances and disciplinary actions</CardTitle><CardDescription>Closed within 7 working days, with the outcome recorded (KPI 12). POSH complaints are seen only by the Internal Committee and never scored.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        {p.grievances.map((x) => (
          <div key={x.id} className="space-y-1 rounded-lg border p-3 text-detail">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill label={x.type === "POSH" ? "POSH" : x.type === "DISCIPLINE" ? "Disciplinary" : "Grievance"} hue={x.type === "POSH" ? "violet" : "slate"} size="xs" />
              <span className="text-muted-foreground">raised {fmtIst(x.raisedAt)} · due {fmtIst(x.dueAt)}{x.about ? ` · about ${x.about}` : ""}</span>
              {x.closedAt ? <StatusPill label={`Closed ${fmtIst(x.closedAt)}`} hue="emerald" size="xs" /> : new Date(x.dueAt) < new Date() ? <StatusPill label="Past due" hue="rose" size="xs" /> : null}
            </div>
            <p>{x.summary}</p>
            {x.outcomeNote && <p className="text-muted-foreground">Outcome: {x.outcomeNote}</p>}
            {!x.closedAt && (
              <div className="flex flex-wrap gap-2">
                <Input className="min-w-60 flex-1" placeholder="Outcome" value={notes[x.id] ?? ""} onChange={(e) => setNotes({ ...notes, [x.id]: e.target.value })} aria-label="Outcome" />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => closeGrievance({ id: x.id, outcomeNote: notes[x.id] ?? "" }), "Closed.")}>Close</Button>
              </div>
            )}
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Company" value={g.legalEntityId} onChange={(v) => setG({ ...g, legalEntityId: v })} options={cos.map((c) => ({ value: c.id, label: c.name }))} />
          <Select label="Type" value={g.type} onChange={(v) => setG({ ...g, type: v })} options={types} />
          <Textarea rows={1} className="min-w-60 flex-1" placeholder="Summary" value={g.summary} onChange={(e) => setG({ ...g, summary: e.target.value })} aria-label="Summary" />
          <Button size="sm" disabled={busy} onClick={() => run(() => recordGrievance({ ...g, type: g.type as "GENERAL" }), "Recorded.")}>Record</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function PeopleRecords({ p }: { p: RecordsPage }) {
  const { busy, run } = useRun();
  const [dates, setDates] = React.useState<Record<string, string>>({});
  const [why, setWhy] = React.useState<Record<string, string>>({});
  return (
    <Card>
      <CardHeader><CardTitle className="text-copy">Exits and probation</CardTitle><CardDescription>Resignation or not (KPI 11; a missing type counts as voluntary). Probation is a human decision, recorded once.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          {p.exits.map((x) => (
            <div key={x.journeyId} className="flex flex-wrap items-center gap-2 text-detail">
              <span className="font-medium">{x.name}</span>
              <Select label="Exit type" value={x.exitType ?? ""} onChange={(v) => v && run(() => setExitType({ journeyId: x.journeyId, exitType: v as "VOLUNTARY", note: why[x.journeyId] }), "Saved.")} options={[{ value: "", label: "Not recorded" }, { value: "VOLUNTARY", label: "Voluntary (resigned)" }, { value: "INVOLUNTARY", label: "Involuntary" }]} />
              {x.exitType && !x.correctedAt && <Input className="w-72" placeholder="Reason, if correcting (management)" value={why[x.journeyId] ?? ""} onChange={(e) => setWhy({ ...why, [x.journeyId]: e.target.value })} aria-label="Correction reason" />}
              {x.correctedAt && <span className="text-meta text-muted-foreground">corrected {fmtIst(x.correctedAt)}</span>}
            </div>
          ))}
          {!p.exits.length && <p className="text-detail text-muted-foreground">No exits in the last year.</p>}
        </div>
        <div className="space-y-2">
          {p.probations.map((x) => (
            <div key={x.employeeId} className="flex flex-wrap items-center gap-2 text-detail">
              <span className="font-medium">{x.name}</span>
              {x.outcome ? <StatusPill label={`${x.outcome.replace("_", " ").toLowerCase()} ${fmtIst(x.decidedAt)}`} hue="emerald" size="xs" /> : (
                <>
                  <Input className="w-40" type="date" value={dates[x.employeeId] ?? x.probationEndDate?.slice(0, 10) ?? ""} onChange={(e) => setDates({ ...dates, [x.employeeId]: e.target.value })} aria-label="Probation ends" />
                  <Button size="sm" variant="outline" disabled={busy || !dates[x.employeeId]} onClick={() => run(() => setProbationEnd({ employeeId: x.employeeId, probationEndDate: dates[x.employeeId] }), "Saved.")}>Set end date</Button>
                  {x.probationEndDate && (["CONFIRMED", "EXTENDED", "NOT_CONFIRMED"] as const).map((o) => (
                    <Button key={o} size="sm" variant="ghost" disabled={busy} onClick={() => run(() => decideProbation({ employeeId: x.employeeId, outcome: o }), "Recorded.")}>{o === "CONFIRMED" ? "Confirm" : o === "EXTENDED" ? "Extend" : "Not confirmed"}</Button>
                  ))}
                </>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function RecordsView({ p }: { p: RecordsPage }) {
  return (
    <div className="space-y-6">
      {p.companies.some((c) => c.canRecord) && <Filings p={p} />}
      <Payroll p={p} />
      <Grievances p={p} />
      {p.companies.some((c) => c.canRecord) && <PeopleRecords p={p} />}
    </div>
  );
}
