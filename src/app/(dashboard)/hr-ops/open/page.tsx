import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent } from "@/components/ui/card";
import { fmtIst } from "@/lib/hr-ops/labels";
import { REF_TYPE_LABEL } from "@/lib/hr-ops/scorecard-links";
import { getHrOpsContext } from "@/lib/hr-ops/server/context";
import { openRecord } from "@/lib/hr-ops/server/open-record";

export const metadata: Metadata = { title: "Record" };

// The scorecard's drill-down for records with no page of their own under
// their id (spec 10.5, review A5): open exactly that record.
export default async function OpenRecordPage({ searchParams }: { searchParams: Promise<{ type?: string; id?: string }> }) {
  const sp = await searchParams;
  const ctx = await getHrOpsContext();
  const type = (sp.type ?? "").slice(0, 60);
  const id = (sp.id ?? "").slice(0, 200);
  const label = REF_TYPE_LABEL[type] ?? "Record";
  const r = ctx && type && id ? await openRecord(ctx.viewer, type, id) : { kind: "none" as const };
  if (r.kind === "redirect") redirect(r.href);
  return (
    <div className="space-y-6">
      <PageHeader title={label} />
      {r.kind === "none" ? (
        <EmptyState tone="warning" title="Not available" description="This record doesn't exist, or you don't have access to it." />
      ) : (
        <Card>
          <CardContent className="space-y-1 py-4 text-detail">
            {r.kind === "checklist" ? (
              <>
                <p className="font-medium">{r.title} ({r.periodKey})</p>
                <p>Status: {r.status.replace("_", " ").toLowerCase()} · due {fmtIst(r.dueAt.toISOString())}{r.completedAt ? ` · done ${fmtIst(r.completedAt.toISOString())}` : ""}</p>
                <p className="text-muted-foreground">{r.attachments} file(s) attached. Open them from the checklist page.</p>
              </>
            ) : (
              <>
                <p>From {r.from.toISOString().slice(0, 10)} to {r.to.toISOString().slice(0, 10)} ({r.days} day(s))</p>
                <p>Status: {r.status.toLowerCase()}</p>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
