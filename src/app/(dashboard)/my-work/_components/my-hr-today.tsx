import Link from "next/link";
import { ListChecks, NotebookPen } from "lucide-react";
import type { MyHrOpsToday } from "@/actions/hr-ops-checklist.actions";
import { fmtIst } from "@/lib/hr-ops/labels";

/** Today's daily checks and daily report, beside the rest of my work. Hidden when neither applies. */
export function MyHrToday({ data }: { data: MyHrOpsToday }) {
  const c = data.checklist;
  const e = data.eod;
  if (!c && !(e && e.due)) return null;
  return (
    <div className="flex flex-wrap gap-3">
      {c && (
        <Link href="/hr-ops/checklists" className="flex min-w-[260px] flex-1 items-center gap-3 rounded-xl border bg-card px-4 py-3 hover:border-primary/40">
          <ListChecks className="size-5 text-muted-foreground" />
          <span className="text-body">
            Daily checks today: <span className="font-semibold">{c.done} of {c.total}</span> done
            {c.overdue ? <span className="text-destructive"> · {c.overdue} overdue</span> : null}
            {c.missedToClose ? <span className="text-destructive"> · {c.missedToClose} missed, still to close</span> : null}
            {c.daysToExplain ? <span className="text-destructive"> · {c.daysToExplain} missed day{c.daysToExplain === 1 ? "" : "s"} to give a reason for</span> : null}
          </span>
        </Link>
      )}
      {e && e.due && (
        <Link href="/hr-ops/eod" className="flex min-w-[260px] flex-1 items-center gap-3 rounded-xl border bg-card px-4 py-3 hover:border-primary/40">
          <NotebookPen className="size-5 text-muted-foreground" />
          <span className="text-body">
            Daily report: {e.submitted ? <span className="font-semibold text-emerald-700 dark:text-emerald-400">sent ✓</span> : <span className="font-semibold">due {fmtIst(e.dueAt)}</span>}
          </span>
        </Link>
      )}
    </div>
  );
}
