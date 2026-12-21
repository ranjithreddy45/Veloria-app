import type { Metadata } from "next";
import Link from "next/link";
import { Gauge, Settings2, ShieldQuestion, FileText } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getScorecard, getScorecardIndex } from "@/actions/hr-ops-scorecard.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { ScorecardActions, ScorecardBody } from "./_components/scorecard-view";

export const metadata: Metadata = { title: "HR scorecard" };

// ============================================================
// The HR Manager's monthly scorecard (spec 8): every number opens the
// records behind it (spec 10.5). Past months are stored snapshots (each
// recalculation is a new revision; the old stays); the running month is
// scored live and never stored. Scores inform decisions only (spec 0.3).
// ============================================================

export default async function ScorecardPage({ searchParams }: { searchParams: Promise<{ employee?: string; month?: string; snapshot?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  if (!(await isHrOpsFlagOn("scorecard"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR scorecard" description="The HR Manager's monthly scorecard." />
        <EmptyState
          icon={<Gauge className="size-6" />}
          title="The HR scorecard is switched off"
          description={isAdmin ? "Review the points and targets, then switch it on in HR-ops settings. The first months run in shadow (no rating)." : "Management hasn't switched this on yet."}
          action={isAdmin ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline"><Link href="/hr-ops/scorecard/settings">Review points and targets</Link></Button>
              <Button asChild size="sm"><Link href="/hr-ops/settings">HR-ops settings</Link></Button>
            </div>
          ) : undefined}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const idx = await getScorecardIndex(sp.employee);
  if (!idx.success) return <div className="space-y-6"><PageHeader title="HR scorecard" /><EmptyState tone="warning" title="Not available" description={idx.error} /></div>;
  const i = idx.data;
  const subject = i.subjects.find((x) => x.employeeId === sp.employee) ?? i.subjects[0];
  const links = (
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/integrity"><ShieldQuestion className="size-4" /> Integrity</Link></Button>
      <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/records"><FileText className="size-4" /> HR records</Link></Button>
      {i.canAdminister && <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/scorecard/settings"><Settings2 className="size-4" /> Settings</Link></Button>}
    </div>
  );
  if (!subject) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR scorecard" actions={links} />
        <EmptyState icon={<Gauge className="size-6" />} title="No scorecard to show" description="Scorecards are kept for the HR Head (spec 8). You can see your own, the people you manage, or — as management — your companies'." />
      </div>
    );
  }
  const month = i.months.find((m) => m.periodKey === sp.month)?.periodKey ?? i.currentPeriod;
  const view = await getScorecard({ employeeId: subject.employeeId, periodKey: month, snapshotId: sp.snapshot });
  const q = (m: string, e = subject.employeeId) => `/hr-ops/scorecard?employee=${e}&month=${m}`;

  return (
    <div className="space-y-6">
      <PageHeader title="HR scorecard" description={`${subject.name}. ${i.usePolicy}`} actions={links} />

      {i.subjects.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {i.subjects.map((x) => (
            <Link key={x.employeeId} href={q(month, x.employeeId)} className={`rounded-lg border px-3 py-1.5 text-detail ${x.employeeId === subject.employeeId ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>
              {x.name}{x.isMe ? " (you)" : ""}
            </Link>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {i.months.map((m) => (
          <Link key={m.periodKey} href={q(m.periodKey)} className={`rounded-lg border px-3 py-1.5 text-detail ${m.periodKey === month ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>
            {m.label}
            {m.periodKey === i.currentPeriod ? " · live" : m.stored ? "" : " · no snapshot"}
            {m.shadow ? " · shadow" : ""}
          </Link>
        ))}
      </div>

      {!view.success ? (
        <EmptyState tone="warning" title="Not available" description={view.error} />
      ) : !view.data ? (
        <div className="space-y-3">
          <EmptyState title="No snapshot for this month yet" description="The monthly job stores last month's scorecard on the snapshot day. Management can take it now." />
          <ScorecardActions employeeId={subject.employeeId} periodKey={month} snapshotId={null} canManage={subject.canSnapshot} />
        </div>
      ) : (
        <ScorecardBody v={view.data} />
      )}
    </div>
  );
}
