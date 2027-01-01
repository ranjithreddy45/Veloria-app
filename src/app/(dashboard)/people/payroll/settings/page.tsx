import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { listPayComponents } from "@/actions/hr-payroll-config.actions";
import { PayComponentActions, PayComponentsAdmin } from "./_components/pay-components-admin";
import { LookBanner } from "../../_components/look-banner";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Payroll Settings" };

export default async function PayrollSettingsPage() {
  if (!FEATURES.hrPayroll) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:payroll")) redirect("/people");

  const components = await listPayComponents();
  const active = components.filter((c) => c.active).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pay Components"
        description="Manage earning and deduction components available to salary structures."
      >
        <Link href="/people" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> All people
        </Link>
        <PayComponentActions />
      </PageHeader>
      {components.length > 0 && (
        <LookBanner
          title={`${active} active`}
          href="/people/compensation"
          linkLabel="Compensation"
        >
          Active components can be used when a salary structure is built or revised.
        </LookBanner>
      )}
      <PayComponentsAdmin components={components} />
    </div>
  );
}
