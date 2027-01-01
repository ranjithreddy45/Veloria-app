import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getWorkflows } from "@/actions/workflow.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { WorkflowsTable } from "./_components/workflows-table";

export const metadata: Metadata = { title: "Workflows" };

// ============================================================
// Workflows List Page
// ============================================================

export default async function WorkflowsPage() {
  const result = await getWorkflows();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const workflows = result.success ? (result.data as any[]) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflows"
        help={<PageHelp id="workflows" />}
        description="Set a trigger, check the actions and inspect the latest run."
      >
        <Link href="/settings/workflows/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New workflow
        </Link>
      </PageHeader>
      <WorkflowsTable data={workflows} />
    </div>
  );
}
