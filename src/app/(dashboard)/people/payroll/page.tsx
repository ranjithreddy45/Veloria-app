import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { listPayrollRuns } from "@/actions/hr-payroll-run.actions";
import { NewRunButton } from "./_components/new-run-button";
import { MetricStrip } from "@/components/ui/metric-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { PayrollSteps, type PayrollStep } from "./_components/payroll-steps";

export const metadata: Metadata = { title: "Payroll" };

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

const STATUS_HUE: Record<string, Hue> = { DRAFT: "amber", LOCKED: "indigo", PAID: "emerald" };

export default async function PayrollPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:payroll")) redirect("/people");

  const runs = await listPayrollRuns();

  const paidRuns = runs.filter((r) => r.status === "PAID");
  const lastNet = paidRuns[0] ? Number(paidRuns[0].totalNet) : 0;
  const draftCount = runs.filter((r) => r.status === "DRAFT").length;

  // The newest month among the runs (a financial year runs April to March, so
  // January belongs to the year after the FY's first year). The step line
  // shows where that run stands; every fact comes from the run itself.
  const when = (r: { fy: string; month: number }) => (Number(r.fy.slice(0, 4)) + (r.month >= 4 ? 0 : 1)) * 12 + r.month;
  const latest = runs.reduce<(typeof runs)[number] | null>((best, r) => (!best || when(r) > when(best) ? r : best), null);
  const step: PayrollStep =
    !latest ? "attendance"
    : latest.status === "PAID" ? "paid"
    : latest.status === "LOCKED" ? "disburse"
    : latest.headcount > 0 ? "review" : "compute";
  const done: PayrollStep[] =
    step === "paid" ? ["compute", "review", "lock", "disburse"]
    : step === "disburse" ? ["compute", "review", "lock"]
    : step === "review" ? ["compute"] : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payroll Runs"
        description="Compute the register, review payslips, then lock the month and mark it paid."
      >
        <NewRunButton />
      </PageHeader>

      <PayrollSteps current={step} done={done} />

      <MetricStrip>
        <StatTile label="Payroll runs" value={runs.length} sub={latest ? `Latest: ${latest.label}` : "None yet"} />
        <StatTile label="Drafts open" value={draftCount} sub="Waiting to be computed or locked" />
        <StatTile
          label="Latest run"
          value={latest ? inr(Number(latest.totalNet)) : "—"}
          sub={latest ? `${latest.headcount} ${latest.headcount === 1 ? "employee" : "employees"} · net payable` : "Start one with New run"}
          href={latest ? `/people/payroll/${latest.id}` : undefined}
        />
        <StatTile label="Last paid net" value={inr(lastNet)} sub={paidRuns[0]?.label ?? "No run paid yet"} />
      </MetricStrip>

      <SectionCard
        title="Monthly runs"
        description="Latest first. Open a run to compute payslips, lock it and mark it paid."
        flush
      >
        {runs.length === 0 ? (
          <EmptyState
            icon={<Wallet />}
            title="No payroll runs yet"
            description="Finalise the month’s attendance sheet, then start the first run with New run."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Run</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Net payable</TableHead>
                <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle
                      href={`/people/payroll/${r.id}`}
                      sub={`FY ${r.fy} · ${r.headcount} ${r.headcount === 1 ? "employee" : "employees"}`}
                    >
                      {r.label}
                    </RowTitle>
                  </TableCell>
                  <TableCell><StatusPill label={r.status} hue={STATUS_HUE[r.status] ?? "slate"} size="xs" /></TableCell>
                  <TableCell className="text-right tabular-nums"><b>{inr(Number(r.totalNet))}</b></TableCell>
                  <TableRowChevron href={`/people/payroll/${r.id}`} label={`Open ${r.label}`} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}
