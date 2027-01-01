import type { Metadata } from "next";
import { IndianRupee } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { listRecruitmentCosts } from "@/actions/hr-ops-reports.actions";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { COST_KIND_LABEL, type CostKind } from "@/lib/hr-ops/reports";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { RecordCostForm, ReverseCostButton } from "./costs-form";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Hiring costs" };

// ============================================================
// Recruitment costs (spec 10.2, cost per hire; D157): agency fees, job boards,
// referral bonuses and the like — never salaries or offers. Append-only: a
// mistake is corrected by a reversing row, and both stay. Management and the
// HR head record; auditors read. Views are logged.
// ============================================================

const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function RecruitmentCostsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  if (!(await isHrOpsFlagOn("reports"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Hiring costs" />
        <EmptyState icon={<IndianRupee className="size-6" />} title="Reports are switched off" description="Management turns them on in HR settings." />
      </div>
    );
  }
  const sp = await searchParams;
  const res = await listRecruitmentCosts();
  if (!res.success) return <div className="space-y-6"><PageHeader title="Hiring costs" /><EmptyState tone="warning" title="Couldn't open hiring costs" description={res.error} /></div>;
  const { rows, companies, requisitions } = res.data;
  const recordable = companies.filter((c) => c.canRecord);
  const reqLabel = new Map(requisitions.map((r) => [r.id, r.label]));
  const coLabel = new Map(companies.map((c) => [c.id, c.label]));
  const net = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <div className="space-y-6">
      <PageHeader title="Hiring costs" description="What hiring cost, for cost per hire. Never salaries or offers. A mistake is reversed, not edited; both rows stay." />
      {recordable.length > 0 && <RecordCostForm companies={recordable} requisitions={requisitions} today={istDayKey(new Date())} />}
      {rows.length === 0 ? (
        <EmptyState icon={<IndianRupee className="size-6" />} title="No costs recorded" description="Cost per hire shows “—” until costs are recorded." />
      ) : (
        <div className={`overflow-x-auto ${LOOK_CARD}`}>
          <table className="w-full min-w-[820px] text-body">
            <caption className="px-3 pt-3 text-left text-copy font-medium">Latest 300 · net ₹{inr.format(net)}</caption>
            <thead className="border-b border-border bg-muted/30 text-left text-[12px] text-muted-foreground [&_th]:font-semibold">
              <tr>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Company</th>
                <th className="px-3 py-2 font-medium">Position</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 text-right font-medium">Amount (₹)</th>
                <th className="px-3 py-2 font-medium">Note</th>
                <th className="px-3 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} id={r.id} className={`border-b align-top last:border-0 ${sp.id === r.id ? "bg-primary/5" : ""}`}>
                  <td className="px-3 py-2">{r.incurredOn}</td>
                  <td className="px-3 py-2">{coLabel.get(r.legalEntityId) ?? "—"}</td>
                  <td className="px-3 py-2">{r.requisitionId ? (reqLabel.get(r.requisitionId) ?? "Position") : "—"}</td>
                  <td className="px-3 py-2">{COST_KIND_LABEL[r.kind as CostKind] ?? r.kind}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr.format(r.amount)}</td>
                  <td className="px-3 py-2">{r.note}{r.reversesId ? <span className="text-meta text-muted-foreground"> · reverses an earlier cost</span> : r.reversed ? <span className="text-meta text-muted-foreground"> · reversed</span> : null}</td>
                  <td className="px-3 py-2">{r.canReverse && <ReverseCostButton id={r.id} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
