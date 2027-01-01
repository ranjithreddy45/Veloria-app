"use client";

// ============================================================
// Finance — Payroll workspace (client), to the owner's design of 1 Jan 2027:
//   • Title with the two create buttons ("Add employee", "New run").
//   • One joined strip: the roster's numbers and the latest run.
//   • Left: one list card with two tabs.
//       Employees    — roster table with a "Find employee" box.
//       Payroll runs — runs table with status pill; each DRAFT can be posted
//                      to the GL as a balanced salary journal (with confirm).
//   • Right: "Salary journal", the latest run's journal and its Post button.
// API: finance-payroll.actions.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import { Users, UserPlus, CalendarPlus, Send, Loader2, Receipt, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Face, ListBody, ListCard, ListSearch, ListTabsList, ListTabsTrigger, ListToolbar, SectionCard } from "@/components/ui/list-card";
import { LOOK_LINK } from "@/lib/ui/workspace-look";
import { MetricStrip } from "@/components/ui/metric-strip";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle } from "@/components/ui/table";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { formatINR } from "@/lib/utils";
import { createEmployee, createPayrollRun, postPayrollRun } from "@/actions/finance-payroll.actions";

interface Employee {
  id: string;
  name: string;
  designation: string | null;
  department: string | null;
  ctcMonthly: number;
  basicPct: number;
  pan: string | null;
  bankLast4: string | null;
  isActive: boolean;
}
interface Run {
  id: string;
  fy: string;
  period: number;
  label: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  journalEntryId: string | null;
  payslipCount: number;
}

const STATUS_HUE: Record<string, Hue> = { DRAFT: "amber", POSTED: "emerald" };
/** "DRAFT" → "Draft". */
const statusWord = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

export function PayrollWorkspace({
  canWrite,
  employees,
  runs,
}: {
  canWrite: boolean;
  employees: Employee[];
  runs: Run[];
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState("employees");
  const [find, setFind] = React.useState("");

  async function run<T>(
    key: string,
    fn: () => Promise<{ success: boolean; error?: string; data?: T }>,
    ok: (d?: T) => string,
    after?: () => void,
  ): Promise<boolean> {
    setBusy(key);
    try {
      const res = await fn();
      if (!res.success) {
        toast.error(res.error);
        return false;
      }
      toast.success(ok(res.data));
      after?.();
      router.refresh();
      return true;
    } finally {
      setBusy(null);
    }
  }

  const active = employees.filter((e) => e.isActive);
  const headcount = active.length;
  const monthlyPayroll = active.reduce((s, e) => s + e.ctcMonthly, 0);
  const avgCtc = headcount > 0 ? Math.round(monthlyPayroll / headcount) : 0;

  // The runs arrive newest period first: the first one is the latest.
  const latest = runs[0] ?? null;
  const postLatest = latest
    ? () => run(`post-${latest.id}`, () => postPayrollRun(latest.id), (d) => `Posted to ledger: ${d?.entryNo ?? "JE"}.`)
    : null;

  const needle = find.trim().toLowerCase();
  const shownEmployees = needle
    ? employees.filter((e) => [e.name, e.designation, e.department].some((v) => v?.toLowerCase().includes(needle)))
    : employees;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payroll"
        description="Review the salaried roster, run the month's payroll and post the run to the ledger."
        actions={
          canWrite ? (
            <>
              <AddEmployeeDialog
                busy={busy === "add-emp"}
                onSubmit={(d, close) =>
                  run("add-emp", () => createEmployee(d), () => "Employee added.", close)
                }
              />
              <NewRunDialog
                busy={busy === "new-run"}
                onSubmit={(d, close) =>
                  run("new-run", () => createPayrollRun(d), () => "Payroll run created (DRAFT).", close)
                }
              />
            </>
          ) : undefined
        }
      />

      {/* The roster and the latest run in one line (the owner's design). */}
      <MetricStrip>
        <StatTile label="Headcount" value={headcount} sub="Active employees" />
        <StatTile label="Monthly payroll" value={formatINR(monthlyPayroll)} sub="Sum of active CTC" />
        <StatTile label="Average CTC" value={formatINR(avgCtc)} sub="Per active employee / month" />
        <StatTile
          label="Latest run"
          value={latest ? formatINR(latest.totalNet) : "—"}
          sub={latest ? `${latest.label} · net pay · ${statusWord(latest.status)}` : "No run yet"}
        />
      </MetricStrip>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:items-start">
      {/* One list card: the roster and the runs are its tabs. */}
      <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-0">
        <ListCard>
        <ListTabsList aria-label="Sections">
          <ListTabsTrigger value="employees" count={employees.length}>Employees</ListTabsTrigger>
          <ListTabsTrigger value="runs" count={runs.length}>Payroll runs</ListTabsTrigger>
        </ListTabsList>

        {/* ---------------- Employees ---------------- */}
        <TabsContent value="employees">
          {employees.length > 0 && (
            <ListToolbar>
              <ListSearch placeholder="Find employee" value={find} onChange={(e) => setFind(e.target.value)} />
            </ListToolbar>
          )}
          <ListBody>
            {employees.length === 0 ? (
              <EmptyState
                icon={<Users className="size-5" />}
                title="No employees yet"
                description={canWrite ? "Use Add employee above to put your salaried staff on the roster, then run payroll." : "Ask Finance to add the salaried staff to the roster."}
              />
            ) : shownEmployees.length === 0 ? (
              <EmptyState
                icon={<Users className="size-5" />}
                title="No employee matches"
                description={`Nobody on the roster matches "${find.trim()}". Check the spelling or clear the box.`}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="text-right">Monthly CTC</TableHead>
                    <TableHead className="text-right">Basic %</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownEmployees.map((e) => (
                    <TableRow key={e.id}>
                      {/* Designation and department sit under the name (they were two columns). */}
                      <TableCell>
                        <RowTitle lead={<Face name={e.name} />} sub={[e.designation, e.department].filter(Boolean).join(" · ") || "No designation yet"}>
                          {e.name}
                        </RowTitle>
                      </TableCell>
                      <TableCell className="text-right numeric"><b>{formatINR(e.ctcMonthly)}</b></TableCell>
                      <TableCell className="text-right numeric">{e.basicPct}%</TableCell>
                      <TableCell>
                        <StatusPill label={e.isActive ? "Active" : "Inactive"} hue={e.isActive ? "emerald" : "slate"} size="xs" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </ListBody>
        </TabsContent>

        {/* ---------------- Payroll runs ---------------- */}
        <TabsContent value="runs">
          <ListBody>
            {runs.length === 0 ? (
              <EmptyState
                icon={<Receipt className="size-5" />}
                title="No payroll runs yet"
                description={canWrite ? "Use New run above to compute salaries for the active roster, then post it to the ledger." : "A run shows here once Finance creates it."}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">Deductions</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <RowTitle sub={`${r.fy} · P${r.period} · ${r.payslipCount} payslip${r.payslipCount === 1 ? "" : "s"}`}>{r.label}</RowTitle>
                      </TableCell>
                      <TableCell className="text-right numeric">{formatINR(r.totalGross)}</TableCell>
                      <TableCell className="text-right numeric">{formatINR(r.totalDeductions)}</TableCell>
                      <TableCell className="text-right numeric"><b>{formatINR(r.totalNet)}</b></TableCell>
                      <TableCell>
                        <StatusPill label={statusWord(r.status)} hue={STATUS_HUE[r.status] ?? "slate"} size="xs" />
                      </TableCell>
                      <TableCell className="text-right">
                        {r.status === "DRAFT" && canWrite ? (
                          <PostRunButton
                            run={r}
                            busy={busy === `post-${r.id}`}
                            onPost={() =>
                              run(
                                `post-${r.id}`,
                                () => postPayrollRun(r.id),
                                (d) => `Posted to ledger: ${d?.entryNo ?? "JE"}.`,
                              )
                            }
                          />
                        ) : r.journalEntryId ? (
                          <span className="text-meta text-muted-foreground">Posted</span>
                        ) : (
                          <span className="text-meta text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </ListBody>
        </TabsContent>
        </ListCard>
      </Tabs>

      {/* The latest run's journal: the same three figures the Post dialog names. */}
      <SectionCard
        title="Salary journal"
        description={latest ? `${latest.label} · ${latest.payslipCount} payslip${latest.payslipCount === 1 ? "" : "s"}` : undefined}
        action={latest ? <StatusPill label={statusWord(latest.status)} hue={STATUS_HUE[latest.status] ?? "slate"} size="xs" /> : undefined}
      >
        {latest && postLatest ? (
          <>
            <dl className="divide-y divide-[color:var(--look-rule,var(--border))] border-t border-[color:var(--look-rule,var(--border))]">
              <JournalLine account="Salaries expense" side="Debit" amount={latest.totalGross} />
              <JournalLine account="Salaries payable (net pay)" side="Credit" amount={latest.totalNet} />
              <JournalLine account="PF, ESI, PT and TDS payable" side="Credit" amount={latest.totalDeductions} />
            </dl>
            <p className="mt-3 text-[12.5px] leading-snug text-muted-foreground">
              {latest.status === "DRAFT"
                ? canWrite
                  ? "Check the figures, then post. Posting writes this journal to the ledger and cannot be undone."
                  : "Not in the ledger yet. Finance posts the run."
                : "This journal is in the ledger."}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
              {latest.status === "DRAFT" && canWrite && (
                <PostRunButton main run={latest} busy={busy === `post-${latest.id}`} onPost={postLatest} />
              )}
              <Link href="/finance" className={LOOK_LINK}>
                General ledger <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </>
        ) : (
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {canWrite
              ? "No payroll run yet. Use New run to compute the month's salaries; its journal shows here, ready to post."
              : "No payroll run yet. Its journal shows here once Finance creates a run."}
          </p>
        )}
      </SectionCard>
      </div>
    </div>
  );
}

/** One line of the salary journal: the account and its side on the left, the amount on the right. */
function JournalLine({ account, side, amount }: { account: string; side: "Debit" | "Credit"; amount: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-3 text-[13px]">
      <dt className="min-w-0 text-[color:var(--look-cell,var(--foreground))]">
        {account} <span className="text-muted-foreground">· {side}</span>
      </dt>
      <dd className="shrink-0 font-[645] tabular-nums text-foreground">{formatINR(amount)}</dd>
    </div>
  );
}

// ------------------------------------------------------------
// Add employee dialog
// ------------------------------------------------------------
function AddEmployeeDialog({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (
    d: { name: string; designation?: string; department?: string; ctcMonthly: number; basicPct?: number; pan?: string; bankLast4?: string },
    close: () => void,
  ) => Promise<boolean>;
}) {
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [designation, setDesignation] = React.useState("");
  const [department, setDepartment] = React.useState("");
  const [ctc, setCtc] = React.useState("");
  const [basicPct, setBasicPct] = React.useState("50");
  const [pan, setPan] = React.useState("");
  const [bankLast4, setBankLast4] = React.useState("");

  function reset() {
    setName("");
    setDesignation("");
    setDepartment("");
    setCtc("");
    setBasicPct("50");
    setPan("");
    setBankLast4("");
  }

  async function submit() {
    const ctcMonthly = Number(ctc);
    if (!name.trim()) return toast.error("Name is required.");
    if (!Number.isFinite(ctcMonthly) || ctcMonthly <= 0) return toast.error("Enter a valid monthly CTC.");
    await onSubmit(
      {
        name,
        designation: designation || undefined,
        department: department || undefined,
        ctcMonthly,
        basicPct: basicPct ? Number(basicPct) : undefined,
        pan: pan || undefined,
        bankLast4: bankLast4 || undefined,
      },
      () => {
        reset();
        setOpen(false);
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <UserPlus className="size-4" /> Add employee
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add employee</DialogTitle>
          <DialogDescription>Salaried staff included in monthly payroll runs.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="emp-name">Name</Label>
            <Input id="emp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Asha Menon" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-desig">Designation</Label>
              <Input id="emp-desig" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Event manager" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-dept">Department</Label>
              <Input id="emp-dept" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Operations" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-ctc">Monthly CTC (₹)</Label>
              <Input id="emp-ctc" type="number" inputMode="decimal" value={ctc} onChange={(e) => setCtc(e.target.value)} placeholder="60000" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-basic">Basic %</Label>
              <Input id="emp-basic" type="number" inputMode="numeric" value={basicPct} onChange={(e) => setBasicPct(e.target.value)} placeholder="50" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-pan">PAN</Label>
              <Input id="emp-pan" value={pan} onChange={(e) => setPan(e.target.value)} placeholder="ABCDE1234F" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-bank">Bank (last 4)</Label>
              <Input id="emp-bank" value={bankLast4} onChange={(e) => setBankLast4(e.target.value)} placeholder="4321" maxLength={4} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} Add employee
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------
// New run dialog
// ------------------------------------------------------------
function NewRunDialog({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (d: { fy: string; period: number; label: string }, close: () => void) => Promise<boolean>;
}) {
  const [open, setOpen] = React.useState(false);
  const [fy, setFy] = React.useState("");
  const [period, setPeriod] = React.useState("");
  const [label, setLabel] = React.useState("");

  function reset() {
    setFy("");
    setPeriod("");
    setLabel("");
  }

  async function submit() {
    const p = Number(period);
    if (!fy.trim()) return toast.error("Financial year is required (e.g. 2026-27).");
    if (!Number.isFinite(p) || p < 1 || p > 12) return toast.error("Period must be 1–12 (Apr=1).");
    if (!label.trim()) return toast.error("Label is required (e.g. Apr 2026).");
    await onSubmit({ fy: fy.trim(), period: p, label: label.trim() }, () => {
      reset();
      setOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <CalendarPlus className="size-4" /> New run
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New payroll run</DialogTitle>
          <DialogDescription>
            Computes gross, PF, ESI, PT and net for every active employee. The run is saved as a DRAFT — post it to the ledger when ready.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="run-fy">Financial year</Label>
              <Input id="run-fy" value={fy} onChange={(e) => setFy(e.target.value)} placeholder="2026-27" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="run-period">Period (Apr=1)</Label>
              <Input id="run-period" type="number" inputMode="numeric" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="1" min={1} max={12} />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="run-label">Label</Label>
            <Input id="run-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Apr 2026" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} Create run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------
// Post-to-ledger button (with confirm)
// ------------------------------------------------------------
function PostRunButton({
  run,
  busy,
  onPost,
  main = false,
}: {
  run: Run;
  busy: boolean;
  onPost: () => Promise<boolean>;
  /** The wine main button (the Salary journal card); left out, the small outlined one of a table row. */
  main?: boolean;
}) {
  const [open, setOpen] = React.useState(false);

  async function confirm() {
    const ok = await onPost();
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {main ? (
          <Button className="h-10 px-4">
            <Send className="size-4" /> Post to ledger
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="max-sm:h-10">
            <Send className="size-4" /> Post to ledger
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Post {run.label} to the ledger?</DialogTitle>
          <DialogDescription>
            This posts a balanced salary journal entry: salaries expense {formatINR(run.totalGross)} debited; net pay {formatINR(run.totalNet)} and statutory deductions {formatINR(run.totalDeductions)} credited. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} Post to ledger
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
