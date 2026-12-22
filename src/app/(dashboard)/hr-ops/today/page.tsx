import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CheckCircle2, ChevronRight, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { getHrToday } from "@/actions/hr-ops-today.actions";
import { getHrTaskFormOptions } from "@/actions/hr-ops-task.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { headline, type TodayAttention, type TodayData, type TodayDecision } from "@/lib/hr-ops/today";
import { cn } from "@/lib/utils";
import { NewHrTaskDialog } from "../tasks/_components/new-task-dialog";
import { TodayRows } from "./_components/today-rows";

export const metadata: Metadata = { title: "Today" };

// ============================================================
// HR · Today (release 2, SIMPLE_HR_BRIEF §2): the one page HR staff live on.
// One list sorted by urgency (late → due today → daily routines → hiring steps
// → later this week), one button per row. Management see "To decide" and
// "Needs your attention" first. Behind the `simple_home` switch: off sends
// people to My HR view, as release 1.
// ============================================================

const IMPACT: Record<TodayAttention["impact"], { label: string; hue: Hue }> = {
  HIGH: { label: "High", hue: "red" },
  MEDIUM: { label: "Medium", hue: "amber" },
  LOW: { label: "Low", hue: "slate" },
};

function SeeAll({ href, label = "See all" }: { href: string; label?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-detail font-medium text-primary hover:underline">
      {label} <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}

function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-copy">
          {title}
          {count != null && <span className="font-normal text-muted-foreground"> ({count})</span>}
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent className="p-0">{children}</CardContent>
    </Card>
  );
}

/** A closed-by-default section ("Waiting on others ▸", "Done today ▸"). */
function Folded({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <Card className="py-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-copy font-semibold [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
          {title} <span className="font-normal text-muted-foreground">({count})</span>
        </summary>
        <div className="border-t">{children}</div>
      </details>
    </Card>
  );
}

/** One line in a list whose button is a link: dot, when, sentence, up to two tags, the verb. */
function LinkRow({ when, sentence, tags, href, verb, late }: { when: string; sentence: string; tags: { label: string; hue: Hue }[]; href: string; verb: string; late: boolean }) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-5">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span aria-hidden className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", late ? "bg-red-500" : "border-2 border-muted-foreground/40")} />
        <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
          <span className={cn("block shrink-0 text-detail sm:w-36", late ? "font-semibold text-destructive" : "text-muted-foreground")}>{when}</span>
          <span className="block min-w-0 break-words text-body">{sentence}</span>
        </div>
      </div>
      {tags.length > 0 && <div className="flex flex-wrap gap-1.5 pl-5.5 sm:pl-0">{tags.slice(0, 2).map((t) => <StatusPill key={t.label} label={t.label} hue={t.hue} size="xs" />)}</div>}
      <div className="pl-5.5 sm:pl-0">
        <Button asChild size="sm" variant={late ? "default" : "outline"} className="w-full sm:w-auto"><Link href={href}>{verb}</Link></Button>
      </div>
    </li>
  );
}

function ToDecide({ decisions }: { decisions: NonNullable<TodayData["decisions"]> }) {
  return (
    <Section title="To decide" count={decisions.count} action={decisions.count > 0 ? <SeeAll href="/hr-ops/decide" /> : undefined}>
      {decisions.items.length === 0 ? (
        <p className="px-5 pb-4 text-detail text-muted-foreground">Nothing is waiting for your decision.</p>
      ) : (
        <ul className="divide-y">
          {decisions.items.map((d: TodayDecision) => (
            <LinkRow
              key={`${d.kind}:${d.id}`}
              when={d.when}
              sentence={d.who ? `${d.title} · ${d.who}` : d.title}
              tags={d.overdue ? [{ label: "Late", hue: "red" }] : []}
              href={d.href}
              verb="Decide"
              late={d.overdue}
            />
          ))}
        </ul>
      )}
      {decisions.count > decisions.items.length && decisions.items.length > 0 && (
        <p className="border-t px-5 py-3 text-detail text-muted-foreground">
          And {decisions.count - decisions.items.length} more. <Link href="/hr-ops/decide" className="font-medium text-primary hover:underline">See all</Link>
        </p>
      )}
    </Section>
  );
}

function NeedsAttention({ attention }: { attention: NonNullable<TodayData["attention"]> }) {
  return (
    <Section title="Needs your attention" count={attention.total} action={attention.total > 0 ? <SeeAll href="/hr-ops/attention" /> : undefined}>
      {attention.items.length === 0 ? (
        <p className="px-5 pb-4 text-detail text-muted-foreground">{attention.message ?? "Nothing needs your attention right now."}</p>
      ) : (
        <ul className="divide-y">
          {attention.items.map((i) => (
            <LinkRow key={i.id} when={i.when} sentence={i.title} tags={[IMPACT[i.impact]]} href={i.href} verb="Open" late={i.impact === "HIGH"} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function DoToday({ data }: { data: TodayData }) {
  const now = data.doToday.filter((r) => r.band !== "later");
  const later = data.doToday.filter((r) => r.band === "later");
  const allMine = data.modules.tasks ? <SeeAll href="/hr-ops/tasks?mine=1" label="All my tasks" /> : undefined;
  if (!now.length && !later.length) {
    if (data.isManagement) return null;
    return (
      <Card>
        <EmptyState
          tone="success"
          icon={<CheckCircle2 />}
          title="All clear for today"
          description="Nothing is late or due today. New tasks, daily checks and hiring steps show up here."
          action={allMine}
          className="py-12"
        />
      </Card>
    );
  }
  return (
    <Section title="Do today" count={now.length} action={allMine}>
      {now.length > 0 ? (
        <TodayRows rows={now} />
      ) : (
        <p className="flex items-center gap-2 px-5 pb-4 text-detail text-muted-foreground"><CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> All clear for today.</p>
      )}
      {later.length > 0 && (
        <details className="group border-t">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-5 py-3 text-detail font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            Later this week ({later.length})
          </summary>
          <div className="border-t"><TodayRows rows={later} /></div>
        </details>
      )}
    </Section>
  );
}

export default async function HrTodayPage() {
  if (!(await isHrOpsFlagOn("simple_home"))) redirect("/hr-ops/me");
  const res = await getHrToday();
  if (!res.success) {
    if (res.code === "OFF") redirect("/hr-ops/me");
    if (res.code === "SIGNED_OUT") redirect("/sign-in");
    const ctx = await getHrOpsContext();
    const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
    return (
      <div className="space-y-6">
        <PageHeader title="Today" eyebrow="HR" />
        <EmptyState
          icon={<Settings2 />}
          title={res.code === "NO_MODULES" ? "HR isn't switched on yet" : "Not available"}
          description={res.code === "NO_MODULES" ? (isAdmin ? "Switch on tasks, daily checks, the daily report or hiring in HR-ops settings." : "Management hasn't switched HR on yet.") : res.error}
          action={isAdmin ? <Button asChild size="sm"><Link href="/hr-ops/settings">HR-ops settings</Link></Button> : undefined}
        />
      </div>
    );
  }
  const d = res.data;
  const formOptions = d.canAssign ? await getHrTaskFormOptions() : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Today"
        eyebrow="HR"
        description={`${d.greeting}, ${d.firstName}. ${headline(d.needsYouCount)}`}
        actions={formOptions?.success ? <NewHrTaskDialog options={formOptions.data} label="Give a task" /> : undefined}
      />

      {d.problems.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-body dark:border-amber-800 dark:bg-amber-950/40">
          {d.problems.map((p) => <p key={p}>{p}</p>)}
        </div>
      )}

      {d.isManagement && d.decisions && <ToDecide decisions={d.decisions} />}
      {d.isManagement && d.attention && <NeedsAttention attention={d.attention} />}

      <DoToday data={d} />

      {!d.isManagement && d.decisions && <ToDecide decisions={d.decisions} />}

      {d.waiting.length > 0 && (
        <Folded title="Waiting on others" count={d.waiting.length}>
          <TodayRows rows={d.waiting} />
        </Folded>
      )}

      {d.done.length > 0 && (
        <Folded title="Done today" count={d.done.length}>
          <ul className="divide-y">
            {d.done.map((line, i) => (
              <li key={`${i}:${line}`} className="flex items-start gap-3 px-5 py-2.5 text-body">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                <span className="min-w-0 break-words">{line}</span>
              </li>
            ))}
          </ul>
        </Folded>
      )}

      {d.canSeeNumbers && (
        <div className="flex justify-end">
          <SeeAll href="/hr-ops" label="See team numbers" />
        </div>
      )}
    </div>
  );
}
