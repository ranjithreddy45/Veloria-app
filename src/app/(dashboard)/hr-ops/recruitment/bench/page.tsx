import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getBench } from "@/actions/hr-ops-recruitment.actions";
import { BenchBoard } from "../_components/bench-board";

export const metadata: Metadata = { title: "Bench: ready candidates" };

// Spec 6.2: a bench of pre-screened candidates per repeat role, so a new
// venue launch can shortlist at once (its shortlist comes from the bench).
export default async function RecruitmentBenchPage() {
  const res = await getBench();
  const back = <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment"><ArrowLeft className="size-4" /> Hiring requests</Link></Button>;
  return (
    <div className="space-y-6">
      <PageHeader title="Bench: ready candidates" eyebrow="HR" description="Pre-screened candidates for the roles you hire again and again, against a target per role." actions={back} />
      {res.success ? <BenchBoard data={res.data} /> : <EmptyState tone="warning" title="Couldn't open the bench" description={res.error} />}
    </div>
  );
}
