"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Plus, Loader2, Trash2, PiggyBank,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle,
} from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { SectionCard } from "@/components/ui/list-card";
import { Donut } from "@/components/ui/donut";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { formatINR, cn } from "@/lib/utils";
import { createBudget, addBudgetLine, deleteBudgetLine } from "@/actions/finance-budget.actions";
import { CARD_LOOK, HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

interface BudgetSummary { id: string; fy: string; name: string; status: string; lineCount: number; total: number }
interface BudgetLine { id: string; accountCode: string; period: number; amount: number }
interface AccountOption { code: string; name: string; type: string }
interface VarianceRow {
  accountCode: string; accountName: string; type: string;
  budget: number; actual: number; variance: number; pct: number;
}
interface Variance {
  rows: VarianceRow[];
  totals: { budget: number; actual: number; variance: number; pct: number };
}

const PERIOD_LABELS = [
  "Annual", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar",
];

// Favorable: income above plan, or expense below plan.
function isFavorable(type: string, variance: number): boolean {
  if (variance === 0) return true;
  return type === "INCOME" ? variance > 0 : variance < 0;
}

export function BudgetsWorkspace({
  canManage, budgets, activeId, activeLines, accounts, variance,
}: {
  canManage: boolean;
  budgets: BudgetSummary[];
  activeId: string | null;
  activeLines: BudgetLine[];
  accounts: AccountOption[];
  variance: Variance;
}) {
  const router = useRouter();
  const active = budgets.find((b) => b.id === activeId) ?? null;
  const accountName = React.useMemo(
    () => new Map(accounts.map((a) => [a.code, a.name])),
    [accounts],
  );

  const header = (
    <PageHeader
      className={HEAD_BUTTONS}
      title="Budgets"
      help={<PageHelp id="budget" />}
      description="Compare account budgets to actual spending and remaining headroom."
      actions={
        <>
          {/* The design's "Reports" link: budget vs actual sits beside the finance reports. */}
          <Button variant="outline" asChild>
            <Link href="/finance/reports">Reports</Link>
          </Button>
          {canManage && <NewBudgetDialog onDone={() => router.refresh()} />}
        </>
      }
    />
  );

  if (budgets.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <Card className={CARD_LOOK}>
          <EmptyState
            icon={<PiggyBank className="size-5" />}
            title="No budgets yet"
            description={canManage ? "Create a budget for a financial year, then add lines per account." : "Ask a finance admin to create a budget."}
            action={canManage ? <NewBudgetDialog onDone={() => router.refresh()} /> : undefined}
          />
        </Card>
      </div>
    );
  }

  const { totals } = variance;
  const pctUsed = Math.round(totals.pct);
  const totalFavorable = isFavorable("EXPENSE", totals.variance) ? totals.variance <= 0 : false;

  return (
    <div className="space-y-6">
      {header}

      {/* The chosen budget in one line (the owner's design). */}
      <MetricStrip>
        <StatTile label="Total budgeted" value={formatINR(totals.budget)} sub={active ? `${active.lineCount} ${active.lineCount === 1 ? "line" : "lines"} · FY ${active.fy}` : "No budget chosen"} />
        <StatTile label="Total actual" value={formatINR(totals.actual)} sub="Posted in the ledger" />
        <StatTile
          label="Variance"
          value={<span className={cn(totalFavorable ? "text-success" : "text-destructive")}>{totals.variance > 0 ? "+" : ""}{formatINR(totals.variance)}</span>}
          sub={totalFavorable ? "On or under plan" : "Over plan"}
        />
        <StatTile label="% used" value={`${pctUsed}%`} sub="Actual against budget" pct={Math.max(0, Math.min(100, pctUsed))} />
      </MetricStrip>

      {/* Budget vs actual: the budget is chosen in the card's heading. */}
      <SectionCard
        title="Budget vs actual"
        flush
        action={
          <>
            {/* The select goes fluid on a phone and keeps its width from sm: up. */}
            <Select
              value={activeId ?? undefined}
              onValueChange={(v) => router.push(`/finance/budgets?budget=${v}`)}
            >
              <SelectTrigger aria-label="Budget" className="h-10 w-full min-w-0 flex-1 sm:w-[260px] sm:flex-none">
                <SelectValue placeholder="Select a budget" />
              </SelectTrigger>
              <SelectContent>
                {budgets.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} · FY {b.fy}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {active && (
              <StatusPill
                label={active.status === "ACTIVE" ? "Active" : "Archived"}
                hue={active.status === "ACTIVE" ? "emerald" : "neutral"}
                size="xs"
              />
            )}
            {canManage && active && (
              <AddLineDialog budgetId={active.id} accounts={accounts} onDone={() => router.refresh()} />
            )}
          </>
        }
      >
        {variance.rows.length === 0 ? (
          <EmptyState
            icon={<Plus className="size-5" />}
            title="No budget lines yet"
            description={canManage ? "Add a line to plan a figure for an account." : "This budget has no lines."}
            action={canManage && active ? <AddLineDialog budgetId={active.id} accounts={accounts} onDone={() => router.refresh()} /> : undefined}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead className="text-right">Budget</TableHead>
                <TableHead className="text-right">Actual</TableHead>
                <TableHead className="text-right">Variance</TableHead>
                <TableHead className="w-[140px]">Used</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {variance.rows.map((r) => {
                const fav = isFavorable(r.type, r.variance);
                const barPct = Math.max(0, Math.min(100, Math.round(r.pct)));
                return (
                  <TableRow key={r.accountCode}>
                    {/* The account's code and kind sit under its name (they were beside it). */}
                    <TableCell>
                      <RowTitle sub={`${r.accountCode} · ${r.type === "INCOME" ? "Income" : "Expense"}`}>
                        {r.accountName || r.accountCode}
                      </RowTitle>
                    </TableCell>
                    <TableCell className="text-right numeric"><b>{formatINR(r.budget)}</b></TableCell>
                    <TableCell className="text-right numeric">{formatINR(r.actual)}</TableCell>
                    <TableCell className={cn("text-right numeric font-medium", fav ? "text-success" : "text-destructive")}>
                      {r.variance > 0 ? "+" : ""}{formatINR(r.variance)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <span
                            aria-hidden
                            className={cn("block h-full rounded-full", fav ? "bg-success" : "bg-destructive")}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                        <span className="w-9 shrink-0 text-right text-meta numeric text-muted-foreground">{barPct}%</span>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
            {/* The total row takes the cells' own padding, so it lines up with the columns. */}
            <tfoot>
              <TableRow className="border-b-0 border-t font-semibold text-foreground hover:bg-transparent">
                <TableCell>Total</TableCell>
                <TableCell className="text-right numeric">{formatINR(totals.budget)}</TableCell>
                <TableCell className="text-right numeric">{formatINR(totals.actual)}</TableCell>
                <TableCell className={cn("text-right numeric", totalFavorable ? "text-success" : "text-destructive")}>
                  {totals.variance > 0 ? "+" : ""}{formatINR(totals.variance)}
                </TableCell>
                <TableCell>
                  <Donut value={Math.max(0, Math.min(100, pctUsed))} size={36} thickness={4} />
                </TableCell>
              </TableRow>
            </tfoot>
          </Table>
        )}
      </SectionCard>

      {/* Budget lines (with delete) */}
      {canManage && activeLines.length > 0 && (
        <SectionCard title="Budget lines" description="Every planned figure in this budget. Remove a line to take it out of the plan." flush>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {activeLines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    {accountName.get(l.accountCode) ? (
                      <RowTitle sub={l.accountCode}>{accountName.get(l.accountCode)}</RowTitle>
                    ) : (
                      <b className="numeric">{l.accountCode}</b>
                    )}
                  </TableCell>
                  <TableCell>{PERIOD_LABELS[l.period] ?? `P${l.period}`}</TableCell>
                  <TableCell className="text-right numeric"><b>{formatINR(l.amount)}</b></TableCell>
                  <TableCell className="text-right">
                    <DeleteLineButton id={l.id} onDone={() => router.refresh()} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// New budget dialog
// ------------------------------------------------------------
function NewBudgetDialog({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [fy, setFy] = React.useState("");
  const [name, setName] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  function submit() {
    startTransition(async () => {
      const res = await createBudget({ fy, name });
      if (res.success) {
        toast.success("Budget created.");
        setOpen(false);
        setFy(""); setName("");
        onDone();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="gap-1.5"><Plus className="size-4" /> New budget</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New budget</DialogTitle>
          <DialogDescription>Create a budget for a financial year. Add account lines after.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="budget-fy">Financial year</Label>
            <Input id="budget-fy" placeholder="2026-27" value={fy} onChange={(e) => setFy(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="budget-name">Name</Label>
            <Input id="budget-name" placeholder="Operating budget" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !fy.trim() || !name.trim()}>
            {pending && <Loader2 className="size-4 animate-spin" />} Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------
// Add line dialog
// ------------------------------------------------------------
function AddLineDialog({ budgetId, accounts, onDone }: { budgetId: string; accounts: AccountOption[]; onDone: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [accountCode, setAccountCode] = React.useState("");
  const [period, setPeriod] = React.useState("0");
  const [amount, setAmount] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  function submit() {
    startTransition(async () => {
      const res = await addBudgetLine({
        budgetId,
        accountCode,
        period: Number(period),
        amount: Number(amount),
      });
      if (res.success) {
        toast.success("Line added.");
        setOpen(false);
        setAccountCode(""); setPeriod("0"); setAmount("");
        onDone();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-10 gap-1.5"><Plus className="size-4" /> Add line</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add budget line</DialogTitle>
          <DialogDescription>Plan an amount for an account and period.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Account</Label>
            <Select value={accountCode} onValueChange={setAccountCode}>
              <SelectTrigger><SelectValue placeholder="Select an account" /></SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.code} value={a.code}>
                    <span className="numeric text-detail text-muted-foreground">{a.code}</span> {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Period</Label>
              <Select value={period} onValueChange={setPeriod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PERIOD_LABELS.map((lbl, i) => (
                    <SelectItem key={i} value={String(i)}>{lbl}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="line-amount">Amount (₹)</Label>
              <Input id="line-amount" type="number" min="0" step="0.01" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !accountCode || !amount || Number(amount) <= 0}>
            {pending && <Loader2 className="size-4 animate-spin" />} Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------
// Delete line
// ------------------------------------------------------------
function DeleteLineButton({ id, onDone }: { id: string; onDone: () => void }) {
  const [pending, startTransition] = React.useTransition();
  function remove() {
    startTransition(async () => {
      const res = await deleteBudgetLine(id);
      if (res.success) {
        toast.success("Line removed.");
        onDone();
      } else {
        toast.error(res.error);
      }
    });
  }
  return (
    <Button variant="ghost" size="icon" className="size-9 text-muted-foreground hover:text-destructive max-sm:size-10" onClick={remove} disabled={pending} aria-label="Delete line" title="Delete line">
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
    </Button>
  );
}
