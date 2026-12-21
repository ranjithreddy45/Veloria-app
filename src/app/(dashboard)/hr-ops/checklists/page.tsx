import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CalendarCheck, CheckCircle2, ListChecks, NotebookPen, Settings2, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getMyChecklist, getTeamChecklist } from "@/actions/hr-ops-checklist.actions";
import { canAdministerHrOps, holdsAnywhere } from "@/lib/hr-ops/access";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { ChecklistBoard } from "./_components/checklist-board";

export const metadata: Metadata = { title: "HR checklists" };

// ============================================================
// Recurring checklists (spec 5): the owner's items for today, this week and
// this month; every missed item until it is closed (AC 6); verifications
// waiting for the viewer; and, for managers, completion by person.
// ============================================================

export default async function HrChecklistsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; person?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  const canManage = isAdmin || (!!ctx && holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]));
  const templatesButton = canManage ? (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/checklists/templates"><Settings2 className="size-4" /> Templates</Link>
    </Button>
  ) : null;
  const eodButton = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/eod"><NotebookPen className="size-4" /> End-of-day report</Link>
    </Button>
  );

  if (!(await isHrOpsFlagOn("checklists"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR checklists" description="Daily, weekly and monthly HR routines, generated for each owner." actions={templatesButton} />
        <EmptyState
          icon={<ListChecks className="size-6" />}
          title="HR checklists are switched off"
          description={isAdmin ? "Review the templates, then turn checklists on in HR-ops settings." : "Management hasn't switched this module on yet."}
          action={isAdmin ? <Button asChild size="sm"><Link href="/hr-ops/settings">HR-ops settings</Link></Button> : undefined}
        />
      </div>
    );
  }

  const sp = await searchParams;
  const my = await getMyChecklist();
  const team = my.success && my.data.canSeeTeam ? await getTeamChecklist({ from: sp.from, to: sp.to, employeeId: sp.person ?? null }) : null;
  if (!my.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR checklists" actions={templatesButton} />
        <EmptyState tone="warning" title="Couldn't load checklists" description={my.error} />
      </div>
    );
  }
  const today = istDayKey(new Date());
  const items = my.data.items;
  const todays = items.filter((i) => i.periodKey === today);
  const doneToday = todays.filter((i) => i.status === "DONE" || i.status === "AUTO_DONE" || i.status === "LATE_DONE").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR checklists"
        description="Your daily, weekly and monthly HR routines. Items the CRM's data proves complete themselves; a missed item stays here until it is closed — late, never on time."
        actions={<div className="flex flex-wrap gap-2">{eodButton}{templatesButton}</div>}
      />
      {my.data.hasEmployee && items.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Today" value={`${doneToday} / ${todays.length}`} accent="blue" icon={<CalendarCheck />} sub="Daily items done" pct={todays.length ? Math.round((doneToday / todays.length) * 100) : undefined} />
          <StatTile label="Overdue" value={items.filter((i) => i.overdue).length} accent="amber" icon={<AlertTriangle />} sub="Open and past the deadline" />
          <StatTile label="Missed" value={items.filter((i) => i.status === "MISSED").length} accent="rose" icon={<CheckCircle2 />} sub="Period over — still to close" />
          <StatTile label="To verify" value={my.data.toVerify.length} accent="indigo" icon={<ShieldCheck />} sub="Waiting for you" />
        </div>
      )}
      <ChecklistBoard my={my.data} team={team && team.success ? team.data : null} teamError={team && !team.success ? team.error : null} today={today} />
    </div>
  );
}
