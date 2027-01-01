import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { StatusPill } from "@/components/shared/status-pill";
import { ATTENTION_RULES, type AttentionAction, type AttentionItem, type Impact } from "@/lib/hr-ops/dashboards";
import { attentionActionHref, refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { fmtIst } from "@/lib/hr-ops/labels";
import { SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_CARD, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";

// ============================================================
// Needs your attention (spec 10.3). Each item is one sentence with who it
// waits on and for how long, one tag, and one button: the page where the
// existing server-checked action is (D147). An item with no such page shows
// "Open" for its record; one the viewer can't open shows no button (D184).
// An auditor sees "Open" only. Why, the latest reason and the rule sit behind
// "Details".
// ============================================================

// The item's one button: white with a border, plum words.
const ROW_ACTION = cn(LOOK_BUTTON, "w-full text-primary sm:w-auto");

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
    <SectionCard
      title="Waiting on management"
      action={<span className="text-[12.5px] text-muted-foreground">{items.length} {items.length === 1 ? "item" : "items"}</span>}
      flush
    >
    <ul className="divide-y divide-[color:var(--look-rule,var(--border))] border-t border-[color:var(--look-rule,var(--border))]">
      {items.map((i) => {
        const act = primaryAction(i, readOnly, crm);
        return (
          <li key={i.id} className="px-[15px] py-3.5 sm:px-[22px]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className={LOOK_ROW_NAME}>{i.title}</p>
                <p className={LOOK_ROW_SUB}>Waiting on {i.responsible.label} · waiting {i.ageLabel}</p>
              </div>
              <StatusPill label={IMPACT_WORD[i.impact]} hue={IMPACT_HUE[i.impact]} size="xs" className="self-start sm:self-center" />
              {act && (
                <Link href={act.href} className={ROW_ACTION}>
                  {act.label}
                </Link>
              )}
            </div>
            <details className="mt-2 text-meta text-muted-foreground">
              <summary className="inline-flex min-h-8 cursor-pointer select-none items-center font-semibold hover:text-primary">Details</summary>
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
                      return href ? <Link key={`${r.type}:${r.id}`} href={href} className="inline-flex min-h-8 items-center rounded-lg border border-border px-2.5 hover:border-primary hover:text-primary">{text}</Link> : <span key={`${r.type}:${r.id}`} className="inline-flex min-h-8 items-center rounded-lg border border-border px-2.5">{text}</span>;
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
    </SectionCard>
  );
}

export function AttentionEmpty({ message }: { message: string }) {
  return (
    <p className={`flex items-center gap-2 px-[15px] py-4 text-[13px] sm:px-[22px] ${LOOK_CARD}`}>
      <CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> {message}
    </p>
  );
}
