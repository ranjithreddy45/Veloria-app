import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRightIcon } from "lucide-react";
import { getCadence } from "@/actions/cadence.actions";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";
import { CARDS_IN_LOOK } from "@/app/(dashboard)/contacts/_components/page-look";
import { StepBuilder } from "../_components/step-builder";
import { EnrollmentsTable } from "../_components/enrollments-table";

export const metadata: Metadata = { title: "Cadence Detail" };

const STATUS_HUE: Record<string, Hue> = {
  DRAFT: "slate",
  ACTIVE: "emerald",
  PAUSED: "amber",
  ARCHIVED: "neutral",
};

const ENTITY_TYPE_HUE: Record<string, Hue> = {
  LEAD: "blue",
  CONTACT: "violet",
};

export default async function CadenceDetailPage({
  params,
}: {
  params: Promise<{ cadenceId: string }>;
}) {
  const { cadenceId } = await params;
  const result = await getCadence(cadenceId);

  if (!result.success) {
    notFound();
  }

  const cadence = result.data;

  return (
    <div className={`space-y-6 ${CARDS_IN_LOOK}`}>
      <PageHeader
        title={cadence.name}
        eyebrow={
          <span className="flex items-center gap-1.5">
            <Link
              href="/crm/cadences"
              className="transition-colors hover:text-foreground"
            >
              Sales cadences
            </Link>
            <ChevronRightIcon className="size-3 opacity-50" />
            <span>Sequence</span>
          </span>
        }
        description={cadence.description ?? undefined}
      >
        <StatusPill
          label={cadence.status}
          hue={STATUS_HUE[cadence.status] ?? "slate"}
        />
        <StatusPill
          label={cadence.entityType}
          hue={ENTITY_TYPE_HUE[cadence.entityType] ?? "slate"}
        />
      </PageHeader>

      {/* At-a-glance summary */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[17px] border border-border bg-border shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304] sm:grid-cols-4">
        {[
          { label: "Steps", value: cadence.steps.length },
          { label: "Enrollments", value: cadence.enrollments.length },
          {
            label: "Active",
            value: cadence.enrollments.filter((e) => e.status === "ACTIVE")
              .length,
          },
          {
            label: "Completed",
            value: cadence.enrollments.filter((e) => e.status === "COMPLETED")
              .length,
          },
        ].map((s) => (
          <div key={s.label} className="bg-card p-5">
            <p className={LOOK_LABEL}>
              {s.label}
            </p>
            <p className="numeric mt-1.5 text-2xl font-semibold tracking-tight">
              {s.value}
            </p>
          </div>
        ))}
      </div>

      {/* Tabs: Steps & Enrollments */}
      <Tabs defaultValue="steps" className="w-full">
        <ListTabsList className="md:px-0">
          <ListTabsTrigger value="steps" count={cadence.steps.length}>
            Steps
          </ListTabsTrigger>
          <ListTabsTrigger value="enrollments" count={cadence.enrollments.length}>
            Enrollments
          </ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="steps" className="mt-4">
          <StepBuilder
            cadenceId={cadence.id}
            cadenceStatus={cadence.status}
            steps={cadence.steps}
          />
        </TabsContent>

        <TabsContent value="enrollments" className="mt-4">
          <EnrollmentsTable
            cadenceId={cadence.id}
            enrollments={cadence.enrollments}
            entityType={cadence.entityType}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
