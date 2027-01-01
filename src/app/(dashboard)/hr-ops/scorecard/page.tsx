import type { Metadata } from "next";
import Link from "next/link";
import { Gauge, Settings2 } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getScorecard, getScorecardIndex } from "@/actions/hr-ops-scorecard.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { NumbersTabs } from "../_components/numbers-tabs";
import { ScorecardActions, ScorecardBody } from "./_components/scorecard-view";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_LABEL, LOOK_TOOL, LOOK_TOOL_ON } from "@/lib/ui/workspace-look";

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
        <PageHeader title="HR scorecard" description="The HR Head's score for each month." />
        <EmptyState
          icon={<Gauge className="size-6" />}
          title="The monthly score is switched off"
          description={isAdmin ? "Review the points and targets, then switch it on in HR-ops settings. The first months are trial months (not counted yet)." : "Management hasn't switched this on yet."}
          action={isAdmin ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/hr-ops/scorecard/settings" className={LOOK_BUTTON}>Review points and targets</Link>
              <Link href="/hr-ops/settings" className={LOOK_BUTTON_MAIN}>HR-ops settings</Link>
            </div>
          ) : undefined}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const idx = await getScorecardIndex(sp.employee);
  if (!idx.success) return <div className="space-y-6"><PageHeader title="HR scorecard" /><NumbersTabs current="score" /><EmptyState tone="warning" title="Not available" description={idx.error} /></div>;
  const i = idx.data;
  const subject = i.subjects.find((x) => x.employeeId === sp.employee) ?? i.subjects[0];
  // One header action at most: the points and targets, for whoever administers HR-ops.
  const links = i.canAdminister ? <Link href="/hr-ops/scorecard/settings" className={LOOK_BUTTON}><Settings2 className="size-4" /> Points and targets</Link> : undefined;
  if (!subject) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR scorecard" actions={links} />
        <NumbersTabs current="score" />
        <EmptyState icon={<Gauge className="size-6" />} title="No monthly score to show" description="A monthly score is kept for the HR Head. You can see your own, the people you manage, or, as management, your companies'." />
      </div>
    );
  }
  const month = i.months.find((m) => m.periodKey === sp.month)?.periodKey ?? i.currentPeriod;
  const [view, session] = await Promise.all([getScorecard({ employeeId: subject.employeeId, periodKey: month, snapshotId: sp.snapshot }), auth()]);
  const q = (m: string, e = subject.employeeId) => `/hr-ops/scorecard?employee=${e}&month=${m}`;

  return (
    <div className="space-y-6">
      <PageHeader title="HR scorecard" description={`${subject.name}: the month's HR score, kept as a dated copy. It helps decisions; it never changes pay or starts any action on its own.`} actions={links} />
      <NumbersTabs current="score" />

      <div className={`divide-y divide-border ${LOOK_CARD}`}>
        {i.subjects.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 px-[15px] py-3 sm:px-[22px]">
            <span className={`w-full sm:w-14 ${LOOK_LABEL}`}>Person</span>
            {i.subjects.map((x) => {
              const on = x.employeeId === subject.employeeId;
              return (
                <Link key={x.employeeId} href={q(month, x.employeeId)} aria-current={on ? "true" : undefined} className={`${LOOK_TOOL} ${on ? LOOK_TOOL_ON : ""}`}>
                  {x.name}{x.isMe ? " (you)" : ""}
                </Link>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 px-[15px] py-3 sm:px-[22px]">
          <span className={`w-full sm:w-14 ${LOOK_LABEL}`}>Month</span>
          {i.months.map((m) => {
            const on = m.periodKey === month;
            return (
              <Link key={m.periodKey} href={q(m.periodKey)} aria-current={on ? "true" : undefined} className={`${LOOK_TOOL} ${on ? LOOK_TOOL_ON : ""}`}>
                {m.label}
                {m.periodKey === i.currentPeriod ? " · so far" : m.stored ? "" : " · not kept"}
                {m.shadow ? " · trial" : ""}
              </Link>
            );
          })}
        </div>
      </div>

      {!view.success ? (
        <EmptyState tone="warning" title="Not available" description={view.error} />
      ) : !view.data ? (
        <div className="space-y-3">
          <EmptyState icon={<Gauge className="size-6" />} title="This month's score isn't kept yet" description="Last month's score is kept automatically early each month. Management can keep it now." />
          <ScorecardActions employeeId={subject.employeeId} periodKey={month} snapshotId={null} canManage={subject.canSnapshot} />
        </div>
      ) : (
        <ScorecardBody v={view.data} crm={crmAccessFrom(session)} />
      )}
    </div>
  );
}
