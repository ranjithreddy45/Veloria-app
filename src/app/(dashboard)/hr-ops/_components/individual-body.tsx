import Link from "next/link";
import { ArrowRight, CheckCircle2, Gauge, ListChecks } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, IconTile, ListRow, SectionCard } from "@/components/ui/list-card";
import { LOOK_LINE, LOOK_LINK, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { StatusPill } from "@/components/shared/status-pill";
import type { DashboardFilter, IndividualView, MetricKey, MetricValue } from "@/lib/hr-ops/dashboards";
import { CHECKLIST_STATUS_LABEL, HR_TASK_PRIORITY_HUE, HR_TASK_PRIORITY_LABEL, HR_TASK_STATUS_HUE, HR_TASK_STATUS_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import { RATING_LABEL } from "@/lib/hr-ops/scorecard";
import { refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { MetricGrid, MetricTable } from "./metric-tiles";
import { RefCount } from "./ref-cell";

// ============================================================
// One person's HR view (spec 10.4): their four main numbers, open tasks,
// today's daily checks and monthly score; a manager also sees their team.
// The same numbers as Team numbers, filtered to this person; every one opens
// its records. The other figures sit behind "Show all figures".
// ============================================================

const TOP: { key: MetricKey; meaning: string }[] = [
  { key: "tasks_overdue", meaning: "Past the deadline and not done." },
  { key: "tasks_due_today", meaning: "Tasks with today's deadline." },
  { key: "tasks_on_time_rate", meaning: "Of the tasks done, how many were on time." },
  { key: "tasks_awaiting_approval", meaning: "Sent for checking, or asking for more time." },
];

export function IndividualBody({ view, filter, crm }: { view: IndividualView; filter: DashboardFilter; crm?: CrmAccess }) {
  const personFilter: DashboardFilter = { ...filter, people: [view.subject.employeeId, ...(view.subject.userId ? [view.subject.userId] : [])] };
  const top = TOP.map((t) => view.metrics.find((m) => m.key === t.key)).filter((m): m is MetricValue => !!m);
  const topKeys = new Set(top.map((m) => m.key));
  const rest = view.metrics.filter((m) => !topKeys.has(m.key));
  const sc = view.scorecard;
  return (
    <div className="space-y-6">
      <MetricGrid strip metrics={top} filter={personFilter} meanings={Object.fromEntries(TOP.map((t) => [t.key, t.meaning]))} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start lg:gap-5">
        <SectionCard
          title={`Today's daily checks (${view.checklistToday.length})`}
          action={<Link href="/hr-ops/checklists" className={`min-h-10 ${LOOK_LINK}`}>HR checklists <ArrowRight className="size-4" aria-hidden /></Link>}
          flush
        >
          {view.checklistToday.length === 0 ? (
            <EmptyState className="py-9" icon={<ListChecks className="size-5" />} title="No daily checks due today" description="Checks made for a working day show up here in the morning." />
          ) : (
            <div className="border-t border-[color:var(--look-rule,var(--border))]">
              {view.checklistToday.map((c) => (
                <ListRow
                  key={c.ref.id}
                  href={refLink(c.ref, crm) ?? "/hr-ops/checklists"}
                  lead={<IconTile tone={c.status === "OPEN" ? "gold" : c.status === "MISSED" ? "red" : "teal"}><ListChecks /></IconTile>}
                  title={c.title}
                  sub={`${CHECKLIST_STATUS_LABEL[c.status as keyof typeof CHECKLIST_STATUS_LABEL] ?? c.status} · due ${fmtIst(c.dueAt)}`}
                  mark="chevron"
                />
              ))}
            </div>
          )}
        </SectionCard>
        <SectionCard
          title={`Open tasks (${view.openTasks.length})`}
          description="Overdue first, then by deadline."
          action={<Link href="/hr-ops/tasks" className={`min-h-10 ${LOOK_LINK}`}>HR tasks <ArrowRight className="size-4" aria-hidden /></Link>}
          flush
        >
          {view.openTasks.length === 0 ? (
            <EmptyState className="py-9" icon={<CheckCircle2 className="size-5" />} tone="success" title="No open tasks" description="All clear. New HR tasks given to this person show up here." />
          ) : (
            <div className="border-t border-[color:var(--look-rule,var(--border))]">
              {view.openTasks.map((t) => {
                const href = refLink(t.ref, crm) ?? `/hr-ops/tasks/${t.ref.id}`;
                return (
                  <Link key={t.ref.id} href={href} className={`${LOOK_LINE} flex-wrap`}>
                    <span className="min-w-0 flex-1 basis-40">
                      <span className={LOOK_ROW_NAME}>{t.ref.label ?? "Task"}</span>
                      <span className={`${LOOK_ROW_SUB} ${t.overdue ? "!text-red-700 dark:!text-red-400" : ""}`}>{t.overdue ? "Overdue, was due " : "Due "}{fmtIst(t.currentDueAt)}</span>
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <StatusPill label={HR_TASK_PRIORITY_LABEL[t.priority]} hue={HR_TASK_PRIORITY_HUE[t.priority]} size="xs" />
                      <StatusPill label={HR_TASK_STATUS_LABEL[t.status]} hue={HR_TASK_STATUS_HUE[t.status]} size="xs" />
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
          <div className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-2 sm:px-[22px]">
            <Link href="/hr-ops/eod" className={`min-h-10 ${LOOK_LINK}`}>Open end-of-day report <ArrowRight className="size-4" aria-hidden /></Link>
          </div>
        </SectionCard>
      </div>
      {sc && (
        <SectionCard title="HR scorecard" description="The score kept each month. It helps decisions; it never changes pay on its own." flush>
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            {sc.current ? (
              <ListRow
                href={`/hr-ops/scorecard?employee=${sc.employeeId}&month=${sc.current.periodKey}`}
                lead={<IconTile tone="purple"><Gauge /></IconTile>}
                title={`${sc.current.periodKey}: ${sc.current.score == null ? "no score yet" : `${sc.current.score} points`}${sc.current.rating ? ` · ${RATING_LABEL[sc.current.rating]}` : sc.current.shadow ? " · Trial month (not counted yet)" : ""}`}
                sub={sc.previous ? `Month before: ${sc.previous.score ?? "no score"}` : undefined}
                mark="chevron"
              />
            ) : (
              <p className="px-[15px] py-4 text-[13px] text-muted-foreground sm:px-[22px]">No monthly score yet.{sc.previous ? ` Month before: ${sc.previous.score ?? "no score"}.` : ""}</p>
            )}
          </div>
        </SectionCard>
      )}
      {view.team.length > 0 && (
        <SectionCard title="My team" description="Most overdue first. Tap a number to see the tasks or checks." flush>
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {view.team.map((t) => (
              <li key={t.employeeId} className="grid gap-2 border-b border-[color:var(--look-rule,var(--border))] px-[15px] py-3 text-[13px] last:border-0 sm:grid-cols-[minmax(0,1fr)_repeat(3,8.5rem)] sm:items-start sm:px-[22px]">
                <Link className="flex min-w-0 items-center gap-[11px] outline-none hover:text-primary focus-visible:underline" href={`/hr-ops/people/${t.employeeId}`}>
                  <Face name={t.label} seed={t.employeeId} />
                  <span className={`${LOOK_ROW_NAME} truncate`}>{t.label}</span>
                </Link>
                <span className="flex gap-1 sm:pt-2"><span className="text-muted-foreground">Open:</span> <RefCount refs={t.pending} open crm={crm} /></span>
                <span className="flex gap-1 sm:pt-2"><span className="text-muted-foreground">Overdue:</span> <RefCount refs={t.overdue} open crm={crm} /></span>
                <span className="flex gap-1 sm:pt-2"><span className="text-muted-foreground">Checks missed:</span> <RefCount refs={t.missedChecklist} open crm={crm} /></span>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
      <MetricTable metrics={rest} filter={personFilter} />
    </div>
  );
}
