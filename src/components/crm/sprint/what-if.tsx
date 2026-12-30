"use client";

import { useMemo, useState } from "react";
import { Calculator } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { fewestToReach, projectionOf, type WhatIfDeal } from "@/lib/crm/sales-sprint";
import type { TargetPlan } from "@/lib/crm/target-plan";

// ============================================================
// "What if we close…": tick open quotations and see where the month would
// stand. A sum on the screen only: it saves nothing and promises nothing.
// ============================================================

export function WhatIf({
  plan,
  level,
  deals,
  owners,
}: {
  plan: Pick<TargetPlan, "achieved" | "target" | "unit">;
  /** The level being chased; null once the target is reached. */
  level: { no: number; amount: number } | null;
  deals: WhatIfDeal[];
  /** Owner names by id, shown under each deal (a manager's view). */
  owners: Record<string, string>;
}) {
  const goal = level ?? { no: 4, amount: plan.target };
  const fewest = useMemo(() => fewestToReach(deals, goal.amount - plan.achieved, plan.unit), [deals, goal.amount, plan.achieved, plan.unit]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(fewest));
  const p = projectionOf(plan, goal, deals, picked);
  const amount = (n: number) => (plan.unit === "value" ? gameMoney(n) : `${Math.round(n)} ${Math.round(n) === 1 ? "booking" : "bookings"}`);
  const goalName = level ? `level ${level.no}` : "the target";
  const toggle = (id: string) =>
    setPicked((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section aria-label="What if we close" className="flex h-full flex-col rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-lede font-semibold text-foreground">
          <Calculator className="size-[18px] text-primary" aria-hidden />
          What if we close…
        </h2>
        {deals.length > 1 && (
          <button
            type="button"
            onClick={() => setPicked(new Set(fewest))}
            className="min-h-10 rounded-lg px-2 text-detail font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60"
            title={`Tick the fewest deals that reach ${goalName}`}
          >
            Fewest deals
          </button>
        )}
      </div>

      {deals.length === 0 ? (
        <p className="mt-4 text-body text-muted-foreground">No quotation is waiting for an advance. A new quotation today is what moves the month.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {deals.map((d) => (
            <li key={d.id}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                <Checkbox checked={picked.has(d.id)} onCheckedChange={() => toggle(d.id)} aria-label={`Count ${d.name}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-copy font-medium text-foreground">{d.name}</span>
                  {(d.won || (d.ownerId && owners[d.ownerId])) && (
                    <span className="block truncate text-detail text-muted-foreground">
                      {[d.ownerId ? owners[d.ownerId] : null, d.won ? "Marked Won, not paid" : null].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
                <span className="numeric shrink-0 text-copy font-bold text-foreground">{gameMoney(d.value)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto pt-4">
        <div className="rounded-2xl border border-primary/15 bg-primary/[0.05] p-4" aria-live="polite">
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
            <div>
              <p className="text-detail text-muted-foreground">The month would stand at</p>
              <p className="numeric mt-1 text-[26px] font-bold leading-none tracking-[-0.02em] text-primary">{amount(p.projected)}</p>
            </div>
            <span
              className={`numeric rounded-full px-2.5 py-1 text-detail font-bold ${p.overLevel >= 0 ? "bg-emerald-500/14 text-emerald-800 dark:text-emerald-300" : "bg-amber-500/16 text-amber-800 dark:text-amber-300"}`}
            >
              {p.overLevel >= 0 ? (p.overLevel === 0 ? `Exactly ${goalName}` : `${amount(p.overLevel)} past ${goalName}`) : `${amount(-p.overLevel)} short of ${goalName}`}
            </span>
          </div>
          <p className="mt-2.5 text-detail text-muted-foreground">
            {level && (p.overTarget >= 0 ? "That reaches the month's target. " : `${amount(-p.overTarget)} short of the month's target. `)}
            Only if every ticked deal closes.
          </p>
        </div>
      </div>
    </section>
  );
}
