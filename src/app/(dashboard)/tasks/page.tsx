import type { Metadata } from "next";
import { auth } from "@/../auth";
import { getTasks } from "@/actions/task.actions";
import { PageHeader } from "@/components/layout/page-header";
import { QuickActions, type QuickActionSpec } from "@/components/ui/quick-actions";
import { PageHelp } from "@/lib/page-help";
import { visibleActions } from "@/lib/permission-claims";
import { hasPermission } from "@/lib/permissions";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { TasksViews } from "./_components/tasks-views";

export const metadata: Metadata = { title: "Tasks" };

// ============================================================
// Tasks Page (Server Component)
// ============================================================

export default async function TasksPage() {
  const [result, session] = await Promise.all([getTasks(), auth()]);
  const tasks = result.success ? result.data!.data : [];

  // Group tasks by status for the board view
  const tasksByStatus = {
    TODO: tasks.filter((t) => t.status === "TODO"),
    IN_PROGRESS: tasks.filter((t) => t.status === "IN_PROGRESS"),
    IN_REVIEW: tasks.filter((t) => t.status === "IN_REVIEW"),
    DONE: tasks.filter((t) => t.status === "DONE"),
  };

  const totalTasks = tasks.length;
  const todoCount = tasksByStatus.TODO.length;
  const inProgressCount = tasksByStatus.IN_PROGRESS.length;
  const inReviewCount = tasksByStatus.IN_REVIEW.length;
  const completedTasks = tasksByStatus.DONE.length;

  // Overdue = has a due date in the past and not yet completed.
  const now = Date.now();
  const overdueCount = tasks.filter(
    (t) =>
      t.status !== "DONE" &&
      t.dueDate != null &&
      new Date(t.dueDate).getTime() < now
  ).length;

  // Active = everything not yet done (drives the In-progress tile's progress ring).
  const activeCount = todoCount + inProgressCount + inReviewCount;
  const completionPct =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  // The page's one action: its create, gated on the permission createTask
  // enforces. The calendar and bookings are reached from the sidebar.
  // createTask checks tasks:create against the static role matrix, so that
  // check is required too (`when`): a permission granted only through an
  // override would otherwise show a pill whose form fails on save.
  const actions = visibleActions<QuickActionSpec>(session, [
    {
      href: "/tasks/new",
      label: "New task",
      hint: "Assign work",
      permission: "tasks:create",
      when: hasPermission(session?.user?.role ?? "", "tasks:create"),
      primary: true,
    },
  ]);

  // The page scrolls as one: heading, number tiles, then the one list card
  // (its tab row holds the count and the List / Board switch).
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasks"
        help={<PageHelp id="tasks" />}
        description="Assign event tasks, review priorities and work through each checklist."
        actions={<QuickActions actions={actions} />}
      />

      {totalTasks > 0 && (
        <MetricStrip>
          <StatTile label="To-do" value={todoCount} sub={`${activeCount} active`} />
          <StatTile
            label="In progress"
            value={inProgressCount + inReviewCount}
            sub={inReviewCount > 0 ? `${inReviewCount} in review` : "Underway"}
          />
          <StatTile
            label="Done"
            value={completedTasks}
            sub={`${completionPct}% of ${totalTasks} complete`}
          />
          <StatTile
            label="Overdue"
            value={overdueCount}
            sub={overdueCount > 0 ? "Needs attention" : "All on track"}
          />
        </MetricStrip>
      )}

      <TasksViews tasks={tasks} />
    </div>
  );
}
