import type { Metadata } from "next";
import { AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/stat-tile";
import { getAttentionPanel, getDashboardSettings } from "@/actions/hr-ops-dashboard.actions";
import { ATTENTION_RULES, RANKING_RULE, type AttentionKind } from "@/lib/hr-ops/dashboards";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { AttentionEmpty, AttentionItems } from "../_components/attention-list";
import { DashboardLinks } from "../_components/dashboard-links";
import { ThresholdsForm } from "../_components/thresholds-form";

export const metadata: Metadata = { title: "Management attention" };

// ============================================================
// Management Attention Required (spec 10.3): what needs the CEO's or
// management's attention, ranked by impact and then age, each with its rule.
// Auditors read it without actions. Grievances show a code only; nothing is
// shown to the person it is about (spec 2.1).
// ============================================================

export default async function AttentionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Management attention" />
        <EmptyState icon={<AlertTriangle className="size-6" />} title="Dashboards are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const res = await getAttentionPanel(await searchParams);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Management attention" actions={<DashboardLinks current="/hr-ops/attention" />} />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { panel, readOnly } = res.data;
  const settings = await getDashboardSettings();
  return (
    <div className="space-y-6">
      <PageHeader title="Management attention required" description={RANKING_RULE} actions={<DashboardLinks current="/hr-ops/attention" />} />
      <div className="grid grid-cols-3 gap-3">
        <StatTile label="High impact" value={panel.counts.HIGH} accent={panel.counts.HIGH ? "red" : "emerald"} icon={<AlertTriangle className="size-4" />} />
        <StatTile label="Medium impact" value={panel.counts.MEDIUM} accent={panel.counts.MEDIUM ? "amber" : "emerald"} icon={<AlertTriangle className="size-4" />} />
        <StatTile label="Low impact" value={panel.counts.LOW} accent="slate" icon={<AlertTriangle className="size-4" />} />
      </div>
      {readOnly && <p className="text-detail text-muted-foreground">Read-only: you see the items without actions.</p>}
      {panel.items.length ? <AttentionItems items={panel.items} readOnly={readOnly} /> : <AttentionEmpty message={panel.message ?? "Nothing needs management attention right now."} />}
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-copy font-medium">The rules and thresholds</summary>
        <ul className="mt-3 space-y-2 text-detail">
          {(Object.keys(ATTENTION_RULES) as AttentionKind[]).map((k) => (
            <li key={k}><span className="font-medium">{ATTENTION_RULES[k].label}.</span> {ATTENTION_RULES[k].rule} <span className="text-muted-foreground">Impact: {ATTENTION_RULES[k].impact}</span></li>
          ))}
        </ul>
        {settings.success && <div className="mt-4"><ThresholdsForm dashboards={settings.data.dashboards} attention={settings.data.attention} canEdit={settings.data.canEdit} /></div>}
      </details>
    </div>
  );
}
