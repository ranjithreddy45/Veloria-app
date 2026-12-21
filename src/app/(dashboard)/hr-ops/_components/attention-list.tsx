import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { ATTENTION_RULES, IMPACT_LABEL, type AttentionAction, type AttentionItem, type Impact } from "@/lib/hr-ops/dashboards";
import { refLink } from "@/lib/hr-ops/scorecard-links";
import { fmtIst } from "@/lib/hr-ops/labels";

// ============================================================
// Management Attention Required items (spec 10.3). Each shows the rule, the
// impact and why, how long it has been open, the latest explanation and a
// recommendation. The actions open the record's own page, where the existing
// server-checked actions are (D147); an auditor sees no actions.
// ============================================================

const IMPACT_HUE: Record<Impact, "red" | "amber" | "slate"> = { HIGH: "red", MEDIUM: "amber", LOW: "slate" };
const ACTION_LABEL: Record<AttentionAction, string> = { APPROVE: "Approve or decline", REASSIGN: "Reassign", COMMENT: "Comment", ESCALATE: "Escalate", OPEN: "Open" };

function actionHref(a: AttentionAction, item: AttentionItem): string | null {
  const main = item.refs[0];
  if (a === "APPROVE" && (main?.type === "HrTaskExtension" || main?.type === "HrTask")) return "/hr-ops/approvals";
  if (a === "APPROVE" && main?.type === "RecApproval") return "/hr-ops/recruitment/approvals";
  return main ? refLink(main) : null;
}

export function AttentionItems({ items, readOnly }: { items: AttentionItem[]; readOnly: boolean }) {
  return (
    <div className="space-y-3">
      {items.map((i) => (
        <Card key={i.id}>
          <CardContent className="space-y-2 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill label={IMPACT_LABEL[i.impact]} hue={IMPACT_HUE[i.impact]} size="xs" />
              <span className="text-meta text-muted-foreground">{ATTENTION_RULES[i.kind].label}</span>
              <span className="ml-auto text-meta text-muted-foreground">Open {i.ageLabel} · since {fmtIst(i.openSince)}</span>
            </div>
            <p className="text-copy font-medium">{i.title}</p>
            <p className="text-detail">Responsible: {i.responsible.label}</p>
            <p className="text-detail text-muted-foreground">Why this impact: {i.impactReason}</p>
            <p className="text-detail">{i.latestExplanation ? <>Latest explanation ({fmtIst(i.latestExplanation.at)}): {i.latestExplanation.text}</> : "No explanation written yet."}</p>
            <p className="text-detail">Recommended: {i.recommendation}</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {i.refs.slice(0, 6).map((r) => {
                const href = refLink(r);
                return href ? <Link key={`${r.type}:${r.id}`} href={href} className="rounded-lg border px-2 py-1 text-meta hover:bg-muted/40">{r.label ?? "Open record"}</Link> : null;
              })}
              {i.refs.length > 6 && <span className="text-meta text-muted-foreground">and {i.refs.length - 6} more</span>}
              {!readOnly &&
                i.actions.map((a) => {
                  const href = actionHref(a, i);
                  return href ? <Link key={a} href={href} className="rounded-lg border border-primary/40 px-2 py-1 text-meta font-medium hover:bg-primary/5">{ACTION_LABEL[a]}</Link> : null;
                })}
            </div>
            <details className="text-meta text-muted-foreground">
              <summary className="cursor-pointer">The rule</summary>
              <p className="mt-1">{i.rule}</p>
              {i.alsoMatches.length > 0 && <p className="mt-1">Also matches: {i.alsoMatches.map((k) => ATTENTION_RULES[k].label).join(", ")}.</p>}
            </details>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function AttentionEmpty({ message }: { message: string }) {
  return (
    <p className="flex items-center gap-2 rounded-lg border px-3 py-3 text-detail">
      <AlertTriangle className="size-4 text-muted-foreground" aria-hidden /> {message}
    </p>
  );
}
