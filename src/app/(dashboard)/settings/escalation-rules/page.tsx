import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, ShieldAlertIcon } from "lucide-react";

import { getEscalationRules } from "@/actions/escalation.actions";
import { LOOK_BUTTON_MAIN, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { RowOpen } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { TASK_CATEGORY_LABELS, ESCALATION_LEVEL_LABELS } from "@/lib/constants";

export const metadata: Metadata = { title: "Escalation Rules" };

// ============================================================
// Escalation Level Colors
// ============================================================

type Tone = "teal" | "purple" | "blue" | "gold" | "pink" | "red" | "grey";

const LEVEL_TONES: Record<string, Tone> = {
  L1_SUPERVISOR: "blue",
  L2_MANAGER: "gold",
  L3_LEADERSHIP: "red",
};

const CATEGORY_TONES: Record<string, Tone> = {
  DECOR: "pink",
  AV: "purple",
  CATERING: "gold",
  HOUSEKEEPING: "teal",
  GUEST_SEATING: "blue",
  ENTERTAINMENT: "purple",
  LOGISTICS: "teal",
  SECURITY: "grey",
  GENERAL: "grey",
};

const PRIORITY_TONES: Record<string, Tone> = {
  LOW: "grey",
  MEDIUM: "blue",
  HIGH: "gold",
  URGENT: "red",
};

// ============================================================
// Escalation Rules List Page
// ============================================================

export default async function EscalationRulesPage() {
  const result = await getEscalationRules();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rules = result.success ? ((result.data ?? []) as any[]) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Escalation Rules"
        help={<PageHelp id="escalation-rules" />}
        description="Route overdue work to the next owner after a specified delay."
      >
        <Link href="/settings/escalation-rules/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New rule
        </Link>
      </PageHeader>

      {rules.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<ShieldAlertIcon />}
            title="No escalation rules yet"
            description="Create a rule to pass an overdue task to a supervisor, manager or leadership after a set delay."
            action={
              <Button asChild variant="outline">
                <Link href="/settings/escalation-rules/new">
                  <PlusIcon className="mr-2 size-4" />
                  Create rule
                </Link>
              </Button>
            }
          />
        </SectionCard>
      ) : (
        <SectionCard
          title="Escalation Rules"
          action={
            <span className="text-[12.5px] text-muted-foreground">
              {rules.length} {rules.length === 1 ? "rule" : "rules"}
            </span>
          }
          flush
        >
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {rules.map((rule) => {
              const raised = rule._count?.escalations ?? 0;
              return (
                <li key={rule.id} className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 transition-colors first:border-t-0 hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]">
                  <IconTile tone="gold" className="max-sm:hidden">
                    <ShieldAlertIcon />
                  </IconTile>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/settings/escalation-rules/${rule.id}/edit`}
                      className={`${LOOK_ROW_NAME} truncate outline-none hover:text-primary focus-visible:underline`}
                    >
                      {rule.name}
                    </Link>
                    <span className={`${LOOK_ROW_SUB} truncate`}>
                      After {rule.delayThresholdMinutes} min · {raised}{" "}
                      {raised === 1 ? "escalation" : "escalations"} so far
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      <Badge variant={CATEGORY_TONES[rule.category] ?? "grey"}>
                        {TASK_CATEGORY_LABELS[rule.category] ?? rule.category}
                      </Badge>
                      <Badge variant={PRIORITY_TONES[rule.priority] ?? "blue"}>{rule.priority}</Badge>
                      <Badge variant={LEVEL_TONES[rule.level] ?? "blue"}>
                        {ESCALATION_LEVEL_LABELS[rule.level] ?? rule.level}
                      </Badge>
                    </span>
                  </div>
                  <Badge variant={rule.isActive ? "teal" : "grey"} dot className="shrink-0">
                    {rule.isActive ? "Active" : "Inactive"}
                  </Badge>
                  <RowOpen href={`/settings/escalation-rules/${rule.id}/edit`} label={`Edit ${rule.name}`} />
                </li>
              );
            })}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}
