import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, FileTextIcon, ClipboardListIcon, StarIcon } from "lucide-react";

import { getSOPTemplates } from "@/actions/sop-template.actions";
import { LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";

export const metadata: Metadata = { title: "SOP Templates" };

// ============================================================
// SOP Templates List Page
// ============================================================

export default async function SOPTemplatesPage() {
  const result = await getSOPTemplates();
  const templates = result.success ? (result.data ?? []) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="SOP Templates"
        help={<PageHelp id="sop-templates" />}
        description="Build operating procedures and assign the steps to event teams."
      >
        <Link href="/settings/sop-templates/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New template
        </Link>
      </PageHeader>

      {templates.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<ClipboardListIcon className="size-6" />}
            title="No SOP templates yet"
            description="An SOP template lists the phases and tasks of an event, so every team follows the same steps. Create the first one to start."
            action={
              <Link href="/settings/sop-templates/new" className={LOOK_BUTTON_MAIN}>
                <PlusIcon className="size-4" aria-hidden />
                Create template
              </Link>
            }
          />
        </div>
      ) : (
        // One card, one row per template. A row opens the template's own page
        // (phases, tasks, edit), as "View details" did.
        <SectionCard
          title="SOP Templates"
          action={
            <span className="text-[12.5px] tabular-nums text-muted-foreground">
              {templates.length} {templates.length === 1 ? "template" : "templates"}
            </span>
          }
          flush
        >
          {templates.map((template) => {
            const phaseCount = template.phases?.length ?? template._count?.phases ?? 0;
            const taskCount =
              template.phases?.reduce(
                (sum: number, phase: { taskDefinitions?: unknown[] }) =>
                  sum + (phase.taskDefinitions?.length ?? 0),
                0
              ) ?? 0;
            const eventType = template.eventType
              ? eventTypeWords(template.eventType)
              : null;
            const facts = [
              eventType,
              `${phaseCount} ${phaseCount === 1 ? "phase" : "phases"}`,
              `${taskCount} ${taskCount === 1 ? "task" : "tasks"}`,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <ListRow
                key={template.id}
                href={`/settings/sop-templates/${template.id}`}
                aria-label={`Open ${template.name}`}
                lead={
                  <IconTile tone="pink">
                    <FileTextIcon />
                  </IconTile>
                }
                title={template.name}
                sub={template.description ? `${facts} · ${template.description}` : facts}
                end={
                  <>
                    {template.isDefault && (
                      // On a phone the row is narrow: the star stays, the word is read out only.
                      <Badge variant="gold" title="Default template">
                        <StarIcon className="size-3" aria-hidden />
                        <span className="max-sm:sr-only">Default</span>
                      </Badge>
                    )}
                    <Badge variant={template.isActive ? "teal" : "grey"} dot>
                      {template.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </>
                }
                mark="chevron"
              />
            );
          })}
        </SectionCard>
      )}
    </div>
  );
}

/** "WEDDING_RECEPTION" → "Wedding reception". */
function eventTypeWords(value: string): string {
  const words = value.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
