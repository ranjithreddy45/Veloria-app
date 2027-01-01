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
  confirmHrRecord,
  decideProbation,
  getFilingProof,
  markFilingFiled,
  recordGrievance,
  recordPayrollCorrection,
  recordStatutoryNotice,
  setExitType,
  setProbationEnd,
  type Confirmation,
  type RecordsPage,
} from "@/actions/hr-ops-records.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { openEvidence, readEvidenceFile } from "@/lib/hr-ops/open-evidence";
import { statutoryDueDayKey, type FilingKind } from "@/lib/hr-ops/statutory";

type R<T = unknown> = { success: true; data?: T } | { success: false; error: string };

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = async <T,>(fn: () => Promise<R<T>>, done: string | ((data: T | undefined) => string)) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) { toast.error(r.error); return false; }
    toast.success(typeof done === "function" ? done(r.data) : done);
    router.refresh();
    return true;
  };
  return { busy, run };
}

const Select = ({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }) => (
  <select className="h-10 max-w-full rounded-[var(--look-r-field,9px)] border border-input bg-card px-2.5 text-[13px] text-foreground" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);

/** D121: an entry waiting for management, and the button for those who may confirm it. */
function Confirm({ c, kind, id }: { c: Confirmation; kind: "FILING" | "EXIT" | "GRIEVANCE"; id: string }) {
  const { busy, run } = useRun();
  if (!c.needed) return null;
  if (c.confirmedAt) return <StatusPill label={`Confirmed by management ${fmtIst(c.confirmedAt)}`} hue="emerald" size="xs" />;
  return (
    <>
      <StatusPill label="Waiting for Management to confirm (not counted yet)" hue="amber" size="xs" />
      {c.canConfirm && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => confirmHrRecord({ kind, id }), "Confirmed.")}>Confirm</Button>}
    </>
  );
}

async function openProof(id: string) {
  const r = await getFilingProof(id);
  if (!r.success) { toast.error(r.error); return; }
  openEvidence(r.data.data, r.data.fileName, r.data.mimeType);
}

function Filings({ p }: { p: RecordsPage }) {
  const { busy, run } = useRun();
  const cos = p.companies.filter((c) => c.canRecord);
  const [f, setF] = React.useState({ legalEntityId: cos[0]?.id ?? "", kind: "PF", periodKey: "", dueDate: "" });
  const [n, setN] = React.useState({ legalEntityId: cos[0]?.id ?? "", kind: "NOTICE", receivedOn: "", detail: "" });
  const name = (id: string) => p.companies.find((c) => c.id === id)?.name ?? id;
  const canRecord = (id: string) => cos.some((c) => c.id === id);
  const fixedDue = f.periodKey ? statutoryDueDayKey(f.kind as FilingKind, f.periodKey) : null;
  return (
    <Card id="HrStatutoryFiling">
      <CardHeader><CardTitle>Statutory filings and notices</CardTitle><CardDescription>A filing is marked filed only with its proof, and then locked.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="divide-y divide-[color:var(--look-rule,var(--border))] overflow-hidden rounded-[11px] border border-border">
          {p.filings.length === 0 && <p className="p-3 text-detail text-muted-foreground">No filings listed yet.</p>}
          {p.filings.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 p-3 text-detail">
              <span className="font-medium">{x.kind} {x.periodKey}</span>
              <span className="text-muted-foreground">{name(x.legalEntityId)} · due {x.dueDate.slice(0, 10)}</span>
              <Confirm c={x.confirmation} kind="FILING" id={x.id} />
              {x.filedAt ? (
                <>
                  <StatusPill label={`Filed ${fmtIst(x.filedAt)}`} hue="emerald" size="xs" />
                  {x.proofName && <button type="button" className="text-primary hover:underline" onClick={() => openProof(x.id)}>Open proof ({x.proofName})</button>}
                </>
              ) : canRecord(x.legalEntityId) ? (
                <label className="ml-auto cursor-pointer text-primary">
                  Mark filed with proof (PDF or picture)
                  <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const f = await readEvidenceFile(file);
                    await run(() => markFilingFiled({ id: x.id, file: f }), "Marked filed.");
                  }} />
                </label>
              ) : <span className="ml-auto text-meta text-muted-foreground">Not filed yet</span>}
            </div>
          ))}
        </div>
        {cos.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <Select label="Company" value={f.legalEntityId} onChange={(v) => setF({ ...f, legalEntityId: v })} options={cos.map((c) => ({ value: c.id, label: c.name }))} />
            <Select label="Kind" value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={["PF", "ESI", "PT", "LWF", "SE"].map((k) => ({ value: k, label: k }))} />
            <Input className="w-28" placeholder="YYYY-MM" value={f.periodKey} onChange={(e) => setF({ ...f, periodKey: e.target.value })} aria-label="For month" />
            {["PF", "ESI", "PT"].includes(f.kind) ? (
              <span className="text-meta text-muted-foreground">Due {fixedDue ?? "on the statutory day"} (set by law)</span>
            ) : (
              <Input className="w-40" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} aria-label="Due date" />
            )}
            <Button size="sm" disabled={busy} onClick={() => run(() => addStatutoryFiling({ ...f, kind: f.kind as "PF" }), "Filing added.")}>Add filing due</Button>
          </div>
        )}
        <div className="space-y-2" id="HrStatutoryNotice">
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
      <CardHeader><CardTitle>Corrections after a payroll run</CardTitle><CardDescription>One row per correction, with the reason. No amounts are kept here.</CardDescription></CardHeader>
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
  const [g, setG] = React.useState({ legalEntityId: cos[0]?.id ?? "", type: cos[0]?.canGrievances ? "GENERAL" : "POSH", summary: "", aboutEmployeeId: "", raisedByEmployeeId: "" });
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  if (!cos.length) return null;
  const co = cos.find((c) => c.id === g.legalEntityId);
  // S-1: who it is about decides who handles it (never that person or their reporting line).
  const staff = p.people.filter((x) => x.legalEntityId === g.legalEntityId);
  const types = [...(co?.canGrievances ? [{ value: "GENERAL", label: "Grievance" }, { value: "DISCIPLINE", label: "Disciplinary action" }] : []), ...(co?.canPosh ? [{ value: "POSH", label: "POSH complaint" }] : [])];
  return (
    <Card id="HrGrievance">
      <CardHeader><CardTitle>Grievances and disciplinary actions</CardTitle><CardDescription>Closed within 7 working days, with the outcome recorded. POSH complaints are seen only by the Internal Committee and never scored. A grievance is never shown to the person it is about or anyone in their reporting line: one about HR goes to management, one about management to the CEO.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        {p.grievances.map((x) => (
          <div key={x.id} className="space-y-1 rounded-[11px] border border-border p-3.5 text-detail">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill label={x.type === "POSH" ? "POSH" : x.type === "DISCIPLINE" ? "Disciplinary" : "Grievance"} hue={x.type === "POSH" ? "pink" : "slate"} size="xs" />
              <Confirm c={x.confirmation} kind="GRIEVANCE" id={x.id} />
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
        {!p.grievances.length && <p className="text-detail text-muted-foreground">None to show.</p>}
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Company" value={g.legalEntityId} onChange={(v) => setG({ ...g, legalEntityId: v, aboutEmployeeId: "", raisedByEmployeeId: "" })} options={cos.map((c) => ({ value: c.id, label: c.name }))} />
          <Select label="Type" value={g.type} onChange={(v) => setG({ ...g, type: v })} options={types} />
          <Select label="About" value={g.aboutEmployeeId} onChange={(v) => setG({ ...g, aboutEmployeeId: v })} options={[{ value: "", label: "About: nobody in particular" }, ...staff.map((x) => ({ value: x.id, label: `About ${x.name}` }))]} />
          <Select label="Raised by" value={g.raisedByEmployeeId} onChange={(v) => setG({ ...g, raisedByEmployeeId: v })} options={[{ value: "", label: "Raised by: not recorded" }, ...staff.map((x) => ({ value: x.id, label: `Raised by ${x.name}` }))]} />
          <Textarea rows={1} className="min-w-60 flex-1" placeholder="Summary" value={g.summary} onChange={(e) => setG({ ...g, summary: e.target.value })} aria-label="Summary" />
          <Button size="sm" disabled={busy} onClick={() => run(() => recordGrievance({ legalEntityId: g.legalEntityId, type: g.type as "GENERAL", summary: g.summary, aboutEmployeeId: g.aboutEmployeeId || undefined, raisedByEmployeeId: g.raisedByEmployeeId || undefined }), (d) => (d?.handledBy ? `Recorded. ${d.handledBy}` : "Recorded."))}>Record</Button>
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
    <Card id="HrExitDetail">
      <CardHeader><CardTitle>Exits and probation</CardTitle><CardDescription>Resigned or not (a missing type counts as resigned). Probation is a human decision, recorded once.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          {p.exits.map((x) => (
            <div key={x.journeyId} className="flex flex-wrap items-center gap-2 text-detail">
              <span className="font-medium">{x.name}</span>
              {x.canRecord ? (
                <Select label="Exit type" value={x.exitType ?? ""} onChange={(v) => v && run(() => setExitType({ journeyId: x.journeyId, exitType: v as "VOLUNTARY", note: why[x.journeyId] }), "Saved.")} options={[{ value: "", label: "Not recorded" }, { value: "VOLUNTARY", label: "Voluntary (resigned)" }, { value: "INVOLUNTARY", label: "Involuntary" }]} />
              ) : (
                <span className="text-muted-foreground">{x.exitType === "INVOLUNTARY" ? "Involuntary" : x.exitType === "VOLUNTARY" ? "Voluntary (resigned)" : "Not recorded"}</span>
              )}
              <Confirm c={x.confirmation} kind="EXIT" id={x.journeyId} />
              {x.canRecord && x.exitType && !x.correctedAt && <Input className="w-72" placeholder="Reason, if correcting (management)" value={why[x.journeyId] ?? ""} onChange={(e) => setWhy({ ...why, [x.journeyId]: e.target.value })} aria-label="Correction reason" />}
              {x.correctedAt && <span className="text-meta text-muted-foreground">corrected {fmtIst(x.correctedAt)}</span>}
            </div>
          ))}
          {!p.exits.length && <p className="text-detail text-muted-foreground">No exits in the last year.</p>}
        </div>
        <div className="space-y-2" id="HrEmployeeProbation">
          {p.probations.map((x) => (
            <div key={x.employeeId} className="flex flex-wrap items-center gap-2 text-detail">
              <span className="font-medium">{x.name}</span>
              {x.outcome ? <StatusPill label={`${x.outcome.replace("_", " ").toLowerCase()} ${fmtIst(x.decidedAt)}`} hue="emerald" size="xs" /> : (
                <>
                  {x.canSetEnd ? (
                    <>
                      <Input className="w-40" type="date" value={dates[x.employeeId] ?? x.probationEndDate?.slice(0, 10) ?? ""} onChange={(e) => setDates({ ...dates, [x.employeeId]: e.target.value })} aria-label="Probation ends" />
                      <Button size="sm" variant="outline" disabled={busy || !dates[x.employeeId]} onClick={() => run(() => setProbationEnd({ employeeId: x.employeeId, probationEndDate: dates[x.employeeId] }), "Saved.")}>Set end date</Button>
                    </>
                  ) : (
                    <span className="text-muted-foreground">{x.probationEndDate ? `Ends ${x.probationEndDate.slice(0, 10)}` : "No end date yet"}</span>
                  )}
                  {x.canDecide && x.probationEndDate && (["CONFIRMED", "EXTENDED", "NOT_CONFIRMED"] as const).map((o) => (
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
  // Readers (an auditor too) see every section read-only; the forms show only where the viewer records (A5).
  return (
    <div className="space-y-6">
      {p.only && <p className="text-detail text-muted-foreground">Showing only the {p.only.length} record(s) the monthly score counted. <a className="text-primary hover:underline" href="/hr-ops/records">Show everything</a></p>}
      <Filings p={p} />
      <Payroll p={p} />
      <Grievances p={p} />
      <PeopleRecords p={p} />
    </div>
  );
}
