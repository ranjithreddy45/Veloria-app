"use client";

// ============================================================
// Finance reports (W5) — P&L, Balance Sheet, Trial Balance tabs with an FY
// selector. Pure presentation; data is derived server-side from posted lines.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { TrendingUp, Scale, BookOpen } from "lucide-react";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListBody, ListCard, ListFooter, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { formatINR } from "@/lib/utils";

interface Line { code: string; name: string; amount: number }
interface PL { income: Line[]; expense: Line[]; totalIncome: number; totalExpense: number; netProfit: number }
interface BS { assets: Line[]; liabilities: Line[]; equity: Line[]; totalAssets: number; totalLiabilities: number; totalEquity: number; retainedEarnings: number; balanced: boolean }
interface TB { rows: { code: string; name: string; debit: number; credit: number }[]; totalDebit: number; totalCredit: number; balanced: boolean }

/** One statement inside the report card: a title, then its lines and total. */
function Statement({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="px-[15px] py-3 sm:px-[22px]">
        <h3 className={LOOK_CARD_TITLE}>{title}</h3>
        {note && <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{note}</p>}
      </div>
      <div className="border-t border-border">{children}</div>
    </section>
  );
}

function LineTable({ rows, total, totalLabel }: { rows: Line[]; total: number; totalLabel: string }) {
  return (
    /* TableCell defaults to whitespace-nowrap. On a phone an account name like
     * "Sales — Banquet & Conferencing Revenue" would then widen the row past
     * 375px and push the amount column off-screen behind a horizontal scroll —
     * the figure is the whole point of the report. So the name wraps and the
     * amount column is the one pinned to nowrap. Padding tightens on mobile to
     * buy the amount column back another 24px. */
    <Table className="[&_td]:px-[15px] sm:[&_td]:px-[22px]">
      <TableBody>
        {rows.length === 0 ? (
          <TableRow><TableCell colSpan={2} className="py-6 text-center text-[13px] text-muted-foreground">Nothing posted to these accounts yet.</TableCell></TableRow>
        ) : rows.map((l) => (
          <TableRow key={l.code}>
            <TableCell className="whitespace-normal text-body"><span className="numeric text-muted-foreground">{l.code}</span> {l.name}</TableCell>
            <TableCell className="numeric whitespace-nowrap text-right text-body">{formatINR(l.amount)}</TableCell>
          </TableRow>
        ))}
        <TableRow className="border-t-2 bg-muted/20 font-semibold hover:bg-muted/20">
          <TableCell className="whitespace-normal text-body">{totalLabel}</TableCell>
          <TableCell className="numeric whitespace-nowrap text-right text-body">{formatINR(total)}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

export function FinanceReports({
  fy, fiscalYears, pl, bs, tb,
}: {
  fy: string;
  fiscalYears: string[];
  pl: PL;
  bs: BS;
  tb: TB;
}) {
  const router = useRouter();
  return (
    /* One list card: the three statements are its tabs, and the financial year
       is chosen at the right end of the tab row. */
    <Tabs defaultValue="pl" className="gap-0">
      <ListCard>
        <ListTabsList
          aria-label="Statement"
          end={
            <Select value={fy} onValueChange={(v) => router.push(`/finance/reports?fy=${v}`)}>
              <SelectTrigger aria-label="Financial year" className="h-10 w-32 rounded-[10px] md:h-[38px]"><SelectValue /></SelectTrigger>
              <SelectContent>{fiscalYears.map((y) => <SelectItem key={y} value={y}>FY {y}</SelectItem>)}</SelectContent>
            </Select>
          }
        >
          <ListTabsTrigger value="pl" icon={<TrendingUp className="size-4 max-sm:hidden" />}>P&amp;L</ListTabsTrigger>
          <ListTabsTrigger value="bs" icon={<Scale className="size-4 max-sm:hidden" />}>Balance Sheet</ListTabsTrigger>
          <ListTabsTrigger value="tb" icon={<BookOpen className="size-4 max-sm:hidden" />}>Trial Balance</ListTabsTrigger>
        </ListTabsList>

        {/* Profit & Loss */}
        <TabsContent value="pl">
          <div className="grid divide-border max-md:divide-y md:grid-cols-2 md:divide-x">
            <Statement title="Income" note="Recognized (accrual)">
              <LineTable rows={pl.income} total={pl.totalIncome} totalLabel="Total income" />
            </Statement>
            <Statement title="Expenses">
              <LineTable rows={pl.expense} total={pl.totalExpense} totalLabel="Total expenses" />
            </Statement>
          </div>
          {/* The 26px net-profit figure plus its caption is wider than a phone
            * card; wrapping keeps the number whole instead of clipping it. */}
          <ListFooter className="justify-between gap-x-4 gap-y-1 border-t border-border">
            <span className="text-[13px] font-semibold text-muted-foreground">Net {pl.netProfit >= 0 ? "profit" : "loss"} · <span className="numeric tracking-normal">FY {fy}</span></span>
            <span className={`numeric text-h2 font-bold ${pl.netProfit >= 0 ? "text-success" : "text-destructive"}`}>{formatINR(pl.netProfit)}</span>
          </ListFooter>
        </TabsContent>

        {/* Balance Sheet */}
        <TabsContent value="bs">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-[15px] py-3 sm:px-[22px]">
            <StatusPill label={bs.balanced ? "Balanced" : "Out of balance"} hue={bs.balanced ? "emerald" : "rose"} size="sm" />
            <span className="text-[12.5px] text-muted-foreground">The balance sheet is cumulative to date.</span>
          </div>
          <div className="grid divide-border max-md:divide-y md:grid-cols-2 md:divide-x">
            <Statement title="Assets">
              <LineTable rows={bs.assets} total={bs.totalAssets} totalLabel="Total assets" />
            </Statement>
            <div className="min-w-0 divide-y divide-border">
              <Statement title="Liabilities">
                <LineTable rows={bs.liabilities} total={bs.totalLiabilities} totalLabel="Total liabilities" />
              </Statement>
              <Statement title="Equity">
                <LineTable rows={bs.equity} total={bs.totalEquity} totalLabel="Total equity" />
              </Statement>
            </div>
          </div>
        </TabsContent>

        {/* Trial Balance */}
        <TabsContent value="tb">
          <ListBody className="md:first:rounded-t-none">
              {/* Debit and Credit are the reason to open this table, so they
                * stay nowrap and the account name is the column allowed to
                * wrap — otherwise a long name pushes both figures off a 375px
                * screen behind a horizontal scroll. The 160px column hints are
                * relaxed on mobile so the name isn't squeezed to nothing. */}
              <Table className="[&_td]:px-[15px] [&_th]:px-[15px] sm:[&_td]:px-[22px] sm:[&_th]:px-[22px]">
                <TableHeader>
                  <TableRow><TableHead>Account</TableHead><TableHead className="text-right sm:w-40">Debit</TableHead><TableHead className="text-right sm:w-40">Credit</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {tb.rows.length === 0 ? (
                    <TableRow><TableCell colSpan={3} className="py-6 text-center text-[13px] text-muted-foreground">No postings yet. The trial balance fills as invoices, receipts and journal entries are posted.</TableCell></TableRow>
                  ) : tb.rows.map((r) => (
                    <TableRow key={r.code}>
                      <TableCell className="whitespace-normal text-body"><span className="numeric text-muted-foreground">{r.code}</span> {r.name}</TableCell>
                      <TableCell className="numeric whitespace-nowrap text-right text-body">{r.debit ? formatINR(r.debit) : "—"}</TableCell>
                      <TableCell className="numeric whitespace-nowrap text-right text-body">{r.credit ? formatINR(r.credit) : "—"}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="border-t-2 bg-muted/20 font-semibold hover:bg-muted/20">
                    <TableCell className="whitespace-normal text-body">Total {tb.balanced ? "(balanced)" : "(out of balance)"}</TableCell>
                    <TableCell className="numeric whitespace-nowrap text-right text-body">{formatINR(tb.totalDebit)}</TableCell>
                    <TableCell className="numeric whitespace-nowrap text-right text-body">{formatINR(tb.totalCredit)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
          </ListBody>
        </TabsContent>
      </ListCard>
    </Tabs>
  );
}
