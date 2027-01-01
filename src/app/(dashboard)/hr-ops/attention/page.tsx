import type { Metadata } from "next";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { getAttentionPanel, getDashboardSettings } from "@/actions/hr-ops-dashboard.actions";
import { ATTENTION_RULES, RANKING_RULE, type AttentionKind } from "@/lib/hr-ops/dashboards";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { AttentionEmpty, AttentionItems } from "../_components/attention-list";
import { NumbersTabs } from "../_components/numbers-tabs";
import { ThresholdsForm } from "../_components/thresholds-form";

export const metadata: Metadata = { title: "Management attention" };

// ============================================================
// Needs your attention (spec 10.3): what needs the CEO's or management's
// attention, most serious first, then the longest waiting. One sentence and
// one button per item; the rules and limits sit behind "Rules". Auditors
// read it without actions. Grievances show a code only; nothing is shown to
// the person it is about (spec 2.1).
// ============================================================

/** The line under the title while there is no count to show. */
const DESCRIPTION = "Deal with the most serious things first. Anything that waits on management shows up here.";

export default async function AttentionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Management attention" description={DESCRIPTION} />
        <EmptyState icon={<AlertTriangle className="size-6" />} title="Team numbers are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const res = await getAttentionPanel(await searchParams);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Management attention" description={DESCRIPTION} />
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
        title="Management attention"
        description={n ? `${n} thing${n === 1 ? "" : "s"} waiting on management (${parts}). ${RANKING_RULE}` : DESCRIPTION}
      />
      <NumbersTabs current="attention" />
      {/* The design's joined strip: how many wait, by how serious. The same three counts the sentence above is made from. */}
      <MetricStrip>
        <StatTile label="Serious" value={panel.counts.HIGH} sub="Deal with these first" />
        <StatTile label="Important" value={panel.counts.MEDIUM} sub="Next in line" />
        <StatTile label="Minor" value={panel.counts.LOW} sub="When the rest is clear" />
      </MetricStrip>
      {readOnly && <p className="text-detail text-muted-foreground">You can read these but not act on them.</p>}
      {n ? <AttentionItems items={panel.items} readOnly={readOnly} crm={crm} /> : <AttentionEmpty message="Nothing needs your attention right now." />}
      <details className={`group ${LOOK_CARD}`}>
        <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 rounded-[14px] px-[15px] py-3 hover:text-primary group-open:rounded-b-none sm:px-[22px] ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}>
          <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden />
          Rules
        </summary>
        <div className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 sm:px-[22px]">
        <p className="text-detail text-muted-foreground">What puts something on this list, and how serious it is.</p>
        <ul className="mt-3 space-y-2 text-detail">
          {(Object.keys(ATTENTION_RULES) as AttentionKind[]).map((k) => (
            <li key={k}><span className="font-medium">{ATTENTION_RULES[k].label}.</span> {ATTENTION_RULES[k].rule} <span className="text-muted-foreground">How serious: {ATTENTION_RULES[k].impact}</span></li>
          ))}
        </ul>
        {settings.success && <div className="mt-4 border-t border-[color:var(--look-rule,var(--border))] pt-4"><ThresholdsForm dashboards={settings.data.dashboards} attention={settings.data.attention} canEdit={settings.data.canEdit} /></div>}
        </div>
      </details>
    </div>
  );
}
