import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks, NotebookPen } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getEodDay, getMyEod } from "@/actions/hr-ops-eod.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { fmtIst } from "@/lib/hr-ops/labels";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { EodSnapshotView } from "./_components/eod-snapshot";
import { EodSubmitForm } from "./_components/eod-forms";
import { EodReportCard } from "./_components/eod-report-card";

export const metadata: Metadata = { title: "End-of-day report" };

// ============================================================
// End-of-day report (spec 7): the writer's day, filled in from the CRM, with
// room only for explanations; and one day across the team for managers and
// management. A submitted report is locked; corrections are appended.
// ============================================================

export default async function EodPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  const checklists = (
    <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/checklists"><ListChecks className="size-4" /> Checklists</Link></Button>
  );
  if (!(await isHrOpsFlagOn("eod"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="End-of-day report" description="HR's daily report, filled in from the CRM." />
        <EmptyState
          icon={<NotebookPen className="size-6" />}
          title="The end-of-day report is switched off"
          description={isAdmin ? "Set the times and who writes it under checklist templates, then switch it on in HR-ops settings." : "Management hasn't switched this on yet."}
          action={isAdmin ? <Button asChild size="sm"><Link href="/hr-ops/settings">HR-ops settings</Link></Button> : undefined}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const [mine, team] = await Promise.all([getMyEod(sp.day ?? null), getEodDay(sp.day ?? null)]);
  if (!mine.success) return <div className="space-y-6"><PageHeader title="End-of-day report" /><EmptyState tone="warning" title="Not available" description={mine.error} /></div>;
  const m = mine.data;
  const late = new Date() > new Date(m.dueAt);
  const teamDay = team.success ? team.data : null;

  return (
    <div className="space-y-6">
      <PageHeader title="End-of-day report" description={`${m.label}. The CRM fills in the day; you add only what it can't know. Due at ${fmtIst(m.dueAt)}.`} actions={checklists} />

      {m.isWriter && (
        <div className="flex flex-wrap gap-2">
          {m.recent.map((d) => (
            <Link key={d.dayKey} href={`/hr-ops/eod?day=${d.dayKey}`} className={`rounded-lg border px-3 py-1.5 text-detail ${d.dayKey === m.dayKey ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>
              {d.label} · {!d.due ? "not due" : d.submitted ? (d.late ? "in late" : "in") : d.beforeDeadline ? "to write" : "missing"}
            </Link>
          ))}
        </div>
      )}

      {m.isWriter && (m.report ? (
        <EodReportCard r={m.report} />
      ) : !m.due ? (
        <EmptyState title={`No report due on ${m.label}`} description="It's a weekly off, a holiday or approved leave." />
      ) : m.preview && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-copy">Your report for {m.label} {late && <StatusPill label="Past the deadline" hue="amber" size="xs" />}</CardTitle>
            <CardDescription>Filled in from your tasks, checklist, recruitment, attendance and approvals as of now.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <EodSnapshotView s={m.preview} />
            <EodSubmitForm dayKey={m.dayKey} explanationRequired={m.explanationRequired} late={late} />
          </CardContent>
        </Card>
      ))}

      {team.success && team.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-copy">Team — {team.data.label}</CardTitle>
            <CardDescription>Who was due, who submitted, and when.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y">
              {team.data.rows.map((r) => (
                <li key={r.employeeId} className="flex flex-wrap items-center gap-2 px-5 py-2.5 text-body">
                  <span className="min-w-0 flex-1">{r.name}</span>
                  {!r.due ? <StatusPill label="Not due" hue="slate" size="xs" /> : r.reportId ? <StatusPill label={r.late ? "Submitted late" : "Submitted"} hue={r.late ? "amber" : "emerald"} size="xs" /> : teamDay?.beforeDeadline ? <StatusPill label="Not yet due" hue="blue" size="xs" /> : <StatusPill label="Missing" hue="red" size="xs" />}
                  {r.submittedAt && <span className="text-detail text-muted-foreground">{fmtIst(r.submittedAt)}</span>}
                  {r.reportId && <Link className="text-detail underline" href={`/hr-ops/eod/${r.reportId}`}>Open</Link>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {!m.isWriter && !(team.success && team.data) && (
        <EmptyState title="Nothing to show" description="You don't write an end-of-day report, and no one you manage does." />
      )}
    </div>
  );
}
