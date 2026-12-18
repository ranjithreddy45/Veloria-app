"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { undoNotCustomer, type NotCustomerRow } from "@/actions/caller-type.actions";
import { CALLER_TYPE_LABEL } from "@/lib/crm/caller-type";
import { CALLER_OPTIONS } from "../../_components/caller-type-options";

export function NotCustomersList({ rows, canUndo }: { rows: NotCustomerRow[]; canUndo: boolean }) {
  const router = useRouter();
  const [pending, setPending] = React.useState<string | null>(null);

  async function undo(row: NotCustomerRow) {
    setPending(row.id);
    try {
      const res = await undoNotCustomer(row.id);
      if (!res.success) return void toast.error(res.error);
      toast.success(`${row.name} is a lead again.`);
      router.refresh();
    } finally {
      setPending(null);
    }
  }

  return (
    <ul className="surface-glass divide-y divide-border overflow-hidden rounded-[22px]">
      {rows.map((r) => {
        const o = CALLER_OPTIONS.find((x) => x.type === r.kind)!;
        return (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${o.chip}`} aria-hidden>
              <o.icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-medium text-foreground">{r.name}</p>
              <p className="text-detail text-muted-foreground">
                {CALLER_TYPE_LABEL[r.kind]}
                {r.phone && <span className="numeric"> · {r.phone}</span>} · {r.calls} call{r.calls === 1 ? "" : "s"}{" "}
                logged
              </p>
            </div>
            <p className="text-detail text-muted-foreground">
              Marked{r.markedBy ? ` by ${r.markedBy}` : ""}
              {r.markedAt &&
                ` on ${new Date(r.markedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" })}`}
            </p>
            {canUndo && (
              <Button variant="outline" size="sm" disabled={pending !== null} onClick={() => undo(r)}>
                {pending === r.id ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
                Undo
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
