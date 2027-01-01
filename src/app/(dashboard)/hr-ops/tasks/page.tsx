import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { getHrTaskFormOptions, listHrTasks } from "@/actions/hr-ops-task.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { HrTasksViews } from "./_components/hr-tasks-views";
import { defaultSegment, type Segment } from "./_components/task-words";
import { NewHrTaskDialog } from "./_components/new-task-dialog";

export const metadata: Metadata = { title: "HR tasks" };

// ============================================================
// HR tasks (spec 3): my tasks first, then the team's, then what waits to be
// checked, and what's done. Every row and its one button are decided on the
// server per row. Behind the "tasks" switch; when it is off, management sees
// where to turn it on and everyone else a plain notice.
// ============================================================

const SEGMENTS: readonly Segment[] = ["mine", "team", "check", "done"];

export default async function HrTasksPage({ searchParams }: { searchParams: Promise<{ mine?: string; show?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  const settingsButton = isAdmin ? (
    <Link href="/hr-ops/settings" className={LOOK_BUTTON}><Settings2 className="size-4 text-muted-foreground" aria-hidden /> Settings</Link>
  ) : null;

  if (!(await isHrOpsFlagOn("tasks"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR tasks" description="HR work, followed up until it is checked." actions={settingsButton} />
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
  const res = await listHrTasks();
  const rows = res.success ? res.data.rows : [];
  // The form's options come from the same server checks createHrTask() uses; no options, no button.
  const formOptions = res.success && res.data.canAssign ? await getHrTaskFormOptions() : null;
  const asked = sp.show && (SEGMENTS as readonly string[]).includes(sp.show) ? (sp.show as Segment) : sp.mine === "1" ? "mine" : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR tasks"
        description="Give out HR work, send it for checking and keep every change in the task's history. Your tasks come first."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {settingsButton}
            {formOptions?.success && <NewHrTaskDialog options={formOptions.data} />}
          </div>
        }
      />
      {!res.success ? (
        <EmptyState tone="warning" title="Couldn't load tasks" description={res.error} />
      ) : (
        <>
          {res.data.truncated && (
            <p className="rounded-[12px] border border-amber-300 bg-amber-50 px-4 py-2.5 text-body dark:border-amber-800 dark:bg-amber-950/40">
              Showing the 2,000 tasks with the nearest deadlines; tasks due later are not listed here.
            </p>
          )}
          <HrTasksViews rows={rows} initialSegment={asked ?? defaultSegment(rows)} />
        </>
      )}
    </div>
  );
}
