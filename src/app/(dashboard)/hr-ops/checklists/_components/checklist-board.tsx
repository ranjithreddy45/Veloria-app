"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Cpu, FileText, Loader2, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { completeChecklistItem, explainMissedDay, getChecklistAttachment, verifyChecklistItem, type ChecklistRow, type MyChecklist, type TeamChecklist } from "@/actions/hr-ops-checklist.actions";
import { CHECKLIST_STATUS_LABEL, type ChecklistStatus } from "@/lib/hr-ops/checklist";
import { fmtIst } from "@/lib/hr-ops/labels";
import { openEvidence, readEvidenceFile } from "@/lib/hr-ops/open-evidence";

const STATUS_HUE: Record<ChecklistStatus, Hue> = { OPEN: "blue", DONE: "emerald", AUTO_DONE: "teal", LATE_DONE: "amber", MISSED: "red" };
const FREQ_LABEL = { DAILY: "Today", WEEKLY: "This week", MONTHLY: "This month" } as const;

function StatusFor({ r }: { r: ChecklistRow }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {r.overdue ? <StatusPill label="Overdue" hue="red" size="xs" /> : <StatusPill label={CHECKLIST_STATUS_LABEL[r.status]} hue={STATUS_HUE[r.status]} size="xs" />}
      {r.verificationStatus === "PENDING" && <StatusPill label="Awaiting verification" hue="violet" size="xs" />}
      {r.verificationStatus === "VERIFIED" && <StatusPill label="Verified" hue="emerald" size="xs" />}
      {r.verificationStatus === "REJECTED" && r.status !== "DONE" && r.status !== "LATE_DONE" && <StatusPill label="Not accepted" hue="rose" size="xs" />}
    </span>
  );
}

function Files({ r }: { r: ChecklistRow }) {
  if (!r.attachments.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {r.attachments.map((a) => (
        <Button key={a.id} size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={async () => {
          const res = await getChecklistAttachment(a.id);
          if (!res.success) { toast.error(res.error); return; }
          openEvidence(res.data.data, res.data.fileName, res.data.mimeType);
        }}>
          <FileText className="size-3.5" /> {a.fileName}
        </Button>
      ))}
    </span>
  );
}

function ItemRow({ r, showOwner, showCompany, onChanged }: { r: ChecklistRow; showOwner?: boolean; showCompany: boolean; onChanged: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const canComplete = !showOwner && (r.status === "OPEN" || r.status === "MISSED") && r.verification !== "AUTO";

  async function submit() {
    setBusy(true);
    try {
      const list = fileRef.current?.files ? Array.from(fileRef.current.files) : [];
      const files = await Promise.all(list.map(readEvidenceFile));
      const res = await completeChecklistItem(r.id, { note }, files);
      if (!res.success) { toast.error(res.error); return; }
      toast.success(res.data.status === "LATE_DONE" ? "Done — recorded as late." : "Done.");
      setOpen(false);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="space-y-2 px-5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-body">
          {showOwner && <span className="text-muted-foreground">{r.ownerName} · </span>}
          {r.title}
          {showCompany && <span className="text-muted-foreground"> · {r.company}</span>}
        </span>
        <StatusFor r={r} />
        <span className={`text-detail ${r.overdue || r.status === "MISSED" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>Due {fmtIst(r.dueAt)}</span>
        {canComplete && !open && (
          <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpen(true)}><CheckCircle2 className="size-4" /> Mark done</Button>
        )}
      </div>
      {r.verification === "AUTO" && (
        <div className="flex items-center gap-1.5 text-detail text-muted-foreground"><Cpu className="size-3.5" /> Checked automatically{r.autoDetail ? ` · ${r.autoDetail}` : ""}</div>
      )}
      {r.note && <div className="text-detail text-muted-foreground">Note: {r.note}</div>}
      {r.verifierComment && <div className="text-detail">Verifier: {r.verifierComment}</div>}
      <Files r={r} />
      {open && (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="text-detail"><span className="font-medium">Done means:</span> {r.completionCriteria}</div>
          {r.status === "MISSED" && <div className="text-detail text-destructive">Its period is over — it will be recorded as done late.</div>}
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={r.evidenceRule === "NOTE" ? "What you did (required)" : "Note (optional)"} aria-label="Note" />
          {(r.evidenceRule === "FILE" || r.attachments.length === 0) && (
            <label className="flex items-center gap-2 text-detail">
              <Paperclip className="size-4" />
              <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" aria-label="Proof" />
              {r.evidenceRule === "FILE" && <span className="text-muted-foreground">(a file is required)</span>}
            </label>
          )}
          {r.verification === "VERIFIER" && <div className="text-detail text-muted-foreground">A verifier will confirm it.</div>}
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={submit}>{busy && <Loader2 className="size-4 animate-spin" />} Done</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </li>
  );
}

function VerifyRow({ r, onChanged }: { r: ChecklistRow; onChanged: () => void }) {
  const [comment, setComment] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  async function decide(decision: "VERIFIED" | "REJECTED") {
    setBusy(true);
    const res = await verifyChecklistItem(r.id, { decision, comment });
    setBusy(false);
    if (!res.success) { toast.error(res.error); return; }
    toast.success(decision === "VERIFIED" ? "Verified." : "Sent back to the owner.");
    onChanged();
  }
  return (
    <li className="space-y-2 px-5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-body"><span className="text-muted-foreground">{r.ownerName} · </span>{r.title} <span className="text-muted-foreground">· {r.company}</span></span>
        <span className="text-detail text-muted-foreground">Done {fmtIst(r.completedAt)} · due {fmtIst(r.dueAt)}</span>
      </div>
      <div className="text-detail"><span className="font-medium">Done means:</span> {r.completionCriteria}</div>
      {r.note && <div className="text-detail">Owner&apos;s note: {r.note}</div>}
      <Files r={r} />
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-md" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (required to send back)" aria-label="Verifier comment" />
        <Button size="sm" disabled={busy} onClick={() => decide("VERIFIED")}>Verify</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => decide("REJECTED")}>Send back</Button>
      </div>
    </li>
  );
}

function MissedDay({ d, onChanged }: { d: MyChecklist["missedDays"][number]; onChanged: () => void }) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <li className="space-y-2 px-5 py-3">
      <div className="text-body font-medium">{d.label}</div>
      <div className="text-detail text-muted-foreground">Missed: {d.titles.join(" · ")}</div>
      <div className="flex flex-wrap gap-2">
        <Input className="max-w-xl" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="One short reason for the day" aria-label={`Reason for ${d.label}`} />
        <Button size="sm" disabled={busy} onClick={async () => {
          setBusy(true);
          const res = await explainMissedDay(d.dayKey, reason);
          setBusy(false);
          if (!res.success) { toast.error(res.error); return; }
          toast.success("Saved.");
          onChanged();
        }}>Save</Button>
      </div>
    </li>
  );
}

function TeamView({ team }: { team: TeamChecklist }) {
  const router = useRouter();
  const [from, setFrom] = React.useState(team.from);
  const [to, setTo] = React.useState(team.to);
  const go = (person?: string | null) => {
    const q = new URLSearchParams({ from, to });
    if (person) q.set("person", person);
    router.push(`/hr-ops/checklists?${q.toString()}`);
  };
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-copy">Team</CardTitle>
        <CardDescription>Items due between the two dates. On time counts items done by their deadline (including automatic ones); done late never counts as on time.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-detail">From <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-detail">To <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <Button size="sm" variant="outline" onClick={() => go(team.selected)}>Show</Button>
        </div>
        {team.people.length === 0 ? (
          <p className="text-body text-muted-foreground">No checklist items for the people you can see in these dates.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-body">
              <thead className="text-meta uppercase tracking-wide text-muted-foreground">
                <tr className="text-left"><th className="py-2">Person</th><th>Items</th><th>On time</th><th>Late</th><th>Missed</th><th>Open</th><th>On-time rate</th></tr>
              </thead>
              <tbody className="divide-y">
                {team.people.map((p) => (
                  <tr key={p.employeeId} className={team.selected === p.employeeId ? "bg-muted/40" : ""}>
                    <td className="py-2"><button type="button" className="underline-offset-2 hover:underline" onClick={() => go(p.employeeId)}>{p.name}</button></td>
                    <td>{p.total}</td><td>{p.onTime + p.auto}</td><td>{p.late}</td><td className={p.missed ? "font-semibold text-destructive" : ""}>{p.missed}</td><td>{p.open}</td>
                    <td>{pct(p.onTime + p.auto, p.total - p.open)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {team.selected && (
          <div className="space-y-3">
            {team.reasons.length > 0 && (
              <div className="rounded-lg border p-3">
                <div className="mb-1 text-detail font-medium">Reasons given for missed days</div>
                <ul className="space-y-1 text-detail">{team.reasons.map((r) => <li key={r.dayKey}><span className="text-muted-foreground">{r.label}:</span> {r.reason}</li>)}</ul>
              </div>
            )}
            <ul className="divide-y rounded-lg border">
              {team.rows.map((r) => <ItemRow key={r.id} r={r} showOwner showCompany onChanged={() => router.refresh()} />)}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ChecklistBoard({ my, team, teamError, today }: { my: MyChecklist; team: TeamChecklist | null; teamError: string | null; today: string }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const companies = new Set(my.items.map((i) => i.company));
  const missed = my.items.filter((i) => i.status === "MISSED");
  const current = my.items.filter((i) => i.status !== "MISSED");
  const groups = (["DAILY", "WEEKLY", "MONTHLY"] as const)
    .map((f) => ({ f, rows: current.filter((i) => i.frequency === f && (f !== "DAILY" || i.periodKey === today)) }))
    .filter((g) => g.rows.length);
  const olderOpen = current.filter((i) => i.frequency === "DAILY" && i.periodKey !== today);

  return (
    <div className="space-y-6">
      {my.missedDays.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-copy">Explain missed days</CardTitle>
            <CardDescription>One short reason per day covers all of that day&apos;s missed items.</CardDescription>
          </CardHeader>
          <CardContent className="p-0"><ul className="divide-y">{my.missedDays.map((d) => <MissedDay key={d.dayKey} d={d} onChanged={refresh} />)}</ul></CardContent>
        </Card>
      )}

      {my.toVerify.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-copy">To verify</CardTitle><CardDescription>Items whose owners marked them done. Send one back with a comment if it isn&apos;t.</CardDescription></CardHeader>
          <CardContent className="p-0"><ul className="divide-y">{my.toVerify.map((r) => <VerifyRow key={r.id} r={r} onChanged={refresh} />)}</ul></CardContent>
        </Card>
      )}

      {!my.hasEmployee ? null : my.items.length === 0 ? (
        <EmptyState icon={<CheckCircle2 className="size-6" />} title="No checklist items for you" description="Items appear here for the HR-ops role you hold, on your working days." />
      ) : (
        <>
          {groups.map((g) => (
            <Card key={g.f}>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle className="text-copy">{FREQ_LABEL[g.f]}</CardTitle>
                <span className="text-detail text-muted-foreground">{g.rows.filter((r) => r.status !== "OPEN").length} of {g.rows.length} done</span>
              </CardHeader>
              <CardContent className="p-0"><ul className="divide-y">{g.rows.map((r) => <ItemRow key={r.id} r={r} showCompany={companies.size > 1} onChanged={refresh} />)}</ul></CardContent>
            </Card>
          ))}
          {olderOpen.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-copy">Earlier days</CardTitle></CardHeader>
              <CardContent className="p-0"><ul className="divide-y">{olderOpen.map((r) => <ItemRow key={r.id} r={r} showCompany={companies.size > 1} onChanged={refresh} />)}</ul></CardContent>
            </Card>
          )}
          {missed.length > 0 && (
            <Card className="border-destructive/40">
              <CardHeader>
                <CardTitle className="text-copy">Missed — still to close</CardTitle>
                <CardDescription>These stay here until done. They count as missed in your figures and close as late.</CardDescription>
              </CardHeader>
              <CardContent className="p-0"><ul className="divide-y">{missed.map((r) => <ItemRow key={r.id} r={r} showCompany={companies.size > 1} onChanged={refresh} />)}</ul></CardContent>
            </Card>
          )}
        </>
      )}

      {teamError && <p className="text-body text-destructive">{teamError}</p>}
      {team && <TeamView team={team} />}
      <p className="text-detail text-muted-foreground">The end-of-day report is on its own page: <Link className="underline" href="/hr-ops/eod">End-of-day report</Link>.</p>
    </div>
  );
}
