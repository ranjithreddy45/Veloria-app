import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { listGrades } from "@/actions/hr-grade.actions";
import { AddGradeButton, GradesAdmin } from "./_components/grades-admin";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Pay Grades" };

export default async function PayGradesPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people");

  const grades = await listGrades();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pay Grades"
        description="Define pay bands, limits and progression for each grade."
      >
        <Link href="/people/settings" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> People settings
        </Link>
        <AddGradeButton />
      </PageHeader>
      <GradesAdmin grades={grades} />
    </div>
  );
}
