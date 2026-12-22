import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import type { listMyOpenHrTasks } from "@/actions/hr-ops-followup.actions";
import { HR_TASK_PRIORITY_HUE, HR_TASK_PRIORITY_LABEL, HR_TASK_STATUS_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import type { HrTaskStatus } from "@/lib/hr-ops/task-machine";

type Row = Awaited<ReturnType<typeof listMyOpenHrTasks>>[number];

/**
 * HR tasks assigned to me, beside the CRM workqueue — one list of "my work",
 * not a second place to check (DECISIONS D2). Shown only when I have some.
 */
export function MyHrTasks({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const overdue = rows.filter((r) => r.overdue).length;
  const toExplain = rows.filter((r) => r.explanationDue).length;
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-copy"><ClipboardList className="size-4" /> My HR tasks <span className="text-detail font-normal text-muted-foreground">(HR work, not leads)</span></CardTitle>
        <span className="text-detail text-muted-foreground">{rows.length} HR task{rows.length === 1 ? "" : "s"} open{overdue ? ` · ${overdue} overdue` : ""}{toExplain ? ` · ${toExplain} need a reason for delay` : ""}</span>
      </CardHeader>
      <CardContent className="divide-y p-0">
        {rows.map((r) => (
          <Link key={r.id} href={`/hr-ops/tasks/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-body hover:bg-muted/40">
            <span className="min-w-0 flex-1 truncate"><span className="text-muted-foreground">{r.code}</span> · {r.title}</span>
            {r.explanationDue && <span className="rounded bg-destructive/10 px-2 py-0.5 text-meta font-semibold text-destructive">Give reason for delay</span>}
            <span className="flex items-center gap-2">
              <StatusPill label={HR_TASK_PRIORITY_LABEL[r.priority]} hue={HR_TASK_PRIORITY_HUE[r.priority]} size="xs" />
              <span className="text-detail text-muted-foreground">{HR_TASK_STATUS_LABEL[r.status as HrTaskStatus]}</span>
              <span className={`text-detail ${r.overdue ? "font-semibold text-destructive" : ""}`}>{r.overdue ? "Overdue · " : "Due "}{fmtIst(r.currentDueAt)}</span>
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
