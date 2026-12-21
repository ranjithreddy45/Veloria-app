import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ClipboardList, ShieldCheck, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { listHrTasks } from "@/actions/hr-ops-task.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { HrTasksViews } from "./_components/hr-tasks-views";
import { NewHrTaskButton } from "./_components/new-task-dialog";

export const metadata: Metadata = { title: "HR tasks" };

// ============================================================
// HR tasks (spec 3): every task the viewer may see, decided on the server per
// row. Behind the "tasks" switch; when it is off, management sees where to
// turn it on and everyone else a plain notice.
// ============================================================

export default async function HrTasksPage({ searchParams }: { searchParams: Promise<{ mine?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  const settingsButton = isAdmin ? (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/settings"><Settings2 className="size-4" /> Settings</Link>
    </Button>
  ) : null;

  if (!(await isHrOpsFlagOn("tasks"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR tasks" description="Assigned HR work, followed up until it is verified." actions={settingsButton} />
        <EmptyState
          icon={<ClipboardList className="size-6" />}
          title="HR tasks are switched off"
          description={isAdmin ? "Turn them on in HR-ops settings when you're ready to start." : "Management hasn't switched this module on yet."}
          action={settingsButton ?? undefined}
        />
      </div>
    );
  }

  const sp = await searchParams;
  const res = await listHrTasks({ mine: sp.mine === "1" });
  const rows = res.success ? res.data.rows : [];
  const open = rows.filter((r) => r.status !== "COMPLETED" && r.status !== "CANCELLED");
  const overdue = rows.filter((r) => r.overdue);
  const awaitingVerification = rows.filter((r) => r.status === "SUBMITTED");
  const done = rows.filter((r) => r.status === "COMPLETED");

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR tasks"
        description="Assigned HR work, followed up until it is verified. Every change is kept in the task's history."
        actions={
          <div className="flex flex-wrap gap-2">
            {settingsButton}
            {res.success && res.data.canAssign && <NewHrTaskButton />}
          </div>
        }
      />
      {!res.success ? (
        <EmptyState tone="warning" title="Couldn't load tasks" description={res.error} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Open" value={open.length} accent="blue" icon={<ClipboardList />} sub="Not yet completed" />
            <StatTile label="Overdue" value={overdue.length} accent="amber" icon={<AlertTriangle />} sub="Open and past the deadline" />
            <StatTile label="Awaiting verification" value={awaitingVerification.length} accent="indigo" icon={<ShieldCheck />} sub="Submitted, not yet verified" />
            <StatTile label="Completed" value={done.length} accent="emerald" icon={<CheckCircle2 />} sub="Verified" />
          </div>
          {res.data.truncated && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-body dark:border-amber-800 dark:bg-amber-950/40">
              Showing the 2,000 tasks with the nearest deadlines; tasks due later are not listed here.
            </p>
          )}
          <HrTasksViews rows={rows} mine={sp.mine === "1"} />
        </>
      )}
    </div>
  );
}
