"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/shared/status-pill";
import { decideScoreDispute, raiseScoreDispute, recalculateScorecard, takeScorecardSnapshot, type ScorecardView } from "@/actions/hr-ops-scorecard.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { RATING_LABEL, type ExcludedItem, type IndicatorResult, type KpiResult, type PartResult, type Ref } from "@/lib/hr-ops/scorecard";
import { REF_TYPE_LABEL, refLink } from "@/lib/hr-ops/scorecard-links";

const BAND_HUE = { FULL: "emerald", HALF: "amber", ZERO: "rose" } as const;

function RefLink({ r }: { r: Ref }) {
  const href = refLink(r);
  const text = r.label ?? `${REF_TYPE_LABEL[r.type] ?? r.type} ${r.id.slice(0, 8)}`;
  return href ? <Link href={href} className="underline-offset-2 hover:underline">{text}</Link> : <span>{text}</span>;
}

type DisputeTarget = { kpiKey: string; ref: Ref } | null;

function RefList({ refs, onDispute }: { refs: Ref[]; onDispute?: (r: Ref) => void }) {
  if (!refs.length) return <p className="text-detail text-muted-foreground">None.</p>;
  return (
    <ul className="space-y-1">
      {refs.map((r) => (
        <li key={`${r.type}:${r.id}`} className="flex flex-wrap items-center gap-2 text-detail">
          <span className="text-muted-foreground">{REF_TYPE_LABEL[r.type] ?? r.type}:</span> <RefLink r={r} />
          {onDispute && <button type="button" className="text-meta text-primary hover:underline" onClick={() => onDispute(r)}>Dispute</button>}
        </li>
      ))}
    </ul>
  );
}

function Excluded({ items }: { items: ExcludedItem[] }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1">
      <p className="text-meta font-medium text-muted-foreground">Taken off the clock or left out (always shown, with who confirmed it)</p>
      <ul className="space-y-1">
        {items.map((x, n) => (
          <li key={n} className="text-detail">
            <RefLink r={x.item} /> — {x.reason}
            {x.minutes != null ? ` (${Math.round(x.minutes / 60)} h)` : ""}
            {x.stillCounted ? " · still counted" : " · not counted"}
            {x.by.length > 0 && <> · by {x.by.map((b, k) => <React.Fragment key={k}>{k ? ", " : ""}<RefLink r={b} /></React.Fragment>)}</>}
            {x.confirmedBy.length > 0 && ` · confirmed by ${x.confirmedBy.length} person${x.confirmedBy.length > 1 ? "s" : ""}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Part({ p, onDispute }: { p: PartResult; onDispute?: (r: Ref) => void }) {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-detail font-medium">{p.label}</span>
        {p.status === "MEASURED" ? (
          <>
            <span className="text-detail tabular-nums">{p.value}{p.unit === "PCT" ? "%" : ""}</span>
            <span className="text-meta text-muted-foreground">target {p.target}{p.unit === "PCT" ? "%" : ""}{p.halfLimit != null ? `, half up to ${p.halfLimit}` : ""}</span>
            {p.band && <StatusPill label={p.band === "FULL" ? "Full points" : p.band === "HALF" ? "Half points" : "No points"} hue={BAND_HUE[p.band]} size="xs" />}
          </>
        ) : (
          <StatusPill label={p.status === "BELOW_MIN_SAMPLE" ? `Not enough data (${p.sample})` : p.status === "NO_SOURCE" ? "No source yet" : "No data"} hue="slate" size="xs" />
        )}
      </div>
      <p className="text-meta text-muted-foreground">{p.formula}</p>
      {p.groups.map((g) => (
        <div key={g.key} className="space-y-1">
          <p className="text-meta font-medium">{g.label} ({g.refs.length})</p>
          <RefList refs={g.refs} onDispute={onDispute} />
        </div>
      ))}
      <Excluded items={p.excluded} />
    </div>
  );
}

function Kpi({ k, onDispute }: { k: KpiResult; onDispute?: (kpiKey: string, r: Ref) => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-xl border">
      <button type="button" className="flex w-full items-center gap-3 p-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
        <span className="text-detail font-medium">{k.number}. {k.title}</span>
        <span className="ml-auto text-detail tabular-nums">{k.status === "MEASURED" ? `${k.earned} / ${k.points}` : `— / ${k.points}`}</span>
        {k.status !== "MEASURED" && <StatusPill label="Not measured" hue="slate" size="xs" />}
      </button>
      {open && (
        <div className="space-y-2 border-t p-3">
          {k.note && <p className="text-meta text-muted-foreground">{k.note}</p>}
          {k.parts.map((p) => <Part key={p.key} p={p} onDispute={onDispute ? (r) => onDispute(k.key, r) : undefined} />)}
        </div>
      )}
    </div>
  );
}

function Indicators({ items }: { items: IndicatorResult[] }) {
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-copy">Operating discipline</CardTitle>
        <CardDescription>Shown beside the score; carries no points (spec 8.2).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.map((i) => (
          <details key={i.key} className="rounded-lg border p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-detail">
              <span className="font-medium">{i.label}</span>
              <span className="tabular-nums">{i.value == null ? "—" : `${i.value}${i.unit === "PCT" ? "%" : ""}`}</span>
              {i.needsAttention && <StatusPill label="Needs attention" hue="amber" size="xs" />}
            </summary>
            <div className="mt-2 space-y-2">
              <p className="text-meta text-muted-foreground">{i.formula}</p>
              {i.groups.map((g) => <div key={g.key}><p className="text-meta font-medium">{g.label} ({g.refs.length})</p><RefList refs={g.refs} /></div>)}
              <Excluded items={i.excluded} />
            </div>
          </details>
        ))}
      </CardContent>
    </Card>
  );
}

export function ScorecardBody({ v }: { v: ScorecardView }) {
  const router = useRouter();
  const r = v.result;
  const [target, setTarget] = React.useState<DisputeTarget>(null);
  const canDispute = v.mode === "STORED" && v.access.isSubject && !!v.snapshot;
  const rating = r.rating ? RATING_LABEL[r.rating] : r.shadow ? "Shadow month — no rating" : r.status === "INSUFFICIENT_DATA" ? "Insufficient data — no rating" : "—";
  return (
    <div className="space-y-6">
      {v.limitedTo && <p className="text-detail text-muted-foreground">Shown for the companies you hold only ({v.limitedTo.length}); the person&apos;s other companies and their operating-discipline indicators are left out.</p>}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-6 py-5">
          <div>
            <p className="text-meta text-muted-foreground">Score</p>
            <p className="text-display tabular-nums">{r.score ?? "—"}</p>
          </div>
          <div className="space-y-1">
            <p className="text-meta text-muted-foreground">Rating</p>
            <p className="text-copy font-medium">{rating}</p>
            {r.shadow && r.shadowRating && <p className="text-meta text-muted-foreground">Would be: {RATING_LABEL[r.shadowRating]} (management only)</p>}
            {r.needsManagementReview && <StatusPill label="Asks for a management review — nothing more" hue="amber" size="xs" />}
          </div>
          <div className="space-y-1">
            <p className="text-meta text-muted-foreground">Measured</p>
            <p className="text-detail tabular-nums">{r.earnedPoints} of {r.measuredPoints} measurable points</p>
          </div>
          <div className="ml-auto space-y-1 text-right">
            {v.mode === "LIVE" ? (
              <StatusPill label="Live — scored now, not stored" hue="sky" size="xs" />
            ) : (
              <>
                <StatusPill label={`Snapshot, revision ${v.snapshot!.revision}`} hue="indigo" size="xs" />
                <p className="text-meta text-muted-foreground">Taken {fmtIst(v.snapshot!.createdAt)} · scorecard version {v.snapshot!.versionNumber}</p>
              </>
            )}
            <p className="text-meta text-muted-foreground">As of {fmtIst(r.asOf)}</p>
          </div>
        </CardContent>
      </Card>

      {v.snapshot && v.snapshot.revisions.length > 1 && (
        <div className="flex flex-wrap gap-2 text-detail">
          <span className="text-muted-foreground">Revisions:</span>
          {v.snapshot.revisions.map((x) => (
            <Link key={x.id} href={`/hr-ops/scorecard?employee=${v.subject.employeeId}&month=${v.periodKey}&snapshot=${x.id}`} className={`rounded border px-2 py-0.5 ${x.id === v.snapshot!.id ? "border-primary" : ""}`} title={x.reason ?? "First snapshot"}>
              {x.revision}
            </Link>
          ))}
        </div>
      )}

      {v.byCompany.length > 1 && (
        <Card>
          <CardHeader><CardTitle className="text-copy">By company</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-4">
            {v.byCompany.map((c) => <div key={c.companyId ?? "all"} className="text-detail"><span className="text-muted-foreground">{c.companyId}</span> · {c.score ?? "—"} {c.rating ? `(${RATING_LABEL[c.rating]})` : ""}</div>)}
          </CardContent>
        </Card>
      )}

      <div className="space-y-2">
        {r.kpis.map((k) => <Kpi key={k.key} k={k} onDispute={canDispute ? (kpiKey, ref) => setTarget({ kpiKey, ref }) : undefined} />)}
      </div>

      {(r.disputesApplied.length > 0 || r.integrityApplied.length > 0) && (
        <p className="text-detail text-muted-foreground">
          {r.disputesApplied.length} upheld dispute(s) and {r.integrityApplied.length} confirmed integrity finding(s) changed this score.
          {r.integrityApplied.length > 0 && (
            <> Findings: {[...new Set(r.integrityApplied.map((x) => x.flagId))].map((id, k) => <React.Fragment key={id}>{k ? ", " : ""}<RefLink r={{ type: "HrIntegrityFlag", id, label: `flag ${id.slice(0, 8)}` }} /></React.Fragment>)}</>
          )}
        </p>
      )}

      <Indicators items={v.indicators} />

      {canDispute && <DisputeForm snapshotId={v.snapshot!.id} kpis={r.kpis.map((k) => ({ key: k.key, title: `${k.number}. ${k.title}` }))} target={target} onDone={() => { setTarget(null); router.refresh(); }} />}
      <Disputes v={v} />
      <ScorecardActions employeeId={v.subject.employeeId} periodKey={v.periodKey} snapshotId={v.snapshot?.id ?? null} canManage={v.access.isManagement} canRecalc={v.mode === "STORED"} />
      <p className="text-meta text-muted-foreground">{v.usePolicy}</p>
    </div>
  );
}

function DisputeForm({ snapshotId, kpis, target, onDone }: { snapshotId: string; kpis: { key: string; title: string }[]; target: DisputeTarget; onDone: () => void }) {
  const [reason, setReason] = React.useState("");
  const [kpi, setKpi] = React.useState(kpis[0]?.key ?? "reporting");
  const [busy, setBusy] = React.useState(false);
  const send = async (kind: "DISPUTE" | "EXPLANATION") => {
    setBusy(true);
    const r = await raiseScoreDispute({ snapshotId, kind, kpiKey: (target?.kpiKey ?? kpi) as never, recordType: target?.ref.type, recordId: kind === "DISPUTE" ? target?.ref.id : undefined, reason });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    toast.success(kind === "DISPUTE" ? "Dispute sent to management." : "Explanation added.");
    setReason("");
    onDone();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-copy">{target ? "Dispute a record" : "Add an explanation"}</CardTitle>
        <CardDescription>
          {target ? <>Asking management to take out <RefLink r={target.ref} />. If upheld, a new revision is made; this one stays.</> : "An explanation is kept beside the score; it doesn't change it. To dispute a record, use “Dispute” next to it above."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {!target && (
          <select className="h-9 w-full rounded-md border bg-background px-2 text-detail" value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="Which number">
            {kpis.map((k) => <option key={k.key} value={k.key}>{k.title}</option>)}
          </select>
        )}
        <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" aria-label="Reason" />
        <div className="flex gap-2">
          {target && <Button size="sm" disabled={busy || reason.trim().length < 10} onClick={() => send("DISPUTE")}>{busy && <Loader2 className="size-4 animate-spin" />} Send dispute</Button>}
          <Button size="sm" variant="outline" disabled={busy || reason.trim().length < 10} onClick={() => send("EXPLANATION")}>Add as explanation</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Disputes({ v }: { v: ScorecardView }) {
  const router = useRouter();
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  if (!v.disputes.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-copy">Disputes and explanations</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {v.disputes.map((d) => (
          <div key={d.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2 text-detail">
              <StatusPill label={d.kind === "EXPLANATION" ? "Explanation" : d.status === "OPEN" ? "Dispute — awaiting decision" : d.status === "UPHELD" ? "Dispute upheld" : "Dispute not upheld"} hue={d.status === "UPHELD" ? "emerald" : d.status === "REJECTED" ? "slate" : d.kind === "EXPLANATION" ? "sky" : "amber"} size="xs" />
              {d.recordId && <span className="text-muted-foreground">{REF_TYPE_LABEL[d.recordType ?? ""] ?? d.recordType} {d.recordId.slice(0, 10)}</span>}
              <span className="text-meta text-muted-foreground">{fmtIst(d.raisedAt)}</span>
            </div>
            <p className="text-detail">{d.reason}</p>
            {d.decisionNote && <p className="text-detail text-muted-foreground">Decision: {d.decisionNote}</p>}
            {d.kind === "DISPUTE" && d.status === "OPEN" && v.access.isManagement && !d.raisedByMe && (
              <div className="space-y-2">
                <Textarea rows={2} value={notes[d.id] ?? ""} onChange={(e) => setNotes({ ...notes, [d.id]: e.target.value })} placeholder="The reason for your decision" aria-label="Decision note" />
                <div className="flex gap-2">
                  {(["UPHELD", "REJECTED"] as const).map((o) => (
                    <Button key={o} size="sm" variant={o === "UPHELD" ? "default" : "outline"} disabled={busy === d.id || (notes[d.id] ?? "").trim().length < 10} onClick={async () => {
                      setBusy(d.id);
                      const r = await decideScoreDispute({ disputeId: d.id, outcome: o, note: notes[d.id] ?? "" });
                      setBusy(null);
                      if (!r.success) { toast.error(r.error); return; }
                      toast.success(o === "UPHELD" ? (r.data.newSnapshotId ? "Upheld — a new revision was made." : "Upheld.") : "Not upheld.");
                      router.refresh();
                    }}>{o === "UPHELD" ? "Uphold" : "Don't uphold"}</Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function ScorecardActions({ employeeId, periodKey, snapshotId, canManage, canRecalc = false }: { employeeId: string; periodKey: string; snapshotId: string | null; canManage: boolean; canRecalc?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [diff, setDiff] = React.useState<{ stored: string[]; sources: string[] } | null>(null);
  if (!canRecalc && !(canManage && !snapshotId)) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canRecalc && snapshotId && (
          <Button size="sm" variant="outline" className="gap-1.5" disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await recalculateScorecard(snapshotId);
            setBusy(false);
            if (!r.success) { toast.error(r.error); return; }
            setDiff(r.data);
          }}><RefreshCw className="size-4" /> Recalculate and compare</Button>
        )}
        {canManage && !snapshotId && (
          <Button size="sm" disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await takeScorecardSnapshot({ employeeId, periodKey });
            setBusy(false);
            if (!r.success) { toast.error(r.error); return; }
            toast.success(r.data ? "Snapshot stored." : "A snapshot already exists.");
            router.refresh();
          }}>Take this month&apos;s snapshot</Button>
        )}
      </div>
      {diff && (
        <div className="rounded-lg border p-3 text-detail">
          <p>From the stored inputs: {diff.stored.length ? diff.stored.join("; ") : "identical."}</p>
          <p>From the source records today (same moment): {diff.sources.length ? diff.sources.join("; ") : "identical."}</p>
          {diff.sources.length > 0 && !diff.stored.length && <p className="text-muted-foreground">A source record changed after the snapshot. The stored score stands; a dispute or a confirmed flag makes a new revision.</p>}
        </div>
      )}
    </div>
  );
}
