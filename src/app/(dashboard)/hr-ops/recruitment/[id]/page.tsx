import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getRequisitionDetail } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { ExplainDelayButton, RequisitionActions } from "../_components/requisition-actions";

export const metadata: Metadata = { title: "Hiring request" };

const money = (n: number | null) => (n == null ? "Not set (every offer needs management)" : `₹${n.toLocaleString("en-IN")}`);

export default async function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getRequisitionDetail(id);
  const back = (
    <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment"><ArrowLeft className="size-4" /> Hiring requests</Link></Button>
  );
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Hiring request" actions={back} />
        <EmptyState tone="warning" title="This hiring request isn't available" description={res.error} />
      </div>
    );
  }
  const r = res.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title={r.title}
        eyebrow={`Hiring request · ${r.company}`}
        description={`${r.bandLabel}${r.urgency === "URGENT" ? " · urgent" : ""}${r.complexity === "COMPLEX" ? " · complex" : ""} · ${r.positions} position${r.positions === 1 ? "" : "s"}${r.department ? ` · ${r.department}` : ""} · owner ${r.ownerName}`}
        actions={<div className="flex flex-wrap gap-2">{back}{r.links.opening && <Button asChild variant="ghost" size="sm"><Link href={`/recruitment/jobs/${r.jobOpeningId}`}>ATS opening</Link></Button>}</div>}
      />
      {r.openingMadeForRequest && !r.publishedAt && (
        <p className="rounded-xl border bg-card px-4 py-3 text-body">
          Raised as a hiring request without a job opening. An ATS opening was made for it, on hold and not on the careers page. After approval, HR writes the job description there and marks the request published, which puts the opening live.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <StatusPill label={r.statusLabel} hue={r.status === "FILLED" ? "emerald" : r.status === "CANCELLED" ? "neutral" : r.status === "RAISED" ? "amber" : r.status === "ON_HOLD" ? "slate" : "indigo"} />
        <RequisitionActions id={r.id} status={r.status} canWork={r.access.canWork} isManagement={r.access.isManagement} canDecide={r.access.canDecide} jdFinalised={!!r.jdFinalisedAt} published={!!r.publishedAt} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-copy">Deadlines (calendar days)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-body">
            {!r.deadlines.length && <p className="text-muted-foreground">Deadlines start when management approves the request.</p>}
            {r.deadlines.map((d) => (
              <div key={d.kind} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
                <div>
                  <div className="font-medium">{d.label}</div>
                  <div className="text-meta text-muted-foreground">Due {fmtIst(d.dueAt)}{d.metAt ? ` · met ${fmtIst(d.metAt)}` : ""}{d.lateLabel ? ` · late ${d.lateLabel} (HR's share ${d.hrLateLabel})` : ""}</div>
                </div>
                {d.metAt ? <StatusPill label={d.breached ? "Met late" : "Met"} hue={d.breached ? "amber" : "emerald"} size="xs" /> : d.breached ? <StatusPill label={`${Math.max(1, -d.daysLeft)} d over`} hue="red" size="xs" /> : <StatusPill label={d.daysLeft === 0 ? "Due today" : `${d.daysLeft} d left`} hue={d.daysLeft <= 1 ? "amber" : "sky"} size="xs" />}
              </div>
            ))}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 pt-2 text-detail">
              <dt className="text-muted-foreground">Raised</dt><dd>{fmtIst(r.raisedAt)} by {r.raisedBy}</dd>
              <dt className="text-muted-foreground">Decided</dt><dd>{r.approvedAt ? `${fmtIst(r.approvedAt)} by ${r.decidedBy}` : r.decidedBy ? `by ${r.decidedBy}` : "—"}</dd>
              <dt className="text-muted-foreground">Deadlines started</dt><dd>{fmtIst(r.clockStartAt)}{r.signingDate ? ` (signing ${fmtIst(r.signingDate)})` : ""}</dd>
              <dt className="text-muted-foreground">Policy</dt><dd>{r.policyKey ?? "—"}{r.optionalStages.length ? ` · optional: ${r.optionalStages.join(", ")}` : ""}</dd>
              <dt className="text-muted-foreground">Time on hold</dt><dd>{r.heldMinutes ? `${Math.round(r.heldMinutes / 60)} h` : "—"}{r.holdReason ? ` · ${r.holdReason}` : ""}</dd>
              <dt className="text-muted-foreground">Band top</dt><dd>{money(r.ctcBandMax)}</dd>
              <dt className="text-muted-foreground">Steps</dt><dd>JD {r.jdFinalisedAt ? fmtIst(r.jdFinalisedAt) : "—"} · published {r.publishedAt ? fmtIst(r.publishedAt) : "—"}</dd>
              {r.benchRole && <><dt className="text-muted-foreground">Bench</dt><dd><Link className="underline" href="/hr-ops/recruitment/bench">{r.benchRole.name}</Link></dd></>}
              {r.closeReason && <><dt className="text-muted-foreground">Closed</dt><dd>{r.closeReason}</dd></>}
            </dl>
            <p className="pt-1 text-detail">Reason: {r.reason}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-copy">Waiting on management · time lost {r.mgmtLostLabel}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-body">
            <p className="text-detail text-muted-foreground">Calendar hours. Time past these is management&apos;s, not HR&apos;s, and is taken out of HR&apos;s figures.</p>
            {!r.clocks.length && <p className="text-muted-foreground">Nothing has waited on management yet.</p>}
            {r.clocks.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
                <div>
                  <div className="font-medium">{c.label}</div>
                  <div className="text-meta text-muted-foreground">{c.ownerName} · due {fmtIst(c.dueAt)}{c.metAt ? ` · done ${fmtIst(c.metAt)}` : ""}</div>
                </div>
                {c.lostMinutes ? <StatusPill label={`${Math.round(c.lostMinutes / 60)} h lost`} hue="red" size="xs" /> : <StatusPill label={c.metAt ? "On time" : "Running"} hue={c.metAt ? "emerald" : "sky"} size="xs" />}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-copy">Candidates by stage</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {r.pipeline.map((st) => (
              <div key={st.stage} className={`rounded-lg border px-3 py-2 ${st.candidates.length ? "" : "opacity-60"}`}>
                <div className="flex items-center justify-between text-detail font-medium"><span>{st.label}</span><span>{st.candidates.length}</span></div>
                {st.candidates.map((c) => (r.links.candidates ? <Link key={c.applicationId} href={`/recruitment/candidates/${c.candidateId}`} className="block truncate text-meta hover:underline">{c.name}</Link> : <span key={c.applicationId} className="block truncate text-meta">{c.name}</span>))}
              </div>
            ))}
          </div>
          {r.exits.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-3 text-detail text-muted-foreground">
              {r.exits.map((x) => <span key={x.stage}>{x.label}: {x.candidates.map((c) => c.name).join(", ")}</span>)}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-copy">Delays and inactivity</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-body">
            {!r.flags.length && <p className="text-muted-foreground">None so far.</p>}
            {r.flags.map((f) => (
              <div key={f.id} className="rounded-lg border px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{f.label}{f.kind === "INACTIVE" ? "" : " deadline missed"}</span>
                  {f.resolvedAt ? <StatusPill label="Closed" hue="slate" size="xs" /> : <StatusPill label="Open" hue="red" size="xs" />}
                </div>
                <div className="text-meta text-muted-foreground">{f.kind === "INACTIVE" ? "Inactive since" : "Due"} {fmtIst(f.dueAt)} · flagged {fmtIst(f.raisedAt)}{f.resolvedAt ? ` · closed ${fmtIst(f.resolvedAt)}` : ""}</div>
                {f.reason ? <p className="mt-1 text-detail">“{f.reason}” — {f.reasonBy}</p> : r.access.isOwner && !f.resolvedAt && <div className="mt-2"><ExplainDelayButton flagId={f.id} /></div>}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-copy">Fair hiring: relationships, evaluators, approvals</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-body">
            {!r.conflicts.length && !r.approvals.length && <p className="text-muted-foreground">No relationships declared or found, and no approvals yet.</p>}
            {r.conflicts.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-2">
                <StatusPill label={c.source === "HARD_MATCH" ? "Possible link" : c.source === "REFERRAL" ? "Referral" : "Declared"} hue={c.status === "DISMISSED" ? "slate" : "rose"} size="xs" />
                <span>{c.person} ↔ {r.links.candidates ? <Link className="underline" href={`/recruitment/candidates/${c.candidateId}`}>{c.candidate}</Link> : c.candidate} · {c.detail} · {c.status.toLowerCase()}</span>
              </div>
            ))}
            {r.evaluators.map((e, i) => <div key={i} className="text-detail">Independent evaluator for {e.candidate}: {e.name} ({e.reason})</div>)}
            {r.approvals.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 text-detail">
                <StatusPill label={a.status === "PENDING" ? "Waiting" : a.status === "APPROVED" ? "Approved" : "Rejected"} hue={a.status === "PENDING" ? "amber" : a.status === "APPROVED" ? "emerald" : "red"} size="xs" />
                <span>{a.label} · {a.candidate} · asked by {a.requestedBy} {fmtIst(a.requestedAt)}{a.decidedBy ? ` · decided by ${a.decidedBy}` : ""}{a.decisionNote ? ` — ${a.decisionNote}` : ""}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-copy">History</CardTitle></CardHeader>
        <CardContent>
          <ol className="space-y-1 text-detail">
            {r.history.map((h, i) => (
              <li key={i} className="flex gap-3"><span className="w-36 shrink-0 text-muted-foreground">{fmtIst(h.at)}</span><span className="w-32 shrink-0 truncate">{h.who}</span><span>{h.text}</span></li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
