import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getHrTask } from "@/actions/hr-ops-task.actions";
import { HrTaskDetail } from "./_components/hr-task-detail";

export const metadata: Metadata = { title: "HR task" };

// One task: what it is, what the viewer may do now (checked again on the
// server for every action), and its full, append-only history.
export default async function HrTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getHrTask(id);
  const back = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/tasks"><ArrowLeft className="size-4" /> All tasks</Link>
    </Button>
  );
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR task" actions={back} />
        <EmptyState tone="warning" title="Can't open this task" description={res.error} />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader title={res.data.title} description={`${res.data.code} · ${res.data.category} · ${res.data.company}`} actions={back} />
      <HrTaskDetail task={res.data} />
    </div>
  );
}
