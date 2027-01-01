// ============================================================
// The 13-week cash forecast in two cards (owner's design, 1 Jan 2027):
//   CashFlowChart  one bar per week for the running balance (green above
//                  zero, red below), its figure written over it.
//   CashFlowTable  the weekly figures: inflow, outflow, net, running balance.
// Both read the same rows; no figure is worked out here.
// ============================================================

import { cn, formatINR } from "@/lib/utils";
import type { CashWeekRow } from "@/actions/finance-cashflow.actions";
import { SectionCard } from "@/components/ui/list-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortRupees } from "@/components/finance/collections-parts";

function fmtWeek(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

/** ₹4.2 L, or (₹4.2 L) for a negative balance, as the table writes it. */
function shortBalance(n: number): string {
  return n < 0 ? `(${shortRupees(Math.abs(n))})` : shortRupees(n);
}

export function CashFlowChart({ rows, stress }: { rows: CashWeekRow[]; stress: boolean }) {
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.runningBalance)));
  return (
    <SectionCard
      title="13-week forecast"
      description={stress ? "Running balance at the end of each week, with every collection 2 weeks late." : "Running balance at the end of each week."}
      action={
        <span className="flex items-center gap-3 text-[12px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><i aria-hidden className="size-2 rounded-[3px] bg-[#48957b]" />Above zero</span>
          <span className="inline-flex items-center gap-1.5"><i aria-hidden className="size-2 rounded-[3px] bg-destructive" />Below zero</span>
        </span>
      }
    >
      {/* Thirteen bars need about 560px; on a phone the chart scrolls inside
          its card and the page does not. */}
      <div className="overflow-x-auto overscroll-x-contain">
        <ol aria-label="Running balance by week" className="flex h-[210px] min-w-[560px] items-stretch gap-2 sm:gap-3">
          {rows.map((r, i) => {
            const neg = r.runningBalance < 0;
            const pct = Math.max(3, Math.round((Math.abs(r.runningBalance) / maxAbs) * 100));
            return (
              <li key={r.weekStart} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`Week ${i + 1}, from ${fmtWeek(r.weekStart)}: ${neg ? "-" : ""}${formatINR(Math.abs(r.runningBalance))}`}>
                <span className={cn("whitespace-nowrap text-[10.5px] font-[600] tabular-nums", neg ? "text-destructive" : "text-muted-foreground")}>
                  {shortBalance(r.runningBalance)}
                </span>
                <span className="flex w-full flex-1 items-end">
                  <span className={cn("block w-full rounded-[6px]", neg ? "bg-destructive" : "bg-[#48957b]")} style={{ height: `${pct}%` }} />
                </span>
                <span className="text-[11px] font-[560] text-muted-foreground">W{i + 1}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </SectionCard>
  );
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
  return (
    <SectionCard
      title="Weekly figures"
      description={`Starting from ${formatINR(cashNow)} cash now · ${formatINR(openReceivables)} open receivables${stress ? " · stress test" : ""}`}
      flush
    >
      {/* Five rupee columns cannot be shown at once on a 390px screen and money
          must never be cut short, so the table scrolls sideways inside its
          card, and says so. */}
      <p className="px-[15px] pb-2 text-[12px] text-muted-foreground sm:hidden">
        Swipe the table sideways to reach Net and Running balance.
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Week</TableHead>
            <TableHead className="text-right">Inflow</TableHead>
            <TableHead className="text-right">Outflow</TableHead>
            <TableHead className="text-right">Net</TableHead>
            <TableHead className="text-right">Running balance</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => {
            const neg = r.runningBalance < 0;
            return (
              <TableRow key={r.weekStart}>
                <TableCell className="whitespace-nowrap">
                  <b className="font-[620]">W{i + 1}</b>
                  <span className="ml-2 text-[12px] text-muted-foreground">{fmtWeek(r.weekStart)}</span>
                </TableCell>
                <TableCell className="text-right numeric">
                  {r.inflow > 0 ? <span className="text-success">{formatINR(r.inflow)}</span> : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right numeric">
                  {r.outflow > 0 ? <span className="text-destructive">({formatINR(r.outflow)})</span> : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className={cn("text-right numeric", r.net < 0 ? "text-destructive" : "text-foreground")}>
                  {r.net < 0 ? `(${formatINR(Math.abs(r.net))})` : formatINR(r.net)}
                </TableCell>
                <TableCell className={cn("text-right font-[650] numeric", neg ? "text-destructive" : "text-foreground")}>
                  {neg ? `(${formatINR(Math.abs(r.runningBalance))})` : formatINR(r.runningBalance)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </SectionCard>
  );
}
