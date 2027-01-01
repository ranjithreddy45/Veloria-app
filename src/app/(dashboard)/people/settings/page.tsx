import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getCustomFieldDefs, listOrgConfig } from "@/actions/hr-config.actions";
import { CustomFieldsAdmin, type FieldDef } from "./_components/custom-fields-admin";
import { OrgConfigAdmin, type OrgConfigData } from "./_components/org-config-admin";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "People Settings" };

export default async function PeopleSettingsPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people");

  const defs = (await getCustomFieldDefs(false)) as unknown as FieldDef[];
  const orgConfig = (await listOrgConfig()) as unknown as OrgConfigData;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage entities, departments, designations and employee fields."
      >
        <Link href="/people" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> All people
        </Link>
      </PageHeader>
      <OrgConfigAdmin
        data={orgConfig}
        customFields={<CustomFieldsAdmin defs={defs} />}
        customFieldCount={defs.length}
      />
    </div>
  );
}
