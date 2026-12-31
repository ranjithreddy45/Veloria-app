import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download, ListChecks } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getMetricRecords } from "@/actions/hr-ops-dashboard.actions";
import { fmtValue } from "@/lib/hr-ops/dashboard-format";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import type { Ref } from "@/lib/hr-ops/scorecard";
import { REF_TYPE_LABEL, canOpenHref, crmAccessFrom, refLink } from "@/lib/hr-ops/scorecard-links";

export const metadata: Metadata = { title: "Figure and its records" };

// ============================================================
// The drill-down (spec 10.5, AC 17): one dashboard figure, how it is
// counted, and exactly the records it counted — the same list the number was
// computed from, with the same filters. A role that may see a count but not
// the records (a department head and candidates, D151) is told so.
// ============================================================

export default async function MetricRecordsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A2 (D182): the dashboards and the reports both link here, so either switch opens it.
  const [dashOn, reportsOn] = await Promise.all([isHrOpsFlagOn("dashboards"), isHrOpsFlagOn("reports")]);
  if (!dashOn && !reportsOn) {
    return (
      <div className="space-y-6">
        <PageHeader title="Figure and its records" />
        <EmptyState icon={<ListChecks className="size-6" />} title="Team numbers and reports are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  // A record opens only where the viewer can open it: the costs page is behind "reports", and a CRM page needs its permission.
  const crm = crmAccessFrom(await auth());
  const recordHref = (ref: Ref) => {
    if (ref.type === "HrRecruitmentCost" && !reportsOn) return null;
    const href = refLink(ref) ?? `/hr-ops/open?type=${encodeURIComponent(ref.type)}&id=${encodeURIComponent(ref.id)}`;
    return canOpenHref(href, crm) ? href : null;
  };
  // Back to Team numbers when it is on, otherwise to the reports.
  const back = dashOn ? { href: "/hr-ops", label: "Team numbers" } : { href: "/hr-ops/reports", label: "Reports" };
  const backLink = <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href={back.href}><ArrowLeft className="size-4" /> {back.label}</Link></Button>;
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v != null ? [v] : []) qs.append(k, x);
  const search = qs.toString();
  const res = await getMetricRecords(search);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Figure and its records" actions={backLink} />
        <EmptyState tone="warning" title="Not available" description={res.error} />
      </div>
    );
  }
  const { metric, value, records, filter, group, previous } = res.data;
  const groupLabel = group ? value?.groups.find((g) => g.key === group)?.label : null;
  const shown = previous ? value?.previous?.value ?? null : value?.value ?? null;
  return (
    <div className="space-y-6">
      <PageHeader
        title={metric.label}
        description={`${previous ? `Period before: ${value?.previous?.range.label ?? ""}` : filter.range.label}${groupLabel ? ` · ${groupLabel}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {records && records.length > 0 && (
              <Button asChild variant="outline" size="sm" className="gap-1.5">
                <a href={`/api/hr-ops/metrics/csv?${search}`}><Download className="size-4" /> CSV</a>
              </Button>
            )}
            {backLink}
          </div>
        }
      />
      <div className="grid gap-3 rounded-xl border bg-card p-4 text-detail sm:grid-cols-[auto_1fr]">
        <span className="text-muted-foreground">Value</span>
        <span className="text-copy font-medium tabular-nums">{value && shown != null ? fmtValue(metric.unit, shown) : "—"}{metric.snapshot ? " (right now)" : ""}</span>
        <span className="text-muted-foreground">What it means</span>
        <span>{metric.definition}</span>
        <span className="text-muted-foreground">How it was worked out</span>
        <span>{value?.formula ?? "—"}</span>
        <span className="text-muted-foreground">Comes from</span>
        <span>{metric.sources.join(", ")}</span>
        {value && !previous && value.numerator != null && value.denominator != null && (
          <>
            <span className="text-muted-foreground">Counted</span>
            <span className="tabular-nums">{value.numerator} of {value.denominator}</span>
          </>
        )}
      </div>

      {records == null ? (
        <EmptyState title="Counts only for your role" description="You may see this number but not the records behind it. Company-wide hiring roles, HR and management open the list." />
      ) : records.length === 0 ? (
        <EmptyState title="Nothing counted" description="No records match this period and these filters." />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[560px] text-body">
            <caption className="px-3 pt-3 text-left text-copy font-medium">{records.length} record{records.length === 1 ? "" : "s"} counted</caption>
            <thead className="border-b text-left text-meta text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Record</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                {records.some((r) => r.sample != null) && <th className="px-3 py-2 font-medium">Its value</th>}
              </tr>
            </thead>
            <tbody>
              {records.map(({ ref, sample }) => {
                const href = recordHref(ref);
                return (
                  <tr key={`${ref.type}:${ref.id}`} className="border-b last:border-0 hover:bg-muted/40">
                    <td className="px-3 py-2">{href ? <Link className="font-medium hover:underline" href={href}>{ref.label ?? ref.id}</Link> : <span className="font-medium">{ref.label ?? ref.id}</span>}</td>
                    <td className="px-3 py-2 text-muted-foreground">{REF_TYPE_LABEL[ref.type] ?? ref.type}</td>
                    {records.some((r) => r.sample != null) && <td className="px-3 py-2 tabular-nums">{sample ?? "—"}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
