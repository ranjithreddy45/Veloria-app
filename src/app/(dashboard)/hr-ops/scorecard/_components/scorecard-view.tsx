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
import { BarRows, BigFigure } from "@/components/ui/bar-rows";
import { SectionCard } from "@/components/ui/list-card";
import { decideScoreDispute, raiseScoreDispute, recalculateScorecard, takeScorecardSnapshot, type ScorecardView } from "@/actions/hr-ops-scorecard.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { RATING_LABEL, type ExcludedItem, type IndicatorResult, type KpiResult, type PartResult, type Ref } from "@/lib/hr-ops/scorecard";
import { REF_TYPE_LABEL, refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { LOOK_CARD, LOOK_CARD_TITLE, LOOK_LABEL } from "@/lib/ui/workspace-look";

const BAND_HUE = { FULL: "emerald", HALF: "amber", ZERO: "rose" } as const;

/** The viewer's CRM access, so a record links only where it opens (set by ScorecardBody). */
const CrmContext = React.createContext<CrmAccess | undefined>(undefined);

function RefLink({ r }: { r: Ref }) {
  const crm = React.useContext(CrmContext);
  const href = refLink(r, crm);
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
          <StatusPill label={p.status === "BELOW_MIN_SAMPLE" ? `Not enough data yet (${p.sample})` : p.status === "NO_SOURCE" ? "Not tracked yet" : "No data yet"} hue="slate" size="xs" />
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
    <div className="rounded-[12px] border border-border">
      <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-left hover:bg-muted/40" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
        <span className="min-w-0 text-detail font-medium">{k.title}</span>
        <span className="ml-auto text-detail tabular-nums">{k.status === "MEASURED" ? `${k.earned} / ${k.points}` : `— / ${k.points}`}</span>
        {k.status !== "MEASURED" && <StatusPill label="Not measured yet" hue="slate" size="xs" />}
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
        <CardTitle>Discipline measures</CardTitle>
        <CardDescription>Shown beside the score; they carry no points.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.map((i) => (
          <details key={i.key} className="rounded-lg border p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-detail">
              <span className="font-medium">{i.label}</span>
              <span className="tabular-nums">{i.value == null ? "—" : `${i.value}${i.unit === "PCT" ? "%" : ""}`}</span>
              {i.needsAttention && <StatusPill label="To look at" hue="amber" size="xs" />}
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

/** What cost the most points this month: up to three measures, biggest loss first. */
function pulledDown(kpis: KpiResult[]): { key: string; text: string }[] {
  return kpis
    .filter((k) => k.status === "MEASURED" && k.earned != null && k.earned < k.points)
    .map((k) => ({ k, lost: k.points - (k.earned ?? 0) }))
    .sort((a, b) => b.lost - a.lost || a.k.number - b.k.number)
    .slice(0, 3)
    .map(({ k, lost }) => ({ key: k.key, text: `${k.title}: lost ${round1(lost)} of ${k.points} point${k.points === 1 ? "" : "s"}` }));
}
const round1 = (n: number) => Math.round(n * 10) / 10;

export function ScorecardBody({ v, crm }: { v: ScorecardView; crm?: CrmAccess }) {
  const router = useRouter();
  const r = v.result;
  const [target, setTarget] = React.useState<DisputeTarget>(null);
  const canDispute = v.mode === "STORED" && v.access.isSubject && !!v.snapshot;
  const rating = r.rating ? RATING_LABEL[r.rating] : r.shadow ? "Trial month (not counted yet)" : r.status === "INSUFFICIENT_DATA" ? "Not enough data for a rating yet" : "—";
  const down = pulledDown(r.kpis);
  const notMeasured = r.kpis.filter((k) => k.status !== "MEASURED").length;
  // The measures that have a score this month: one bar each, the share of its own points earned.
  const measured = r.kpis.filter((k) => k.status === "MEASURED" && k.earned != null && k.points > 0);
  return (
    <CrmContext.Provider value={crm}>
    <div className="space-y-6">
      {v.limitedTo && <p className="text-detail text-muted-foreground">Shown for the companies you hold only ({v.limitedTo.length}); the person&apos;s other companies and their discipline measures are left out.</p>}
      {/* The design's pair: the month's figure, and a bar per measure (points earned of the points it carries). */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] lg:items-start lg:gap-5">
        <SectionCard className="lg:order-2" title={v.mode === "LIVE" ? "This month so far" : "Score"}>
          <BigFigure value={r.score ?? "—"} caption={rating} />
          {r.shadow && r.shadowRating && <p className="mt-1 text-meta text-muted-foreground">Would be: {RATING_LABEL[r.shadowRating]} (management only)</p>}
          {r.needsManagementReview && <div className="mt-2"><StatusPill label="Asks for a management review, nothing more" hue="amber" size="xs" /></div>}
          <div className="mt-4 space-y-1.5 border-t border-[color:var(--look-rule,var(--border))] pt-4">
            <p className={LOOK_LABEL}>What pulled it down</p>
            {down.length ? (
              <ul className="space-y-1 text-detail">
                {down.map((d) => <li key={d.key}>{d.text}</li>)}
              </ul>
            ) : (
              <p className="text-detail">{r.measuredPoints ? "Nothing: full points on every measure counted so far." : "No measure has data yet."}</p>
            )}
          </div>
        </SectionCard>
        <SectionCard className="lg:order-1" title="Points by measure" description="Points earned, out of the points each measure carries.">
          {measured.length ? (
            <BarRows
              label="Points earned, by measure"
              max={100}
              rows={measured.map((k) => ({ key: k.key, label: k.title, title: k.title, value: ((k.earned ?? 0) / k.points) * 100, display: `${k.earned} / ${k.points}` }))}
            />
          ) : (
            <p className="text-detail text-muted-foreground">No measure has data yet.</p>
          )}
          <p className="mt-4 text-meta text-muted-foreground">
            {r.earnedPoints} of {r.measuredPoints} points earned on the measures with data{notMeasured ? `; ${notMeasured} not measured yet` : ""}.
          </p>
        </SectionCard>
      </div>

      <details className={`group ${LOOK_CARD}`}>
        <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 rounded-[14px] px-[15px] py-3 hover:text-primary group-open:rounded-b-none sm:px-[22px] ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}><ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden /> All measures ({r.kpis.length})</summary>
        <div className="space-y-2 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 sm:px-[22px]">
          <p className="text-meta text-muted-foreground">
            {v.mode === "LIVE" ? "Worked out now from the records; kept at month end." : `Kept ${fmtIst(v.snapshot!.createdAt)} · version ${v.snapshot!.revision} · scoring rules v${v.snapshot!.versionNumber}.`} As of {fmtIst(r.asOf)}. Tap a measure to see the records behind it.
          </p>
          {r.kpis.map((k) => <Kpi key={k.key} k={k} onDispute={canDispute ? (kpiKey, ref) => setTarget({ kpiKey, ref }) : undefined} />)}
        </div>
      </details>

      {v.snapshot && v.snapshot.revisions.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-detail">
          <span className="text-muted-foreground">Versions:</span>
          {v.snapshot.revisions.map((x) => (
            <Link key={x.id} href={`/hr-ops/scorecard?employee=${v.subject.employeeId}&month=${v.periodKey}&snapshot=${x.id}`} className={`inline-flex min-h-8 items-center rounded-lg border px-2.5 ${x.id === v.snapshot!.id ? "border-primary bg-primary/5 font-semibold text-primary" : "border-border hover:border-primary hover:text-primary"}`} title={x.reason ?? "First version"}>
              {x.revision}
            </Link>
          ))}
        </div>
      )}

      {v.byCompany.length > 1 && (
        <Card>
          <CardHeader><CardTitle>By company</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-4">
            {v.byCompany.map((c) => <div key={c.companyId ?? "all"} className="text-detail"><span className="text-muted-foreground">{c.companyId}</span> · {c.score ?? "—"} {c.rating ? `(${RATING_LABEL[c.rating]})` : ""}</div>)}
          </CardContent>
        </Card>
      )}

      {(r.disputesApplied.length > 0 || r.integrityApplied.length > 0) && (
        <p className="text-detail text-muted-foreground">
          {r.disputesApplied.length} upheld dispute(s) and {r.integrityApplied.length} confirmed double-check finding(s) changed this score.
          {r.integrityApplied.length > 0 && (
            <> Findings: {[...new Set(r.integrityApplied.map((x) => x.flagId))].map((id, k) => <React.Fragment key={id}>{k ? ", " : ""}<RefLink r={{ type: "HrIntegrityFlag", id, label: `flag ${id.slice(0, 8)}` }} /></React.Fragment>)}</>
          )}
        </p>
      )}

      <Indicators items={v.indicators} />

      {canDispute && <DisputeForm snapshotId={v.snapshot!.id} kpis={r.kpis.map((k) => ({ key: k.key, title: k.title }))} target={target} onDone={() => { setTarget(null); router.refresh(); }} />}
      <Disputes v={v} />
      <ScorecardActions employeeId={v.subject.employeeId} periodKey={v.periodKey} snapshotId={v.snapshot?.id ?? null} canManage={v.access.isManagement} canRecalc={v.mode === "STORED"} />
      <p className="text-meta text-muted-foreground">{v.usePolicy}</p>
    </div>
    </CrmContext.Provider>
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
        <CardTitle>{target ? "Dispute a record" : "Add an explanation"}</CardTitle>
        <CardDescription>
          {target ? <>Asking management to take out <RefLink r={target.ref} />. If upheld, a new version is made; this one stays.</> : "An explanation is kept beside the score; it doesn't change it. To dispute a record, use “Dispute” next to it above."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {!target && (
          <select className="h-10 w-full rounded-[10px] border border-border bg-card px-2.5 text-[13px] text-foreground" value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="Which measure">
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
      <CardHeader><CardTitle>Disputes and explanations</CardTitle></CardHeader>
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
                      toast.success(o === "UPHELD" ? (r.data.newSnapshotId ? "Upheld: a new version was made." : "Upheld.") : "Not upheld.");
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
            toast.success(r.data ? "This month's score is kept." : "It was already kept.");
            router.refresh();
          }}>Keep this month&apos;s score now</Button>
        )}
      </div>
      {diff && (
        <div className="rounded-lg border p-3 text-detail">
          <p>From the kept inputs: {diff.stored.length ? diff.stored.join("; ") : "the same."}</p>
          <p>From the records as they are today (same moment): {diff.sources.length ? diff.sources.join("; ") : "the same."}</p>
          {diff.sources.length > 0 && !diff.stored.length && <p className="text-muted-foreground">A record changed after the score was kept. The kept score stands; a dispute or a confirmed finding makes a new version.</p>}
        </div>
      )}
    </div>
  );
}
