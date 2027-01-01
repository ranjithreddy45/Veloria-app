import type { Metadata } from "next";
import { redirect, notFound } from "next/navigation";
import { Users, Receipt, Landmark, CalendarCheck, Clock } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";

export const metadata: Metadata = { title: "HR Reports" };

// ============================================================
// HR Reports hub — links the read-only report groups. Each group self-guards on
// its own permission (employee/leave/attendance = hr:read; salary/statutory =
// hr:payroll), so a card may lead to a redirect for a viewer who lacks the
// deeper permission — that's intentional defence-in-depth, not a bug.
// ============================================================

const GROUPS = [
  { href: "/people/reports/employee", title: "Employee", desc: "Master, DOB, DOJ, exits, reporting authority, classification.", icon: Users, tone: "purple" },
  { href: "/people/reports/salary", title: "Salary", desc: "Salary sheets, bank statement, CTC sheet, summary.", icon: Receipt, tone: "teal" },
  { href: "/people/reports/statutory", title: "Statutory registers", desc: "PF / ESI / PT reconciliation registers (not filed returns).", icon: Landmark, tone: "teal" },
  { href: "/people/reports/leave", title: "Leave", desc: "Balance, availed, allotment, lapsed, summary.", icon: CalendarCheck, tone: "blue" },
  { href: "/people/reports/attendance", title: "Time office", desc: "Monthly summary, exceptions, absent, punch report.", icon: Clock, tone: "gold" },
] as const;

export default async function HrReportsHubPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:read")) redirect("/people");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Open and export employee, salary, statutory and attendance registers."
      />
      <SectionCard
        title="Reports"
        description="Each group opens its own registers. They are read-only and can be exported."
        flush
      >
        <div className="border-t border-[color:var(--look-rule,var(--border))]">
          {GROUPS.map((g) => {
            const Icon = g.icon;
            return (
              <ListRow
                key={g.href}
                href={g.href}
                mark="chevron"
                lead={<IconTile tone={g.tone}><Icon /></IconTile>}
                title={g.title}
                sub={g.desc}
              />
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
}
