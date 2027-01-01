import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getResources } from "@/actions/resource.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHelp } from "@/lib/page-help";
import { ResourcesTable } from "./_components/resources-table";

export const metadata: Metadata = { title: "Resources" };

// ============================================================
// Resources List Page
// ============================================================

export default async function ResourcesPage() {
  const result = await getResources();

  const resources = result.success ? result.data.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resources"
        help={<PageHelp id="resources" />}
        description="Check rental rates and availability before allocating equipment or staff."
      >
        <Link href="/resources/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" />
          Add resource
        </Link>
      </PageHeader>
      <ResourcesTable data={resources} />
    </div>
  );
}
