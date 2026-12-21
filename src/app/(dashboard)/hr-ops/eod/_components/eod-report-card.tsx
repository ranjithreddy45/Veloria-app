import { Lock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import type { EodReportView } from "@/actions/hr-ops-eod.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { EodSnapshotView } from "./eod-snapshot";
import { EodCorrectionForm } from "./eod-forms";

/** A submitted (locked) report, with its appended corrections. */
export function EodReportCard({ r, showName }: { r: EodReportView; showName?: boolean }) {
  const text = (label: string, v: string | null) => (v ? <div className="space-y-1"><div className="text-meta uppercase tracking-wide text-muted-foreground">{label}</div><p className="whitespace-pre-wrap text-body">{v}</p></div> : null);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-copy">
          <Lock className="size-4" /> {showName ? `${r.name} · ` : ""}{r.label}
          <StatusPill label={r.late ? "Submitted late" : "Submitted on time"} hue={r.late ? "amber" : "emerald"} size="xs" />
        </CardTitle>
        <CardDescription>Submitted {fmtIst(r.submittedAt)} · due {fmtIst(r.dueAt)}. Locked — corrections are added below.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <EodSnapshotView s={r.generated} />
        {text("Explanations", r.explanation)}
        {text("Support needed from management", r.supportNeeded)}
        {text("Other work", r.otherWork)}
        {r.appendices.length > 0 && (
          <div className="space-y-2">
            <div className="text-meta uppercase tracking-wide text-muted-foreground">Corrections</div>
            <ul className="space-y-2">
              {r.appendices.map((a) => <li key={a.id} className="rounded-lg border p-2 text-body"><p className="whitespace-pre-wrap">{a.note}</p><div className="text-meta text-muted-foreground">{a.by} · {fmtIst(a.at)}</div></li>)}
            </ul>
          </div>
        )}
        {r.canAppend && <EodCorrectionForm reportId={r.id} />}
      </CardContent>
    </Card>
  );
}
