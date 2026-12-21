"use client";

// HR-ops Phase 4 panel on the ATS candidate page (shown only while the
// "recruitment" switch is on): the candidate's mandatory record, relationship
// declarations, conflicts, stage moves under the band rules, blind scorecards
// and the offer prerequisites. The server enforces every rule shown here.

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import {
  declareRelationship,
  getCandidateHrPanel,
  moveCandidateStage,
  requestOfferApprovals,
  requestSkipApproval,
  setOfferSelectionReason,
  submitScorecard,
  updateCandidateHiringRecord,
} from "@/actions/hr-ops-recruitment.actions";
import { RECOMMENDATIONS, RECOMMENDATION_LABEL } from "@/lib/hr-ops/recruitment";
import { fmtIst } from "@/lib/hr-ops/labels";

type Panel = Extract<Extract<Awaited<ReturnType<typeof getCandidateHrPanel>>, { success: true }>["data"], { on: true }>;
const NONE = "__none__";

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, done: string): Promise<boolean> => {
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

function Declare({ candidateId, context, label, employees }: { candidateId: string; context: "CANDIDATE" | "EVALUATION" | "OFFER"; label: string; employees: Panel["employees"] }) {
  const { busy, run } = useRun();
  const [rel, setRel] = React.useState<"NONE" | "FAMILY" | "PERSONAL">("NONE");
  const [emp, setEmp] = React.useState(NONE);
  const [detail, setDetail] = React.useState("");
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="text-detail font-medium">{label}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={rel} onValueChange={(v) => setRel(v as typeof rel)}>
          <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="NONE">No relationship</SelectItem><SelectItem value="FAMILY">Family</SelectItem><SelectItem value="PERSONAL">Personal / friend</SelectItem></SelectContent>
        </Select>
        {context === "CANDIDATE" && rel !== "NONE" && (
          <Select value={emp} onValueChange={setEmp}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Which employee" /></SelectTrigger>
            <SelectContent><SelectItem value={NONE}>Which employee</SelectItem>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {rel !== "NONE" && <Input className="min-w-[180px] flex-1" placeholder="What the relationship is" value={detail} onChange={(e) => setDetail(e.target.value)} />}
        <Button size="sm" disabled={busy} onClick={() => run(() => declareRelationship({ candidateId, context, relationship: rel, relatedEmployeeId: emp === NONE ? null : emp, detail }), rel === "NONE" ? "Declared: no relationship." : "Declared — you're now kept out of this candidate's decisions.")}>Declare</Button>
      </div>
    </div>
  );
}

function HiringRecord({ p }: { p: Panel }) {
  const { busy, run } = useRun();
  const [source, setSource] = React.useState(p.candidate.source ?? "");
  const [refName, setRefName] = React.useState(p.candidate.referralName ?? "");
  const [refEmp, setRefEmp] = React.useState(p.candidate.referredByEmployeeId ?? NONE);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-meta text-muted-foreground">Source<Input className="w-40" value={source} onChange={(e) => setSource(e.target.value)} placeholder="LinkedIn, Referral…" /></label>
      <label className="grid gap-1 text-meta text-muted-foreground">Referred by (name)<Input className="w-44" value={refName} onChange={(e) => setRefName(e.target.value)} /></label>
      <label className="grid gap-1 text-meta text-muted-foreground">Referring employee
        <Select value={refEmp} onValueChange={setRefEmp} disabled={!!p.candidate.referredByEmployeeId}>
          <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={NONE}>Not an employee</SelectItem>{p.employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
        </Select>
      </label>
      <Button size="sm" disabled={busy} onClick={() => run(() => updateCandidateHiringRecord({ candidateId: p.candidate.id, source, referralName: refName, referredByEmployeeId: refEmp === NONE ? null : refEmp }), "Saved.")}>Save</Button>
    </div>
  );
}

function StageMove({ app }: { app: Panel["applications"][number] }) {
  const { busy, run } = useRun();
  const [to, setTo] = React.useState("");
  const [reason, setReason] = React.useState("");
  const target = app.targets.find((t) => t.stage === to);
  return (
    <div className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{app.jobTitle}</span>
        <StatusPill label={app.stageLabel} hue="indigo" size="xs" />
        {!app.requisitionId && <span className="text-meta text-muted-foreground">no requisition — band rules don&apos;t apply</span>}
        {app.requisitionId && app.requisitionStatus === "RAISED" && <span className="text-meta text-amber-600">requisition waiting for approval</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Select value={to} onValueChange={setTo}>
          <SelectTrigger className="w-60"><SelectValue placeholder="Move to…" /></SelectTrigger>
          <SelectContent>{app.targets.map((t) => <SelectItem key={t.stage} value={t.stage}>{t.label}{t.needsApproval ? " (needs approval)" : ""}</SelectItem>)}</SelectContent>
        </Select>
        {target && (target.needsReason || target.needsApproval) && <Input className="min-w-[200px] flex-1" placeholder={target.needsApproval ? "Why skip the stages (for the approver)" : "Reason (mandatory)"} value={reason} onChange={(e) => setReason(e.target.value)} />}
        {target && !target.needsApproval && <Button size="sm" disabled={busy} onClick={async () => { if (await run(() => moveCandidateStage({ applicationId: app.id, to, reason }), "Moved.")) { setTo(""); setReason(""); } }}>Move</Button>}
        {target?.needsApproval && <Button size="sm" variant="outline" disabled={busy || reason.trim().length < 10} onClick={async () => { if (await run(() => requestSkipApproval({ applicationId: app.id, to, reason }), "Approval requested from management.")) { setTo(""); setReason(""); } }}>Request approval</Button>}
      </div>
      <p className="mt-1 text-meta text-muted-foreground">Offer released and accepted follow the offer itself; joining confirmed and joined follow Create employee.</p>
    </div>
  );
}

function ScorecardForm({ interview, criteria }: { interview: Panel["interviewsOwed"][number]; criteria: string[] }) {
  const { busy, run } = useRun();
  const [ratings, setRatings] = React.useState<Record<string, number>>({});
  const [overall, setOverall] = React.useState(0);
  const [rec, setRec] = React.useState<string>("");
  const [notes, setNotes] = React.useState("");
  const score = (v: number, set: (n: number) => void) => (
    <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <Button key={n} type="button" size="sm" variant={v === n ? "default" : "outline"} className="h-7 w-7 p-0" onClick={() => set(n)}>{n}</Button>)}</div>
  );
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="text-detail font-medium">Your scorecard · {interview.round} · {fmtIst(interview.scheduledAt)}</div>
      <p className="text-meta text-muted-foreground">Others&apos; scores stay hidden from you until yours is in.</p>
      {criteria.map((c) => <div key={c} className="flex flex-wrap items-center justify-between gap-2 text-detail"><span>{c}</span>{score(ratings[c] ?? 0, (n) => setRatings((r) => ({ ...r, [c]: n })))}</div>)}
      <div className="flex flex-wrap items-center justify-between gap-2 text-detail font-medium"><span>Overall</span>{score(overall, setOverall)}</div>
      <Select value={rec} onValueChange={setRec}>
        <SelectTrigger className="w-48"><SelectValue placeholder="Recommendation" /></SelectTrigger>
        <SelectContent>{RECOMMENDATIONS.map((r) => <SelectItem key={r} value={r}>{RECOMMENDATION_LABEL[r]}</SelectItem>)}</SelectContent>
      </Select>
      <Textarea rows={2} placeholder="Written feedback" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <Button size="sm" disabled={busy || !rec || !overall || criteria.some((c) => !ratings[c])} onClick={() => run(() => submitScorecard({ interviewId: interview.id, ratings, overall, recommendation: rec as (typeof RECOMMENDATIONS)[number], notes }), "Scorecard submitted.")}>Submit scorecard</Button>
    </div>
  );
}

function OfferBlock({ offer }: { offer: Panel["offers"][number] }) {
  const { busy, run } = useRun();
  const [reason, setReason] = React.useState(offer.selectionReason ?? "");
  const draft = offer.status === "DRAFT";
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{offer.ctc != null ? `Offer ₹${offer.ctc.toLocaleString("en-IN")}` : "Offer (pay visible to management, the HR head and those taking part)"}</span>
        <StatusPill label={offer.status} hue={offer.status === "ACCEPTED" ? "emerald" : offer.status === "DRAFT" ? "slate" : "sky"} size="xs" />
        {offer.aboveBand && <StatusPill label={offer.bandMax == null ? "No band top set — management approval" : "Above band — management approval"} hue="amber" size="xs" />}
      </div>
      {draft && (
        <>
          <Textarea rows={2} placeholder="Documented selection reason (why this candidate)" value={reason} onChange={(e) => setReason(e.target.value)} disabled={offer.approvals.length > 0} />
          {offer.approvals.length === 0 && <Button size="sm" variant="outline" disabled={busy || reason.trim().length < 10 || reason === offer.selectionReason} onClick={() => run(() => setOfferSelectionReason({ offerId: offer.id, reason }), "Selection reason saved.")}>Save reason</Button>}
        </>
      )}
      {offer.approvals.length > 0 && (
        <div className="flex flex-wrap gap-2">{offer.approvals.map((a) => <StatusPill key={a.id} label={`${a.label}: ${a.status.toLowerCase()}`} hue={a.status === "APPROVED" ? "emerald" : a.status === "PENDING" ? "amber" : "red"} size="xs" />)}</div>
      )}
      {draft && offer.missing.length > 0 && <p className="text-meta text-muted-foreground">Before release: {offer.missing.join(" · ")}</p>}
      {draft && offer.missing.length === 0 && <p className="text-meta text-emerald-700">All prerequisites met — the offer can be released (Offers above).</p>}
      {draft && !!offer.selectionReason && offer.missing.some((m) => m !== "Documented selection reason") && (
        <Button size="sm" disabled={busy} onClick={() => run(() => requestOfferApprovals(offer.id), "Approvals requested.")}>Request approvals</Button>
      )}
    </div>
  );
}

export function HrPanel({ p }: { p: Panel }) {
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-copy"><ShieldCheck className="size-4" /> Hiring accountability and fair hiring</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-body">
        {p.iAmConflicted && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-detail text-destructive">You have a declared or possible relationship with this candidate: you can&apos;t evaluate, approve, negotiate or decide for them.</p>}
        {p.gaps.length > 0 && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-detail">Mandatory before the candidate moves on: {p.gaps.join(", ")}.</p>}

        {p.canWork && <HiringRecord p={p} />}

        <div className="grid gap-2 lg:grid-cols-2">
          {p.canWork && !p.declarations.some((d) => d.context === "CANDIDATE") && <Declare candidateId={p.candidate.id} context="CANDIDATE" label="The candidate's declaration: related to anyone here?" employees={p.employees} />}
          {!p.declaredEvaluation && <Declare candidateId={p.candidate.id} context="EVALUATION" label="Your declaration (before you evaluate)" employees={p.employees} />}
          {!p.declaredOffer && (p.declaredEvaluation || p.offerStageOpen) && <Declare candidateId={p.candidate.id} context="OFFER" label="Your declaration again, for the offer stage (needed before making an offer)" employees={p.employees} />}
        </div>

        {(p.conflicts.length > 0 || p.evaluators.length > 0) && (
          <div className="space-y-1">
            {p.conflicts.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-2 text-detail">
                <StatusPill label={c.source === "HARD_MATCH" ? "Possible link" : c.source === "REFERRAL" ? "Referral" : "Declared"} hue={c.status === "DISMISSED" ? "slate" : "rose"} size="xs" />
                {c.person} · {c.detail} · {c.status.toLowerCase()}
              </div>
            ))}
            {p.evaluators.map((e) => <div key={e.id} className="text-detail">Independent evaluator: {e.name} ({e.reason})</div>)}
          </div>
        )}

        {p.applications.length > 0 && <div className="space-y-2">{p.applications.map((a) => (p.canWork ? <StageMove key={a.id} app={a} /> : <div key={a.id} className="text-detail">{a.jobTitle}: {a.stageLabel}</div>))}</div>}

        {p.interviewsOwed.map((i) => <ScorecardForm key={i.id} interview={i} criteria={p.criteria} />)}
        {(p.scorecards.length > 0 || p.hiddenScorecards > 0) && (
          <div className="space-y-2">
            <div className="text-detail font-medium">Scorecards</div>
            {p.hiddenScorecards > 0 && <p className="text-meta text-muted-foreground">{p.hiddenScorecards} other scorecard{p.hiddenScorecards === 1 ? "" : "s"} hidden until you submit yours.</p>}
            {p.scorecards.map((s) => (
              <div key={s.id} className="rounded-lg border px-3 py-2 text-detail">
                <div className="font-medium">{s.interviewer} · overall {s.overall}/5 · {s.recommendation}</div>
                <div className="text-meta text-muted-foreground">{Object.entries(s.ratings).map(([k, v]) => `${k} ${v}`).join(" · ")} · {fmtIst(s.at)}</div>
                {s.notes && <p className="mt-1">{s.notes}</p>}
              </div>
            ))}
          </div>
        )}

        {p.offers.length > 0 && <div className="space-y-2">{p.offers.map((o) => <OfferBlock key={o.id} offer={o} />)}</div>}

        {p.declarations.length > 0 && (
          <details className="text-meta text-muted-foreground">
            <summary className="cursor-pointer">Declarations on record ({p.declarations.length})</summary>
            <ul className="mt-1 space-y-0.5">{p.declarations.map((d) => <li key={d.id}>{fmtIst(d.at)} · {d.by} · {d.context.toLowerCase()} · {d.relationship.toLowerCase()}{d.related ? ` (${d.related})` : ""}{d.detail ? ` — ${d.detail}` : ""}</li>)}</ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
