"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/shared/status-pill";
import { explainIntegrityFlag, reviewIntegrityFlag, runIntegrityScanNow, type FlagView } from "@/actions/hr-ops-integrity.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { REF_TYPE_LABEL, refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";

const SEVERITY_HUE = { HIGH: "rose", MEDIUM: "amber", LOW: "slate" } as const;
const OUTCOMES = [
  { key: "EXPLAINED", label: "Explained — nothing to change" },
  { key: "CORRECTED", label: "Corrected — the record was fixed" },
  { key: "CONFIRMED", label: "Confirmed — it changes the score" },
] as const;

function Flag({ f, open, crm }: { f: FlagView; open: boolean; crm: CrmAccess }) {
  const router = useRouter();
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <Card id={f.id} className={open ? "ring-2 ring-primary/40" : undefined}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {f.title}
          <StatusPill label={f.kindLabel} hue="blue" size="xs" />
          <StatusPill label={f.severity === "HIGH" ? "High" : f.severity === "MEDIUM" ? "Medium" : "Low"} hue={SEVERITY_HUE[f.severity as keyof typeof SEVERITY_HUE] ?? "slate"} size="xs" />
          <StatusPill label={f.statusLabel} hue={f.status === "OPEN" ? "amber" : f.status === "CONFIRMED" ? "rose" : "emerald"} size="xs" />
        </CardTitle>
        <CardDescription>{f.subjectName ? `${f.subjectName} · ` : ""}{fmtIst(f.raisedAt)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-detail">{f.detail}</p>
        {f.evidence.length > 0 && (
          <div className="space-y-1">
            <p className="text-meta font-medium text-muted-foreground">The records it is about</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-detail">
              {f.evidence.map((r) => {
                const href = refLink(r, crm);
                const text = r.label ?? `${REF_TYPE_LABEL[r.type] ?? r.type} ${r.id.slice(0, 8)}`;
                return <li key={`${r.type}:${r.id}`}>{href ? <Link className="underline-offset-2 hover:underline" href={href}>{text}</Link> : text}</li>;
              })}
            </ul>
          </div>
        )}
        {f.subjectNote && <p className="rounded-[9px] bg-muted/40 px-3 py-2 text-detail"><span className="text-muted-foreground">Explanation from the person concerned ({fmtIst(f.subjectNoteAt)}):</span> {f.subjectNote}</p>}
        {f.outcomeNote && <p className="text-detail"><span className="text-muted-foreground">What the check found ({fmtIst(f.reviewedAt)}):</span> {f.outcomeNote}</p>}

        {f.access.isSubject && !f.subjectNote && (
          <div className="space-y-2">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Explain what happened (written once, shown to the person checking)" aria-label="Your explanation" />
            <Button size="sm" variant="outline" disabled={busy || note.trim().length < 5} onClick={async () => {
              setBusy(true);
              const r = await explainIntegrityFlag({ flagId: f.id, note });
              setBusy(false);
              if (!r.success) { toast.error(r.error); return; }
              toast.success("Explanation added.");
              router.refresh();
            }}>Add my explanation</Button>
          </div>
        )}

        {f.access.canReview && f.status === "OPEN" && (
          <div className="space-y-2">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you found (at least 10 characters)" aria-label="Review note" />
            <div className="flex flex-wrap gap-2">
              {OUTCOMES.map((o) => (
                <Button key={o.key} size="sm" variant={o.key === "CONFIRMED" ? "default" : "outline"} disabled={busy || note.trim().length < 10} onClick={async () => {
                  setBusy(true);
                  const r = await reviewIntegrityFlag({ flagId: f.id, outcome: o.key, note });
                  setBusy(false);
                  if (!r.success) { toast.error(r.error); return; }
                  toast.success(o.key === "CONFIRMED" && r.data.revisedSnapshots ? `Confirmed — ${r.data.revisedSnapshots} monthly score(s) updated.` : "Done — marked as looked at.");
                  router.refresh();
                }}>{busy && <Loader2 className="size-4 animate-spin" />}{o.label}</Button>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function FlagList({ flags, focus, crm }: { flags: FlagView[]; focus: string | null; crm: CrmAccess }) {
  return <div className="space-y-4">{flags.map((f) => <Flag key={f.id} f={f} open={f.id === focus} crm={crm} />)}</div>;
}

export function RunScanButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <button type="button" className={`${LOOK_BUTTON_MAIN} disabled:opacity-60`} disabled={busy} onClick={async () => {
      setBusy(true);
      const r = await runIntegrityScanNow();
      setBusy(false);
      if (!r.success) { toast.error(r.error); return; }
      toast.success(r.data.raised ? `${r.data.raised} new thing(s) to double-check.` : "Nothing new.");
      router.refresh();
    }}>{busy ? <Loader2 className="size-4 animate-spin" /> : <ScanSearch className="size-4" aria-hidden />} Run the checks now</button>
  );
}
