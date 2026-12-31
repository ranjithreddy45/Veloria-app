import type { Metadata } from "next";
import Link from "next/link";
import { Download, BarChart3 } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getReport } from "@/actions/hr-ops-reports.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { previousRange } from "@/lib/hr-ops/dashboards";
import { deltaIntent, fmtDelta, fmtValue } from "@/lib/hr-ops/dashboard-format";
import { metricMeaning } from "@/lib/hr-ops/dashboards";
import { crmAccessFrom, refLink } from "@/lib/hr-ops/scorecard-links";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { PrintButton, SaveRunButton } from "../_components/report-buttons";

export const metadata: Metadata = { title: "HR report" };

// ============================================================
// One HR report (spec 11) for a period: its figures (each opens its records),
// its tables, and what was left out for this viewer. CSV downloads the same
// report; Print uses the browser. Every table reconciles to its figures
// (AC 13): the run history keeps the check.
// ============================================================

export default async function HrReportPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ range?: string }> }) {
  if (!(await isHrOpsFlagOn("reports"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR report" />
        <EmptyState icon={<BarChart3 className="size-6" />} title="Reports are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const { key } = await params;
  const sp = await searchParams;
  const res = await getReport(key, typeof sp.range === "string" ? sp.range : undefined);
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR report" />
        <EmptyState tone="warning" title="Not available" description={res.error} action={<Button asChild variant="outline" size="sm"><Link href="/hr-ops/reports">All reports</Link></Button>} />
      </div>
    );
  }
  const m = res.data;
  const [ctx, session] = await Promise.all([getHrOpsContext(), auth()]);
  const crm = crmAccessFrom(session);
  const rangeParam = `${m.range.kind}:${m.range.key}`;
  const prev = previousRange(m.range);
  const earlier = `${prev.kind}:${prev.key}`;
  return (
    <div className="space-y-6">
      <PageHeader
        title={m.title}
        description={`${m.range.label} · ${m.purpose}`}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button asChild variant="outline" size="sm"><Link href={`/hr-ops/reports/${m.key}?range=${encodeURIComponent(earlier)}`}>Period before</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href={`/hr-ops/reports/${m.key}`}>This period</Link></Button>
            <Button asChild variant="outline" size="sm" className="gap-1.5"><a href={`/api/hr-ops/reports/${m.key}/csv?range=${encodeURIComponent(rangeParam)}`}><Download className="size-4" /> CSV</a></Button>
            <PrintButton />
            {ctx && canAdministerHrOps(ctx.viewer) && <SaveRunButton reportKey={m.key} range={rangeParam} />}
            <Button asChild variant="outline" size="sm"><Link href="/hr-ops/reports">All reports</Link></Button>
          </div>
        }
      />
      {m.omitted.length > 0 && (
        <p className="rounded-lg border px-3 py-2 text-detail text-muted-foreground">Not shown for your role: {m.omitted.join("; ")}.</p>
      )}
      {m.sections.map((s) => (
        <Card key={s.title} className="break-inside-avoid">
          <CardHeader>
            <CardTitle className="text-copy">{s.title}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {s.metrics.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-body">
                  <thead className="border-b text-left text-meta text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Figure</th>
                      <th className="px-3 py-2 font-medium">Value</th>
                      <th className="px-3 py-2 font-medium">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.metrics.map((r) => {
                      const d = fmtDelta({ unit: r.unit, delta: r.delta, snapshot: r.snapshot, previous: r.snapshot ? null : { value: r.previous, range: m.previousRange, refs: [] } });
                      const intent = d ? deltaIntent(r.key, d.tone) : "neutral";
                      return (
                        <tr key={r.key} className="border-b align-top last:border-0">
                          <td className="px-3 py-2">
                            <span className="font-medium">{r.label}</span>
                            <span className="block text-meta text-muted-foreground" title={r.formula}>{metricMeaning(r.key)}</span>
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {r.href ? <Link className="hover:underline" href={r.href}>{fmtValue(r.unit, r.value)}</Link> : fmtValue(r.unit, r.value)}
                            <span className="text-meta text-muted-foreground"> · {r.records} record{r.records === 1 ? "" : "s"}{r.href ? "" : " (counts only)"}</span>
                          </td>
                          <td className={`px-3 py-2 text-detail ${intent === "bad" ? "text-red-700 dark:text-red-400" : intent === "good" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>{r.snapshot ? "Right now" : (d?.text ?? "—")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {s.tables.map((t) => (
              <div key={t.key} className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[640px] text-body">
                  <caption className="px-3 pt-2 text-left text-detail font-medium">{t.title}{t.note ? <span className="font-normal text-muted-foreground"> · {t.note}</span> : null}</caption>
                  <thead className="border-b text-left text-meta text-muted-foreground">
                    <tr>{t.columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr>
                  </thead>
                  <tbody>
                    {t.rows.length === 0 && <tr><td colSpan={t.columns.length} className="px-3 py-3 text-muted-foreground">None.</td></tr>}
                    {t.rows.map((row, i) => {
                      const href = row.ref ? refLink(row.ref, crm) : null;
                      return (
                        <tr key={row.ref ? `${row.ref.type}:${row.ref.id}` : i} className="border-b last:border-0">
                          {row.cells.map((c, j) => (
                            <td key={j} className="px-3 py-1.5">{j === 0 && href ? <Link className="hover:underline" href={href}>{c ?? "—"}</Link> : (c ?? "—")}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                  {t.total && (
                    <tfoot className="border-t font-medium">
                      <tr>{t.total.map((c, j) => <td key={j} className="px-3 py-1.5">{c ?? ""}</td>)}</tr>
                    </tfoot>
                  )}
                </table>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
      <div className="space-y-1 text-meta text-muted-foreground">
        {m.footer.map((f) => <p key={f}>{f}</p>)}
      </div>
    </div>
  );
}
