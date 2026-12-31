import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Wallet } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { formatDate } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/shared/status-pill";
import { getJourney } from "@/actions/hr-journey.actions";
import { JourneyDetail, PortalInviteButton } from "./_components/journey-detail";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Journey" };

export default async function JourneyPage({ params }: { params: Promise<{ id: string }> }) {
  if (!FEATURES.hr || !FEATURES.hrOnboarding) notFound();
  const { id } = await params;
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:read")) redirect("/people");

  const journey = await getJourney(id);
  if (!journey) notFound();
  const canWrite = hasPermission(session?.user?.role ?? "", "hr:write");
  const canFnf = hasPermission(session?.user?.role ?? "", "hr:payroll");

  const isOnboarding = journey.type === "ONBOARDING";
  const name = `${journey.employee.firstName} ${journey.employee.lastName}`;
  const total = journey.tasks.length;
  const done = journey.tasks.filter((t) => t.status === "DONE" || t.status === "NA").length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <div className="space-y-6">
      <Link href="/people/lifecycle" className="inline-flex min-h-10 items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-primary">
        <ArrowLeft className="size-3.5" /> Joining & Exits
      </Link>

      <PageHeader
        title={name}
        eyebrow={isOnboarding ? "Onboarding" : "Offboarding"}
        description={`${journey.employee.empCode} · ${journey.targetDate ? `${isOnboarding ? "Joins" : "Last day"} ${formatDate(journey.targetDate)}` : "No date set"} · ${done}/${total} tasks (${pct}%)`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill
            label={journey.status === "COMPLETED" ? "Completed" : journey.status === "CANCELLED" ? "Cancelled" : "In progress"}
            hue={journey.status === "COMPLETED" ? "emerald" : journey.status === "CANCELLED" ? "slate" : "amber"}
            size="sm"
          />
          {canWrite && isOnboarding && journey.status === "IN_PROGRESS" && (
            <PortalInviteButton employeeId={journey.employee.id} />
          )}
          {canFnf && !isOnboarding && (
            <Link href={`/people/payroll/fnf?employeeId=${journey.employee.id}`} className={LOOK_BUTTON}>
              <Wallet className="size-4 text-emerald-600" aria-hidden /> Start Full & Final
            </Link>
          )}
        </div>
      </PageHeader>

      <JourneyDetail journey={journey as never} canWrite={canWrite} />
    </div>
  );
}
