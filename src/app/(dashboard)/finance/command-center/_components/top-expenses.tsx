// ============================================================
// TopExpenses: the five biggest expense accounts this FY, drawn as labelled
// amount bars (each bar relative to the largest in the list).
// ============================================================

import { Flame } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { formatINR } from "@/lib/utils";
import type { TopAccountRow } from "@/actions/finance-cockpit.actions";

interface TopExpensesProps {
  fy: string;
  rows: TopAccountRow[];
}

export function TopExpenses({ fy, rows }: TopExpensesProps) {
  return (
    <SectionCard title="Top expenses this year" action={<span className="text-[12.5px] text-muted-foreground">FY {fy}</span>}>
      {rows.length === 0 ? (
        <EmptyState
          icon={<Flame className="size-5" />}
          title="No expenses yet"
          description="Posted expense entries for this financial year will show up here."
        />
      ) : (
        <ul className="space-y-4">
          {rows.map((r) => (
            <li key={r.code} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)_auto]">
              <span className="truncate text-[13px] font-[620] text-foreground">
                <span className="numeric font-normal text-muted-foreground">{r.code}</span> {r.name}
              </span>
              <span className="order-3 col-span-2 h-2 overflow-hidden rounded-full bg-muted sm:order-none sm:col-span-1">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(4, r.pct)}%` }} />
              </span>
              <span className="text-right text-[13px] font-[650] tabular-nums text-foreground">{formatINR(r.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
