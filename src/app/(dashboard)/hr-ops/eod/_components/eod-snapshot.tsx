import type { EodSnapshot } from "@/lib/hr-ops/eod";
import { dayLabel } from "@/lib/hr-ops/eod";
import { fmtIst } from "@/lib/hr-ops/labels";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className={LOOK_LABEL}>{title}</div>
      <div className="text-body">{children}</div>
    </div>
  );
}

const list = (rows: { code: string; title: string }[]) => (rows.length ? <ul className="list-disc space-y-0.5 pl-5">{rows.map((r) => <li key={r.code}><span className="text-muted-foreground">{r.code}</span> · {r.title}</li>)}</ul> : <span className="text-muted-foreground">None</span>);

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** One line for the top of the form: "3 tasks done · 1 overdue · checks 6 of 9". */
export function snapshotSummary(s: EodSnapshot): string {
  const parts = [n(s.tasks.completed.length, "task") + " done"];
  if (s.tasks.dueToday.length) parts.push(`${s.tasks.dueToday.length} due today still open`);
  if (s.tasks.overdue.length) parts.push(`${s.tasks.overdue.length} overdue`);
  if (s.checklist.total) parts.push(`checks ${s.checklist.done} of ${s.checklist.total}`);
  if (s.recruitment.interviewsCompleted) parts.push(n(s.recruitment.interviewsCompleted, "interview"));
  return parts.join(" · ");
}

/** The system-filled part of the daily report (spec 7). */
export function EodSnapshotView({ s }: { s: EodSnapshot }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Section title="Tasks completed">{list(s.tasks.completed)}</Section>
      <Section title="Due today, still open">{list(s.tasks.dueToday)}</Section>
      <Section title="Overdue">
        {s.tasks.overdue.length ? (
          <ul className="list-disc space-y-0.5 pl-5">
            {s.tasks.overdue.map((t) => (
              <li key={t.code}><span className="text-muted-foreground">{t.code}</span> · {t.title} <span className="text-destructive">(due {fmtIst(t.dueAt)})</span>{t.reason ? <div className="text-detail text-muted-foreground">Reason given: {t.reason}</div> : null}</li>
            ))}
          </ul>
        ) : <span className="text-muted-foreground">None</span>}
        {s.tasks.otherOpen > 0 && <div className="text-detail text-muted-foreground">{s.tasks.otherOpen} other open task{s.tasks.otherOpen === 1 ? "" : "s"} due later</div>}
      </Section>
      <Section title="Daily checks">
        {s.checklist.total ? `${s.checklist.done} of ${s.checklist.total} done` : <span className="text-muted-foreground">None today</span>}
        {s.checklist.open.length > 0 && <div className="text-detail">Still open: {s.checklist.open.join(" · ")}</div>}
        {s.checklist.missed.length > 0 && <div className="text-detail text-destructive">Missed: {s.checklist.missed.join(" · ")}</div>}
      </Section>
      <Section title="Hiring">
        {s.recruitment.candidatesAdded} candidate{s.recruitment.candidatesAdded === 1 ? "" : "s"} added · {s.recruitment.interviewsCompleted} interview{s.recruitment.interviewsCompleted === 1 ? "" : "s"} completed · {s.recruitment.offersReleased} offer{s.recruitment.offersReleased === 1 ? "" : "s"} sent
        {s.recruitment.candidatesContacted !== undefined && ` · ${s.recruitment.candidatesContacted} candidate${s.recruitment.candidatesContacted === 1 ? "" : "s"} contacted`}
      </Section>
      <Section title="Employee issues resolved">{list(s.employeeIssuesResolved)}</Section>
      <Section title="Attendance corrections decided">{s.attendanceCorrectionsDecided}</Section>
      <Section title="Waiting for my decision">
        {s.pendingApprovals.leave} leave request{s.pendingApprovals.leave === 1 ? "" : "s"} · {s.pendingApprovals.attendanceCorrections} attendance correction{s.pendingApprovals.attendanceCorrections === 1 ? "" : "s"}
      </Section>
      <Section title={s.nextDay.dayKey ? `Priorities for ${dayLabel(s.nextDay.dayKey)}` : "Next working day"}>
        {s.nextDay.tasks.length || s.nextDay.checklist.length ? (
          <ul className="list-disc space-y-0.5 pl-5">
            {s.nextDay.tasks.map((t) => <li key={t.code}><span className="text-muted-foreground">{t.code}</span> · {t.title} <span className="text-detail text-muted-foreground">({t.priority.toLowerCase()}, due {fmtIst(t.dueAt)})</span></li>)}
            {s.nextDay.checklist.map((c) => <li key={c}>{c}</li>)}
          </ul>
        ) : <span className="text-muted-foreground">Nothing due</span>}
      </Section>
    </div>
  );
}
