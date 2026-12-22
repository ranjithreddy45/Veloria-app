import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getChecklistAdmin } from "@/actions/hr-ops-checklist.actions";
import { ChecklistTemplates } from "./_components/checklist-templates";

export const metadata: Metadata = { title: "Daily check templates" };

// Management edits the checklists (spec 5.1: no developer needed); assigners
// manage recurring tasks (spec 3.4). Every change is versioned and audited.
export default async function ChecklistTemplatesPage() {
  const res = await getChecklistAdmin();
  const back = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/checklists"><ArrowLeft className="size-4" /> Daily checks</Link>
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily check templates"
        description="What each HR role checks every day, week and month, how each one is proven, and the tasks that repeat. Changes apply from the next day, week or month; past checks keep the version they were made from."
        actions={back}
      />
      {res.success ? <ChecklistTemplates data={res.data} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
    </div>
  );
}
