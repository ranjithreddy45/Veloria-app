import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ListChecks, NotebookPen } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getEodDay, getMyEod, type MyEod } from "@/actions/hr-ops-eod.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { fmtIst } from "@/lib/hr-ops/labels";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { EodSnapshotView, snapshotSummary } from "./_components/eod-snapshot";
import { EodSubmitForm } from "./_components/eod-forms";
import { EodReportCard } from "./_components/eod-report-card";
import { LOOK_BUTTON, LOOK_BUTTON_ICON, LOOK_BUTTON_MAIN, LOOK_LINE, LOOK_LINK, LOOK_ROW_NAME, LOOK_TOOL, LOOK_TOOL_ON } from "@/lib/ui/workspace-look";
import { Face } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";

export const metadata: Metadata = { title: "End-of-day report" };

// ============================================================
// Daily report (spec 7; "end-of-day report" in the spec). The writer's day
// comes first: the CRM fills it in, the person adds only what it can't know,
// then a friendly done state. Managers' team view sits below. Both cards show
// the same day (pickEodDay in hr-ops-eod.actions.ts, JOURNEY_AUDIT #12).
// ============================================================

/** "7:00 pm" in IST. */
const istClock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** A square step button beside the day (previous / next). */
const STEP = `${LOOK_BUTTON_ICON} border border-input bg-card`;

/** The day before (-1) or after (+1) a "2026-12-31" day key. */
function stepDay(dayKey: string, by: number): string {
  const d = new Date(`${dayKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

/** "Due today, 7:00 pm" / "Was due Mon 21 Dec, 7:00 pm". */
function dueText(m: Pick<MyEod, "dayKey" | "label" | "dueAt">, today: string): string {
  return m.dayKey === today ? `Due today, ${istClock(m.dueAt)}` : `Was due ${m.label}, ${istClock(m.dueAt)}`;
}

export default async function EodPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  const checks = (
    <Link href="/hr-ops/checklists" className={LOOK_BUTTON}><ListChecks className="size-4" /> HR checklists</Link>
  );
  if (!(await isHrOpsFlagOn("eod"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="End-of-day report" description="HR's short report at the end of each day, filled in from the CRM." />
        <EmptyState
          icon={<NotebookPen className="size-6" />}
          title="The daily report is switched off"
          description={isAdmin ? "Set the times and who writes it under Daily checks → Templates, then switch it on in HR settings." : "Management hasn't switched this on yet."}
          action={isAdmin ? <Link href="/hr-ops/settings" className={LOOK_BUTTON_MAIN}>HR settings</Link> : undefined}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const [mine, team] = await Promise.all([getMyEod(sp.day ?? null), getEodDay(sp.day ?? null)]);
  if (!mine.success) return <div className="space-y-6"><PageHeader title="End-of-day report" description="HR's short report at the end of each day, filled in from the CRM." /><EmptyState tone="warning" title="Couldn't load the daily report" description={mine.error} /></div>;
  const m = mine.data;
  const today = istDayKey(new Date());
  const late = new Date() > new Date(m.dueAt);
  const teamDay = team.success ? team.data : null;
  // Days the writer still owes (due, past the deadline, not sent) other than the one on screen.
  const teamDue = teamDay ? teamDay.rows.filter((r) => r.due).length : 0;
  const teamSent = teamDay ? teamDay.rows.filter((r) => r.reportId).length : 0;
  // Counted from the rows themselves (a person who is due and has no report), not by subtracting.
  const teamToSend = teamDay ? teamDay.rows.filter((r) => r.due && !r.reportId).length : 0;
  const teamLate = teamDay ? teamDay.rows.filter((r) => r.reportId && r.late).length : 0;
  const owed = m.recent.filter((d) => d.due && !d.submitted && !d.beforeDeadline && d.dayKey !== m.dayKey);

  return (
    <div className="space-y-6">
      <PageHeader
        title="End-of-day report"
        eyebrow={m.isWriter && m.due ? `${m.label} · ${dueText(m, today)}` : m.label}
        description="Send the day's short report: the CRM fills in your day, you add what it can't know and what is still open."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* The day on screen, one step back or forward (never past today). */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Day shown">
              <Link href={`/hr-ops/eod?day=${stepDay(m.dayKey, -1)}`} aria-label="Day before" title="Day before" className={STEP}><ChevronLeft className="size-4" aria-hidden /></Link>
              <span className={`${LOOK_BUTTON} pointer-events-none tabular-nums`}><CalendarDays className="size-4 text-muted-foreground" aria-hidden /> {m.label}</span>
              {m.dayKey < today ? (
                <Link href={`/hr-ops/eod?day=${stepDay(m.dayKey, 1)}`} aria-label="Day after" title="Day after" className={STEP}><ChevronRight className="size-4" aria-hidden /></Link>
              ) : (
                <span aria-hidden className={`${STEP} pointer-events-none opacity-40`}><ChevronRight className="size-4" /></span>
              )}
            </div>
            {checks}
          </div>
        }
      />

      {/* 1. My report for the day. */}
      {m.isWriter && (m.report ? (
        <div className="space-y-4">
          <EmptyState
            icon={<CheckCircle2 className="size-6" />}
            tone="success"
            title={m.dayKey === today ? "Today's report is in. Thank you! 🎉" : `Your report for ${m.label} is in`}
            description={`Sent ${fmtIst(m.report.submittedAt)}${m.report.late ? ", after the deadline, so it counts as late." : ", on time."}`}
          />
          <details className="group">
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-body font-semibold text-muted-foreground hover:text-primary">
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /> See what you sent, or add a correction
            </summary>
            <div className="mt-3"><EodReportCard r={m.report} /></div>
          </details>
        </div>
      ) : !m.writable ? (
        <EmptyState icon={<CalendarDays className="size-6" />} title={`${m.label} is more than 7 days ago`} description="Older days are read-only: a report that wasn't sent then can't be written now." />
      ) : !m.due ? (
        <EmptyState icon={<CalendarDays className="size-6" />} title={`No report due on ${m.label}`} description="It's a weekly off, a holiday or approved leave. Enjoy it." />
      ) : m.preview && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {m.dayKey === today ? "Write today's report" : `Write your report for ${m.label}`}
              {late ? <StatusPill label="Past the deadline" hue="amber" size="xs" /> : <StatusPill label={dueText(m, today)} hue="blue" size="xs" />}
            </CardTitle>
            <CardDescription>The CRM has filled in your day: {snapshotSummary(m.preview)}. Add only what it can&apos;t know, then send.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <details className="group rounded-[12px] border border-border">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-body font-semibold">
                <span>What the CRM filled in for you</span>
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <div className="border-t p-3"><EodSnapshotView s={m.preview} /></div>
            </details>
            <EodSubmitForm dayKey={m.dayKey} explanationRequired={m.explanationRequired} late={late} />
          </CardContent>
        </Card>
      ))}

      {/* Earlier days still owed (can be written late for 7 days). */}
      {m.isWriter && owed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-[13px] border border-amber-300/60 bg-amber-50/60 px-5 py-3 text-body dark:border-amber-800/60 dark:bg-amber-950/20">
          <span className="font-semibold">Not sent yet:</span>
          {owed.map((d) => (
            <Link key={d.dayKey} href={`/hr-ops/eod?day=${d.dayKey}`} className={LOOK_TOOL}>Write {d.label}</Link>
          ))}
        </div>
      )}
      {m.isWriter && (
        <details className="group">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-body font-semibold text-muted-foreground hover:text-primary">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /> More: your last 7 days
          </summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {m.recent.map((d) => (
              <Link key={d.dayKey} href={`/hr-ops/eod?day=${d.dayKey}`} className={`${LOOK_TOOL} ${d.dayKey === m.dayKey ? LOOK_TOOL_ON : ""}`}>
                {d.label} · {!d.due ? "day off" : d.submitted ? (d.late ? "sent late" : "sent") : d.beforeDeadline ? "to write" : "not sent"}
              </Link>
            ))}
          </div>
        </details>
      )}

      {/* 2. The team's reports for the same day (managers and management). */}
      {teamDay && (
        <>
          <MetricStrip>
            <StatTile label="People" value={teamDue} sub={`Report due for ${teamDay.label}`} />
            <StatTile label="Sent" value={teamSent} sub={teamLate ? `${teamLate} after the deadline` : "None after the deadline"} />
            <StatTile label="Still to send" value={teamToSend} sub={teamDay.beforeDeadline ? `Due ${istClock(m.dueAt)}` : "Past the deadline"} />
            <StatTile label="Day off" value={teamDay.rows.length - teamDue} sub="Weekly off, holiday or leave" />
          </MetricStrip>
          <Card>
            <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
              <div>
                <CardTitle>Team&apos;s daily reports: {teamDay.label}</CardTitle>
                <CardDescription>
                  {teamSent} of {teamDue} sent
                  {teamDay.beforeDeadline ? ` · due ${istClock(m.dueAt)}` : ""}
                </CardDescription>
              </div>
              <form method="get" action="/hr-ops/eod" className="flex items-center gap-2">
                <Input type="date" name="day" defaultValue={teamDay.dayKey} max={today} aria-label="Day to show" className="h-10 w-auto" />
                <button type="submit" className={LOOK_BUTTON}>Show</button>
              </form>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="border-t border-[color:var(--look-rule,var(--border))]">
                {teamDay.rows.map((r) => (
                  <li key={r.employeeId} className={`${LOOK_LINE} flex-wrap hover:bg-transparent`}>
                    <Face name={r.name} seed={r.employeeId} />
                    <span className={`min-w-0 flex-1 ${LOOK_ROW_NAME}`}>{r.name}</span>
                    {r.submittedAt && <span className="text-[12px] text-muted-foreground">{fmtIst(r.submittedAt)}</span>}
                    {!r.due ? <StatusPill label="Day off" hue="slate" size="xs" /> : r.reportId ? <StatusPill label={r.late ? "Sent late" : "Sent"} hue={r.late ? "amber" : "emerald"} size="xs" /> : teamDay.beforeDeadline ? <StatusPill label="Not due yet" hue="blue" size="xs" /> : <StatusPill label="Not sent" hue="red" size="xs" />}
                    {r.reportId && <Link className={`min-h-10 ${LOOK_LINK}`} href={`/hr-ops/eod/${r.reportId}`}>Read it <ChevronRight className="size-4" aria-hidden /></Link>}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </>
      )}
      {team.success === false && <p className="text-body text-destructive">{team.error}</p>}
      {!m.isWriter && !teamDay && (
        <EmptyState icon={<NotebookPen className="size-6" />} title="Nothing to show here" description="You don't write a daily report, and no one you manage does." />
      )}
    </div>
  );
}
