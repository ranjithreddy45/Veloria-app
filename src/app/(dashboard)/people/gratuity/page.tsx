import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Coins, BadgeCheck, Users, BadgeIndianRupee } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { Badge } from "@/components/ui/badge";
import { RowTitle, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Face, SectionCard } from "@/components/ui/list-card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { getGratuityLedger } from "@/actions/hr-gratuity.actions";
import {
  formatInr,
  EMP_STATUS_HUE,
} from "@/app/(dashboard)/people/gratuity/_lib/gratuity-types";
import { GratuityNav } from "./_components/gratuity-nav";

export const metadata: Metadata = { title: "Gratuity Ledger" };

/** "2026-03-18" as "18 Mar 2026", the way the Directory shows a joining date. */
function formatJoined(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  // UTC: the value is a calendar date, so it must never shift a day.
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).format(d);
}

/** "ON_LEAVE" as "On leave". */
function statusWords(status: string): string {
  const words = status.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default async function GratuityLedgerPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  // Self-guard: gratuity payout figures are compensation data → hr:payroll.
  if (!hasPermission(session?.user?.role ?? "", "hr:payroll")) redirect("/people");

  const rows = await getGratuityLedger();

  const eligible = rows.filter((r) => r.eligible);
  // Payable total counts only employees who are eligible AND have a salary
  // structure (projectedPayout != null). No-structure employees are excluded.
  const payableRows = eligible.filter((r) => r.projectedPayout != null);
  const totalPayable = payableRows.reduce((s, r) => s + (r.projectedPayout ?? 0), 0);
  const noStructureCount = rows.filter((r) => r.projectedPayout == null).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gratuity"
        description="Check eligibility and estimated payout using completed service years: 15/26 × last basic × completed years, payable from 5 years of service."
      >
        <GratuityNav />
      </PageHeader>

      <MetricStrip>
        <StatTile label="Employees" value={rows.length} accent="indigo" icon={<Users />} sub="On the service ledger" />
        <StatTile
          label="Eligible (5y+)"
          value={eligible.length}
          accent="emerald"
          icon={<BadgeCheck />}
          sub="At or above the legal minimum"
        />
        <StatTile
          label="Total payable today"
          value={formatInr(totalPayable)}
          accent="amber"
          icon={<BadgeIndianRupee />}
          sub={`${payableRows.length} eligible with a salary structure`}
        />
        <StatTile
          label="No salary structure"
          value={noStructureCount}
          accent={noStructureCount > 0 ? "rose" : "teal"}
          icon={<Coins />}
          sub="Left out of the payable total"
        />
      </MetricStrip>

      <SectionCard
        title="Service ledger"
        description="The payout is what would be owed if the employee left today. People with no current salary structure show a dash and are left out of the total."
        flush
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<Coins />}
            title="No employees yet"
            description="Add people in the Directory. Their gratuity projection then shows here."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead className="text-right">Years</TableHead>
                <TableHead>Eligibility</TableHead>
                <TableHead className="text-right">Last basic</TableHead>
                <TableHead className="text-right">Projected payout</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.name} seed={r.empCode} />} sub={<span className="numeric">{r.empCode}</span>}>{r.name}</RowTitle>
                  </TableCell>
                  <TableCell>
                    <StatusPill
                      label={statusWords(r.status)}
                      hue={EMP_STATUS_HUE[r.status] ?? "slate"}
                    />
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatJoined(r.doj)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.yearsOfService.toFixed(2)}</TableCell>
                  <TableCell>
                    {r.eligible ? (
                      <Badge variant="teal" dot>Eligible</Badge>
                    ) : (
                      <Badge variant="grey" dot>Below 5 yrs</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.lastBasic == null ? "—" : formatInr(r.lastBasic)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.projectedPayout == null ? "—" : <b>{formatInr(r.projectedPayout)}</b>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={6} className="font-semibold">
                  Total payable (eligible, with a salary structure)
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatInr(totalPayable)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}
