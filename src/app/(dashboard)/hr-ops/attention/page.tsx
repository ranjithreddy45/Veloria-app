import type { Metadata } from "next";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getAttentionPanel, getDashboardSettings } from "@/actions/hr-ops-dashboard.actions";
import { ATTENTION_RULES, RANKING_RULE, type AttentionKind } from "@/lib/hr-ops/dashboards";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { AttentionEmpty, AttentionItems } from "../_components/attention-list";
import { NumbersTabs } from "../_components/numbers-tabs";
import { ThresholdsForm } from "../_components/thresholds-form";

export const metadata: Metadata = { title: "Needs your attention" };

// ============================================================
// Needs your attention (spec 10.3): what needs the CEO's or management's
// attention, most serious first, then the longest waiting. One sentence and
// one button per item; the rules and limits sit behind "Rules". Auditors
// read it without actions. Grievances show a code only; nothing is shown to
// the person it is about (spec 2.1).
// ============================================================

export default async function AttentionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Needs your attention" />
        <EmptyState icon={<AlertTriangle className="size-6" />} title="Team numbers are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const res = await getAttentionPanel(await searchParams);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Needs your attention" />
        <NumbersTabs current="attention" />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { panel, readOnly } = res.data;
  const [settings, session] = await Promise.all([getDashboardSettings(), auth()]);
  const crm = crmAccessFrom(session);
  const n = panel.items.length;
  const parts = [panel.counts.HIGH && `${panel.counts.HIGH} serious`, panel.counts.MEDIUM && `${panel.counts.MEDIUM} important`, panel.counts.LOW && `${panel.counts.LOW} minor`].filter(Boolean).join(", ");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Needs your attention"
        description={n ? `${n} thing${n === 1 ? "" : "s"} waiting on management (${parts}). ${RANKING_RULE}` : "Things that wait on management show up here."}
      />
      <NumbersTabs current="attention" />
      {readOnly && <p className="text-detail text-muted-foreground">You can read these but not act on them.</p>}
      {n ? <AttentionItems items={panel.items} readOnly={readOnly} crm={crm} /> : <AttentionEmpty message="Nothing needs your attention right now." />}
      <details className={`group ${LOOK_CARD}`}>
        <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 rounded-[16px] px-5 py-3 hover:text-primary ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}>
          <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden />
          Rules
        </summary>
        <div className="border-t border-border px-5 py-4">
        <p className="text-detail text-muted-foreground">What puts something on this list, and how serious it is.</p>
        <ul className="mt-3 space-y-2 text-detail">
          {(Object.keys(ATTENTION_RULES) as AttentionKind[]).map((k) => (
            <li key={k}><span className="font-medium">{ATTENTION_RULES[k].label}.</span> {ATTENTION_RULES[k].rule} <span className="text-muted-foreground">How serious: {ATTENTION_RULES[k].impact}</span></li>
          ))}
        </ul>
        {settings.success && <div className="mt-4 border-t border-border pt-4"><ThresholdsForm dashboards={settings.data.dashboards} attention={settings.data.attention} canEdit={settings.data.canEdit} /></div>}
        </div>
      </details>
    </div>
  );
}
