"use client";

// My part in hiring (M1): what an approver, interviewer or independent
// evaluator must do for each candidate — declare first, then submit the blind
// scorecard or decide. Department heads and managers use this without access
// to the ATS. The server enforces every rule shown here.

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { Face } from "@/components/ui/list-card";
import { decideRecApproval, declareRelationship, submitScorecard, type MyPartData } from "@/actions/hr-ops-recruitment.actions";
import { RECOMMENDATIONS, RECOMMENDATION_LABEL } from "@/lib/hr-ops/recruitment";
import { fmtIst } from "@/lib/hr-ops/labels";
import { Decide } from "./queue";

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, done: string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) { toast.error(r.error ?? "Not saved."); return false; }
    toast.success(done);
    router.refresh();
    return true;
  };
  return { busy, run };
}

function Declare({ candidateId, context, label }: { candidateId: string; context: "EVALUATION" | "OFFER"; label: string }) {
  const { busy, run } = useRun();
  const [rel, setRel] = React.useState<"NONE" | "FAMILY" | "PERSONAL">("NONE");
  const [detail, setDetail] = React.useState("");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[11px] border border-border bg-muted/30 p-2.5">
      <span className="text-detail font-medium">{label}</span>
      <Select value={rel} onValueChange={(v) => setRel(v as typeof rel)}>
        <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="NONE">No relationship</SelectItem><SelectItem value="FAMILY">Family</SelectItem><SelectItem value="PERSONAL">Personal / friend</SelectItem></SelectContent>
      </Select>
      {rel !== "NONE" && <Input className="min-w-[180px] flex-1" placeholder="What the relationship is" value={detail} onChange={(e) => setDetail(e.target.value)} />}
      <Button size="sm" className="max-sm:h-10" disabled={busy} onClick={() => run(() => declareRelationship({ candidateId, context, relationship: rel, detail }), rel === "NONE" ? "Declared: no relationship." : "Declared: you're now kept out of this candidate's decisions.")}>Declare</Button>
    </div>
  );
}

function Scorecard({ interview, criteria }: { interview: MyPartData["interviews"][number]; criteria: string[] }) {
  const { busy, run } = useRun();
  const [ratings, setRatings] = React.useState<Record<string, number>>({});
  const [overall, setOverall] = React.useState(0);
  const [rec, setRec] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const score = (v: number, set: (n: number) => void) => (
    <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <Button key={n} type="button" size="sm" variant={v === n ? "default" : "outline"} className="size-10 p-0 sm:size-8" onClick={() => set(n)}>{n}</Button>)}</div>
  );
  return (
    <div className="space-y-2 rounded-[11px] border border-border p-3.5">
      <div className="text-detail font-medium">Your scorecard · {interview.round} · {fmtIst(interview.scheduledAt)}{interview.feedbackDueAt ? ` · due ${fmtIst(interview.feedbackDueAt)}` : ""}</div>
      <p className="text-meta text-muted-foreground">Others&apos; scores stay hidden from you until yours is in.</p>
      {criteria.map((c) => <div key={c} className="flex flex-wrap items-center justify-between gap-2 text-detail"><span>{c}</span>{score(ratings[c] ?? 0, (n) => setRatings((r) => ({ ...r, [c]: n })))}</div>)}
      <div className="flex flex-wrap items-center justify-between gap-2 text-detail font-medium"><span>Overall</span>{score(overall, setOverall)}</div>
      <Select value={rec} onValueChange={setRec}>
        <SelectTrigger className="w-48"><SelectValue placeholder="Recommendation" /></SelectTrigger>
        <SelectContent>{RECOMMENDATIONS.map((r) => <SelectItem key={r} value={r}>{RECOMMENDATION_LABEL[r]}</SelectItem>)}</SelectContent>
      </Select>
      <Textarea rows={2} placeholder="Written feedback" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <Button size="sm" className="max-sm:h-10" disabled={busy || !rec || !overall || criteria.some((c) => !ratings[c])} onClick={() => run(() => submitScorecard({ interviewId: interview.id, ratings, overall, recommendation: rec as (typeof RECOMMENDATIONS)[number], notes }), "Scorecard submitted.")}>Submit scorecard</Button>
    </div>
  );
}

export function MyPart({ data }: { data: MyPartData }) {
  return (
    <div className="space-y-4">
      {data.candidates.map((c) => {
        const approvals = data.approvals.filter((a) => a.candidateId === c.id);
        const interviews = data.interviews.filter((i) => i.candidateId === c.id);
        const evaluation = data.evaluations.find((e) => e.candidateId === c.id);
        const needsOffer = approvals.some((a) => a.needs === "OFFER");
        return (
          <Card key={c.id}>
            <CardHeader><CardTitle className="flex flex-wrap items-center gap-2.5"><Face name={c.name} seed={c.id} />{c.name}{evaluation && <StatusPill label="Independent evaluator" hue="purple" size="xs" />}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-body">
              {c.conflicted && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-detail text-destructive">You have a declared or possible relationship with this candidate: you can&apos;t evaluate, approve or decide for them.</p>}
              {evaluation && <p className="text-detail text-muted-foreground">Assigned as independent evaluator: {evaluation.reason}</p>}
              {!c.conflicted && !c.declaredEvaluation && <Declare candidateId={c.id} context="EVALUATION" label="First, your declaration:" />}
              {!c.conflicted && c.declaredEvaluation && needsOffer && !c.declaredOffer && <Declare candidateId={c.id} context="OFFER" label="Declare again for the offer stage:" />}
              {interviews.map((i) => <Scorecard key={i.id} interview={i} criteria={data.criteria} />)}
              {approvals.map((a) => (
                <div key={a.id} className="rounded-[11px] border border-border p-3.5">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{a.label}</span><span className="text-meta text-muted-foreground">asked by {a.requestedBy} · due {fmtIst(a.dueAt)}</span></div>
                  {a.detail && <div className="text-detail">{a.detail}</div>}
                  <p className="mt-1 text-detail text-muted-foreground">{a.reason}</p>
                  <Decide yes="Approve" noLabel="Reject" run={(yes, note) => decideRecApproval({ id: a.id, decision: yes ? "APPROVE" : "REJECT", note })} />
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
