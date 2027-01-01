import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { listEntitiesWithConfig } from "@/actions/hr-statutory-config.actions";
import { StatutoryConfigForm } from "./_components/statutory-config-form";
import { LookBanner } from "../../_components/look-banner";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Statutory configuration" };

export default async function StatutoryConfigPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:payroll")) redirect("/people");

  const canEdit = hasPermission(role, "hr:admin");
  const entities = await listEntitiesWithConfig();
  const configured = entities.filter((e) => e.configured).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Statutory Config"
        description="Configure contribution rules separately for each legal entity: PF, ESI, Professional Tax, LWF and gratuity."
      >
        <Link href="/people/payroll" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> Payroll runs
        </Link>
      </PageHeader>
      {entities.length > 0 && (
        <LookBanner
          tone={configured === entities.length ? "green" : "amber"}
          title={`${configured} of ${entities.length} ${entities.length === 1 ? "legal entity has" : "legal entities have"} saved rules`}
          href="/people/payroll/registers"
          linkLabel="Statutory Registers"
        >
          These values drive the statutory part of every payslip. A change applies from the next payroll run;
          payslips already finalised are not worked out again.
          {configured < entities.length ? " An entity without saved rules is paid on the built-in defaults." : ""}
        </LookBanner>
      )}
      <StatutoryConfigForm entities={entities} canEdit={canEdit} />
    </div>
  );
}
