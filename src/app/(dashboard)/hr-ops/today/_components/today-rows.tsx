"use client";

// ============================================================
// The rows of the HR Today page: one sentence, at most two tags, one verb
// button. A simple step (Got it, Start, Send for checking, Tick) runs here
// through the existing server actions, which check access and the rules; a
// step that needs a form opens its page. Phone first: rows stack and the
// button goes full width under 640 px.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/shared/status-pill";
import { changeHrTaskStatus } from "@/actions/hr-ops-task.actions";
import { completeChecklistItem } from "@/actions/hr-ops-checklist.actions";
import type { TodayAction, TodayRow } from "@/lib/hr-ops/today";
import { cn } from "@/lib/utils";

function ActionButton({ action, primary }: { action: TodayAction; primary: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const cls = "w-full sm:w-auto";
  const variant = primary ? "default" : "outline";

  if (action.kind === "link") {
    return (
      <Button asChild size="sm" variant={variant} className={cls}>
        <Link href={action.href}>{action.label}</Link>
      </Button>
    );
  }

  async function run() {
    if (action.kind === "link") return;
    setBusy(true);
    try {
      if (action.kind === "task") {
        const r = await changeHrTaskStatus(action.taskId, { to: action.to, expectedStatus: action.expectedStatus });
        if (!r.success) { toast.error(r.error); return; }
        toast.success(r.data.status === "COMPLETED" ? "Done." : action.done);
      } else {
        const r = await completeChecklistItem(action.itemId, { note: null });
        if (!r.success) { toast.error(r.error); return; }
        toast.success(r.data.status === "LATE_DONE" ? "Ticked. Recorded as late." : "Ticked.");
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" variant={variant} className={cls} disabled={busy} onClick={run}>
      {busy && <Loader2 className="size-4 animate-spin" />} {action.label}
    </Button>
  );
}

function whenTone(row: TodayRow): string {
  if (row.band === "overdue") return "font-semibold text-destructive";
  if (row.band === "today" || row.urgent) return "font-medium text-amber-700 dark:text-amber-400";
  return "text-muted-foreground";
}

function RowItem({ row, nested = false }: { row: TodayRow; nested?: boolean }) {
  const left = row.children?.length ?? 0;
  return (
    <li className={cn("px-4 py-3 sm:px-5", nested && "py-2.5")}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden
            className={cn(
              "mt-1.5 size-2.5 shrink-0 rounded-full",
              row.urgent ? (row.band === "overdue" ? "bg-red-500" : "bg-amber-500") : "border-2 border-muted-foreground/40",
            )}
          />
          <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
            <span className={cn("block shrink-0 text-detail sm:w-36", whenTone(row))}>{row.when}</span>
            <span className={cn("block min-w-0 break-words", nested ? "text-detail" : "text-body")}>{row.sentence}</span>
          </div>
        </div>
        {row.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pl-5.5 sm:pl-0">
            {row.tags.map((t) => <StatusPill key={t.label} label={t.label} hue={t.hue} size="xs" />)}
          </div>
        )}
        {row.action && (
          <div className="pl-5.5 sm:pl-0">
            <ActionButton action={row.action} primary={!nested && (row.band === "overdue" || row.band === "today")} />
          </div>
        )}
      </div>
      {left > 0 && (
        <details className="group mt-2 rounded-lg border bg-muted/20">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-detail text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            Tick them here ({left} left)
          </summary>
          <ul className="divide-y border-t">
            {row.children!.map((c) => <RowItem key={c.id} row={c} nested />)}
          </ul>
        </details>
      )}
    </li>
  );
}

export function TodayRows({ rows }: { rows: TodayRow[] }) {
  if (!rows.length) return null;
  return (
    <ul className="divide-y">
      {rows.map((r) => <RowItem key={r.id} row={r} />)}
    </ul>
  );
}
