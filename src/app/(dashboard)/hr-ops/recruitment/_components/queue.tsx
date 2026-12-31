"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { assignEvaluator, decideRecApproval, decideRequisition, reviewConflict, type QueueData } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

/** A candidate's name: a link to the ATS record only for those the ATS opens for, else plain text. */
function CandidateName({ id, name, link }: { id: string; name: string; link: boolean }) {
  return link ? <Link className="font-medium hover:underline" href={`/recruitment/candidates/${id}`}>{name}</Link> : <span className="font-medium">{name}</span>;
}

/** Note box + two decision buttons; the note is required for the negative one. */
export function Decide({ yes, noLabel, run, noNeedsNote = true, yesNeedsNote = false }: { yes: string; noLabel: string; run: (ok: boolean, note: string) => Promise<{ success: boolean; error?: string }>; noNeedsNote?: boolean; yesNeedsNote?: boolean }) {
  const router = useRouter();
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const go = async (ok: boolean) => {
    setBusy(true);
    const r = await run(ok, note);
    setBusy(false);
    if (!r.success) { toast.error(r.error ?? "Not saved."); return; }
    toast.success("Recorded.");
    setNote("");
    router.refresh();
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Input className="min-w-[220px] flex-1" placeholder="Note (required to reject or dismiss)" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button size="sm" disabled={busy || (yesNeedsNote && note.trim().length < 5)} onClick={() => go(true)}>{busy && <Loader2 className="size-4 animate-spin" />} {yes}</Button>
      <Button size="sm" variant="outline" disabled={busy || (noNeedsNote && note.trim().length < 5)} onClick={() => go(false)}>{noLabel}</Button>
    </div>
  );
}

function AssignEvaluator({ candidateId, options }: { candidateId: string; options: QueueData["evaluatorOptions"] }) {
  const router = useRouter();
  const [userId, setUserId] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Select value={userId} onValueChange={setUserId}>
        <SelectTrigger className="w-56"><SelectValue placeholder="Independent evaluator" /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.userId} value={o.userId}>{o.name}</SelectItem>)}</SelectContent>
      </Select>
      <Input className="min-w-[200px] flex-1" placeholder="Why this person" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" disabled={busy || !userId || reason.trim().length < 5} onClick={async () => {
        setBusy(true);
        const r = await assignEvaluator({ candidateId, userId, reason });
        setBusy(false);
        if (!r.success) { toast.error(r.error); return; }
        toast.success("Evaluator assigned.");
        router.refresh();
      }}>Assign</Button>
    </div>
  );
}

export function RecruitmentQueue({ data }: { data: QueueData }) {
  const empty = !data.requisitions.length && !data.approvals.length && !data.conflicts.length && !data.needEvaluator.length;
  if (empty) return <p className={`p-6 text-body text-muted-foreground ${LOOK_CARD}`}>Nothing waiting for you here. Hiring requests to approve, offers and skipped steps to approve, possible relationships with candidates, and candidates needing an independent evaluator appear here.</p>;
  return (
    <div className="space-y-5">
      {data.requisitions.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-copy">Hiring requests to decide (within 24 hours)</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {data.requisitions.map((r) => (
              <div key={r.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {r.dueAt && new Date(r.dueAt) < new Date() && <StatusPill label="Past due" hue="red" size="xs" />}
                  <Link className="font-medium hover:underline" href={`/hr-ops/recruitment/${r.id}`}>{r.title}</Link>
                  <span className="text-detail text-muted-foreground">{r.company} · {r.band} · raised by {r.raisedBy} {fmtIst(r.raisedAt)}{r.dueAt ? ` · due ${fmtIst(r.dueAt)}` : ""}</span>
                </div>
                <p className="mt-1 text-detail">{r.reason}</p>
                <Decide yes="Approve" noLabel="Decline" run={(ok, note) => decideRequisition({ id: r.id, decision: ok ? "APPROVE" : "DECLINE", note })} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {data.approvals.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-copy">Approvals</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {data.approvals.map((a) => (
              <div key={a.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill label={a.label} hue="violet" size="xs" />
                  {a.blocked && <StatusPill label="Blocked" hue="red" size="xs" />}
                  {new Date(a.dueAt) < new Date() && <StatusPill label="Past due" hue="amber" size="xs" />}
                  <CandidateName id={a.candidateId} name={a.candidate} link={!!data.canOpenCandidates} />
                  <span className="text-detail text-muted-foreground">asked by {a.requestedBy} {fmtIst(a.requestedAt)} · due {fmtIst(a.dueAt)}{a.detail ? ` · ${a.detail}` : ""}</span>
                </div>
                <p className="mt-1 text-detail">{a.reason}</p>
                {a.blocked ? <p className="mt-1 text-detail text-destructive">{a.blocked}</p> : <p className="mt-1 text-meta text-muted-foreground">Can decide: {a.approverNames.join(", ") || "—"}</p>}
                {a.canDecide && <Decide yes="Approve" noLabel="Reject" run={(ok, note) => decideRecApproval({ id: a.id, decision: ok ? "APPROVE" : "REJECT", note })} />}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {data.conflicts.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-copy">Possible undeclared links (phone or email match)</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {data.conflicts.map((c) => (
              <div key={c.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <CandidateName id={c.candidateId} name={c.candidate} link={!!data.canOpenCandidates} />
                  <span className="text-detail text-muted-foreground">↔ {c.person} · {c.detail} · found {fmtIst(c.createdAt)}</span>
                </div>
                <p className="mt-1 text-meta text-muted-foreground">Until reviewed, the matched person can&apos;t evaluate or decide for this candidate.</p>
                {c.canReview && <Decide yes="Confirm link" noLabel="Dismiss" yesNeedsNote run={(ok, note) => reviewConflict({ id: c.id, decision: ok ? "CONFIRM" : "DISMISS", note })} />}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {data.needEvaluator.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-copy">Independent evaluator needed</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {data.needEvaluator.map((n) => (
              <div key={n.candidateId} className="rounded-lg border p-3">
                <CandidateName id={n.candidateId} name={n.candidate} link={!!data.canOpenCandidates} />
                <span className="text-detail text-muted-foreground"> · conflicted: {n.people.join(", ") || "an employee without a login"}</span>
                <AssignEvaluator candidateId={n.candidateId} options={data.evaluatorOptions} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
