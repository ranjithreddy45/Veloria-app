import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { StatusPill } from "@/components/shared/status-pill";
import { ATTENTION_RULES, type AttentionAction, type AttentionItem, type Impact } from "@/lib/hr-ops/dashboards";
import { attentionActionHref, refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { fmtIst } from "@/lib/hr-ops/labels";

// ============================================================
// Needs your attention (spec 10.3). Each item is one sentence with who it
// waits on and for how long, one tag, and one button: the page where the
// existing server-checked action is (D147). An item with no such page shows
// "Open" for its record; one the viewer can't open shows no button (D184).
// An auditor sees "Open" only. Why, the latest reason and the rule sit behind
// "Details".
// ============================================================

const IMPACT_HUE: Record<Impact, "red" | "amber" | "slate"> = { HIGH: "red", MEDIUM: "amber", LOW: "slate" };
const IMPACT_WORD: Record<Impact, string> = { HIGH: "Serious", MEDIUM: "Important", LOW: "Minor" };
const ACTION_LABEL: Record<AttentionAction, string> = { APPROVE: "Decide", REASSIGN: "Reassign", COMMENT: "Add a note", OPEN: "Open" };

/** The one button: the first action that has a page this viewer can open, else Open. */
function primaryAction(i: AttentionItem, readOnly: boolean, crm?: CrmAccess): { label: string; href: string } | null {
  const main = i.refs[0];
  if (!readOnly) {
    for (const a of i.actions) {
      const href = attentionActionHref(a, main, crm);
      if (href) return { label: ACTION_LABEL[a], href };
    }
  }
  const href = main ? refLink(main, crm) : null;
  return href ? { label: "Open", href } : null;
}

export function AttentionItems({ items, readOnly, crm }: { items: AttentionItem[]; readOnly: boolean; crm?: CrmAccess }) {
  return (
    <ul className="space-y-2">
      {items.map((i) => {
        const act = primaryAction(i, readOnly, crm);
        return (
          <li key={i.id} className="rounded-xl border bg-card px-3 py-3 sm:px-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-body font-medium">
                  {i.title} <span className="font-normal text-muted-foreground">— waiting {i.ageLabel}</span>
                </p>
                <div className="flex flex-wrap items-center gap-2 text-meta text-muted-foreground">
                  <StatusPill label={IMPACT_WORD[i.impact]} hue={IMPACT_HUE[i.impact]} size="xs" />
                  <span>Waiting on {i.responsible.label}</span>
                </div>
              </div>
              {act && (
                <Link href={act.href} className="inline-flex h-10 w-full items-center justify-center rounded-md border border-primary bg-primary px-4 text-detail font-medium text-primary-foreground hover:bg-primary/90 sm:h-9 sm:w-auto">
                  {act.label}
                </Link>
              )}
            </div>
            <details className="mt-2 text-meta text-muted-foreground">
              <summary className="cursor-pointer select-none">Details</summary>
              <div className="mt-2 space-y-1.5">
                <p>{i.recommendation}</p>
                <p>Why it matters: {i.impactReason}</p>
                <p>{i.latestExplanation ? <>Latest reason ({fmtIst(i.latestExplanation.at)}): {i.latestExplanation.text}</> : "No reason written yet."}</p>
                <p>Open since {fmtIst(i.openSince)}.</p>
                {i.refs.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {i.refs.slice(0, 6).map((r) => {
                      const href = refLink(r, crm);
                      const text = r.label ?? "Record";
                      return href ? <Link key={`${r.type}:${r.id}`} href={href} className="rounded-lg border px-2 py-1 hover:bg-muted/40">{text}</Link> : <span key={`${r.type}:${r.id}`} className="rounded-lg border px-2 py-1">{text}</span>;
                    })}
                    {i.refs.length > 6 && <span>and {i.refs.length - 6} more</span>}
                  </div>
                )}
                <p>The rule: {i.rule}</p>
                {i.alsoMatches.length > 0 && <p>Also matches: {i.alsoMatches.map((k) => ATTENTION_RULES[k].label).join(", ")}.</p>}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export function AttentionEmpty({ message }: { message: string }) {
  return (
    <p className="flex items-center gap-2 rounded-xl border bg-card px-3 py-3 text-detail">
      <CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> {message}
    </p>
  );
}
