import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import {
  listRequiredDocTypes,
  getMissingMandatoryCounts,
} from "@/actions/hr-required-docs.actions";
import { AddDocTypeButton, RequiredDocsAdmin } from "./_components/required-docs-admin";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Required Documents" };

export default async function RequiredDocsPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people");

  const [types, overview] = await Promise.all([
    listRequiredDocTypes(),
    getMissingMandatoryCounts(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Required Documents"
        description="Select which employee documents are mandatory for onboarding."
      >
        <Link href="/people/settings" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> People settings
        </Link>
        <AddDocTypeButton />
      </PageHeader>
      <RequiredDocsAdmin types={types} overview={overview} documentsHref={FEATURES.hrDocuments ? "/people/documents" : undefined} />
    </div>
  );
}
