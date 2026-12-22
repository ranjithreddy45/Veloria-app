import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks, NotebookPen, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getMyChecklist, getTeamChecklist } from "@/actions/hr-ops-checklist.actions";
import { canAdministerHrOps, holdsAnywhere } from "@/lib/hr-ops/access";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { ChecklistBoard } from "./_components/checklist-board";

export const metadata: Metadata = { title: "Daily checks" };

// ============================================================
// Daily checks (spec 5): today's list first, then what waits for the viewer
// to check, then anything still to close; the team view, history and
// templates sit under "More" (SIMPLE_HR_BRIEF rule 1).
// ============================================================

export default async function HrChecklistsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; person?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  const canManage = isAdmin || (!!ctx && holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]));
  const eodButton = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/eod"><NotebookPen className="size-4" /> Daily report</Link>
    </Button>
  );

  if (!(await isHrOpsFlagOn("checklists"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Daily checks" description="Daily, weekly and monthly HR checks, made for each person." />
        <EmptyState
          icon={<ListChecks className="size-6" />}
          title="Daily checks are switched off"
          description={isAdmin ? "Look over the templates, then turn daily checks on in HR settings." : "Management hasn't switched this on yet."}
          action={isAdmin ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button asChild size="sm"><Link href="/hr-ops/settings">HR settings</Link></Button>
              <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/hr-ops/checklists/templates"><Settings2 className="size-4" /> Templates</Link></Button>
            </div>
          ) : undefined}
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
        <PageHeader title="Daily checks" />
        <EmptyState tone="warning" title="Couldn't load your checks" description={my.error} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily checks"
        description="Tick each check off as you do it. Anything missed stays here until it's done."
        actions={eodButton}
      />
      <ChecklistBoard my={my.data} team={team && team.success ? team.data : null} teamError={team && !team.success ? team.error : null} today={istDayKey(new Date())} canManage={canManage} />
    </div>
  );
}
