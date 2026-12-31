// ============================================================
// CashFlowTable — the 13-week ledger: inflow (green), outflow (rose), net, and
// a running balance with an inline CSS bar that reads positive/negative at a
// glance (rose text + bar when the balance dips below zero).
// ============================================================

import { cn, formatINR } from "@/lib/utils";
import type { CashWeekRow } from "@/actions/finance-cashflow.actions";

function fmtWeek(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export function CashFlowTable({
  rows,
  cashNow,
  openReceivables,
  stress,
}: {
  rows: CashWeekRow[];
  cashNow: number;
  openReceivables: number;
  stress: boolean;
}) {
  // Bar scaling — symmetric around zero so negative balances render to the left.
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.runningBalance)), Math.abs(cashNow));

  return (
    <div className="overflow-hidden rounded-[17px] border border-border bg-card shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 pb-3 pt-[18px]">
        <div>
          <h2 className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">Weekly forecast</h2>
          <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">
            Starting from {formatINR(cashNow)} cash now · {formatINR(openReceivables)} open receivables
            {stress ? " · stress mode" : ""}
          </p>
        </div>
      </div>

      {/* Five rupee columns cannot be shown at once on a 375px screen and money
        * must never be truncated, so the forecast keeps its horizontal scroll.
        * Cell padding drops to px-2.5 below sm: (worth ~60px, roughly one more
        * column visible) and the scroll is announced rather than discovered. */}
      <p className="px-5 pt-2 text-[12px] text-muted-foreground sm:hidden">
        Swipe the forecast sideways to reach Net and Running balance.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="h-[39px] border-b border-border bg-muted/30 text-left text-[12px] text-muted-foreground [&>th]:font-semibold">
              <th className="px-2.5 py-2 sm:px-5 text-left font-medium">Week</th>
              <th className="px-2.5 py-2 sm:px-5 text-right font-medium">Inflow</th>
              <th className="px-2.5 py-2 sm:px-5 text-right font-medium">Outflow</th>
              <th className="px-2.5 py-2 sm:px-5 text-right font-medium">Net</th>
              <th className="px-2.5 py-2 sm:px-5 text-right font-medium">Running balance</th>
              <th className="hidden w-[28%] px-5 py-2 text-left font-medium sm:table-cell">
                Trend
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const neg = r.runningBalance < 0;
              const barPct = Math.min(100, (Math.abs(r.runningBalance) / maxAbs) * 100);
              return (
                <tr
                  key={r.weekStart}
                  className="border-b border-border last:border-0 transition-colors hover:bg-muted/40"
                >
                  <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-5">
                    <span className="font-medium">W{i + 1}</span>
                    <span className="ml-2 text-meta text-muted-foreground">
                      {fmtWeek(r.weekStart)}
                    </span>
                  </td>
                  <td className="px-2.5 py-2.5 sm:px-5 text-right numeric">
                    {r.inflow > 0 ? (
                      <span className="text-success">
                        {formatINR(r.inflow)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 sm:px-5 text-right numeric">
                    {r.outflow > 0 ? (
                      <span className="text-destructive">
                        ({formatINR(r.outflow)})
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td
                    className={cn(
                      "px-2.5 py-2.5 sm:px-5 text-right numeric",
                      r.net < 0 ? "text-destructive" : "text-foreground",
                    )}
                  >
                    {r.net < 0 ? `(${formatINR(Math.abs(r.net))})` : formatINR(r.net)}
                  </td>
                  <td
                    className={cn(
                      "px-2.5 py-2.5 sm:px-5 text-right font-medium numeric",
                      neg ? "text-destructive" : "text-foreground",
                    )}
                  >
                    {neg
                      ? `(${formatINR(Math.abs(r.runningBalance))})`
                      : formatINR(r.runningBalance)}
                  </td>
                  <td className="hidden px-2.5 py-2.5 sm:px-5 sm:table-cell">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full rounded-full",
                          neg ? "bg-destructive" : "bg-success",
                        )}
                        style={{ width: `${barPct}%` }}
                        aria-hidden
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
