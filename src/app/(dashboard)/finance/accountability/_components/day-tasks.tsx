// One day of Finance's work: how much is done, what is left, how much each task
// matters, who has it and what it is waiting on. Server component, no state.
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { LOOK_BUTTON, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { shortRupees } from "@/lib/finance-ops/checks";
import { dayLabel } from "@/lib/finance-ops/forecast";
import { IMPORTANCE_WORD, type DayState, type Importance } from "@/lib/finance-ops/day-tasks";
import { shiftDayKey } from "@/lib/hr-ops/calendar";
import type { DayView } from "@/lib/finance-ops/server/day-tasks";

type Row = DayView["rows"][number];

export function DayTasks({ v, hrefFor }: { v: DayView; hrefFor: (day: string | undefined) => string }) {
  const c = v.count;
  const isToday = v.day === v.today;
  const of = (s: DayState) => v.rows.filter((r) => r.state === s);
  const to = (d: string) => hrefFor(d === v.today ? undefined : d);
  const dayWord = isToday ? "today" : "that day";
  return (
    // The anchor sits on the box around both, so a day link lands on the strip.
    <div id="tasks" className="scroll-mt-24 space-y-6">
      {/* The day in one line (the owner's design): the same four counts the card below lists. */}
      <MetricStrip aria-label={`Tasks, ${dayLabel(v.day)}`}>
        <StatTile label="Done" value={c.done} sub={c.total === 0 ? "Nothing on the list" : `Of ${c.total} ${dayWord}`} href={c.done > 0 ? "#tasks-done" : undefined} />
        <StatTile label="Finance to do" value={c.todo} sub={c.todo === 0 ? "Nothing left for Finance" : "Still with Finance"} href={c.todo > 0 ? "#tasks-todo" : undefined} />
        <StatTile label="Waiting on others" value={c.waiting} sub={c.waiting === 0 ? "Nobody is holding one" : "Held by someone else"} href={c.waiting > 0 ? "#tasks-waiting" : undefined} />
        <StatTile label="Late" value={c.late > 0 ? <span className="text-destructive">{c.late}</span> : 0} sub={c.late === 0 ? "Nothing is late" : "Open past the deadline"} />
      </MetricStrip>
    <SectionCard
      title={`${isToday ? "Today's tasks" : "Tasks"}, ${dayLabel(v.day)}`}
      description={
        <>
          {c.total === 0 ? "Nothing on the list." : `${c.done} of ${c.total} done.`}
          {v.off && " A day off for Finance, so no daily routine. Open items carry over."}
          {!isToday && c.total > 0 && " As it stood at the end of that day."}
        </>
      }
      action={
        <>
          {v.day > v.since && (
            <Link href={to(shiftDayKey(v.day, -1))} className={LOOK_BUTTON}>
              Day before
            </Link>
          )}
          {!isToday && (
            <Link href={to(v.today)} className={LOOK_BUTTON}>
              Today
            </Link>
          )}
        </>
      }
      bodyClassName="space-y-6"
    >
        <div className="grid gap-6 md:grid-cols-2">
          <section className="space-y-2">
            <h3 className="text-[13.5px] font-bold text-foreground">Who has them</h3>
            <ul className="divide-y text-body">
              {v.people.map((p) => (
                <li key={p.key} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
                  <span className="font-medium">{p.name}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {p.done} done, {p.open} pending{p.late ? <span className="font-semibold text-destructive">, {p.late} late</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className="space-y-2">
            <h3 className="text-[13.5px] font-bold text-foreground">Day by day</h3>
            <ul className="divide-y text-body">
              {[...v.strip].reverse().map((s) => (
                <li key={s.day} className="flex flex-wrap items-center justify-between gap-x-4 py-2 max-sm:py-0">
                  {/* 40px to tap on a phone; one child, so the space before "(off)" is kept. */}
                  <Link href={to(s.day)} aria-current={s.day === v.day ? "date" : undefined} className={cn("underline-offset-4 hover:underline max-sm:inline-flex max-sm:min-h-10 max-sm:items-center", s.day === v.day && "font-semibold")}>
                    <span>
                      {dayLabel(s.day)}
                      {s.off && <span className="font-normal text-muted-foreground"> (off)</span>}
                    </span>
                  </Link>
                  <span className="tabular-nums text-muted-foreground">
                    {s.count.total ? `${s.count.done} of ${s.count.total} done` : "Nothing"}
                    {s.count.late ? <span className="font-semibold text-destructive">, {s.count.late} late</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <Group id="tasks-todo" title="Finance to do" rows={of("TODO")} empty={c.total ? "Nothing left for Finance." : null} />
        <Group id="tasks-waiting" title="Waiting on others" rows={of("WAITING")} />
        <Group id="tasks-done" title="Done" rows={of("DONE")} />
        {v.also.length > 0 && (
          <p className="text-body text-muted-foreground">
            Finance also: {v.also.map((a) => `${a.what.charAt(0).toLowerCase()}${a.what.slice(1)} (${a.n})`).join(", ")}.{" "}
            <Link href="#history" className="text-primary underline-offset-4 hover:underline">See the history</Link>
          </p>
        )}
    </SectionCard>
    </div>
  );
}

// The design's pastel families: urgent = red, important = gold, normal = grey.
const VARIANT: Record<Importance, "red" | "gold" | "grey"> = { URGENT: "red", IMPORTANT: "gold", NORMAL: "grey" };
const Level = ({ r }: { r: Row }) => <Badge variant={VARIANT[r.importance]} dot>{IMPORTANCE_WORD[r.importance]}</Badge>;
const Title = ({ r }: { r: Row }) => (r.link ? <Link href={r.link} className={`${LOOK_ROW_NAME} underline-offset-4 hover:text-primary hover:underline`}>{r.title}</Link> : <span className={LOOK_ROW_NAME}>{r.title}</span>);
const Status = ({ r }: { r: Row }) => <span className={r.late && r.state !== "DONE" ? "font-semibold text-destructive" : "text-muted-foreground"}>{r.status.charAt(0).toUpperCase() + r.status.slice(1)}{r.state === "DONE" && r.late ? " (late)" : ""}</span>;

function Depends({ r }: { r: Row }) {
  if (!r.needs && !r.holdsUp) return <span className="text-muted-foreground">Nothing</span>;
  return (
    <>
      {r.needs && (
        <span className="block">
          <span className="text-muted-foreground">Needs: </span>
          {r.needs}
        </span>
      )}
      {r.holdsUp && (
        <span className="block">
          <span className="text-muted-foreground">Holds up: </span>
          {r.holdsUp}
        </span>
      )}
    </>
  );
}

function Group({ id, title, rows, empty }: { id: string; title: string; rows: Row[]; empty?: string | null }) {
  if (!rows.length) return empty ? <section id={id} className="scroll-mt-24 space-y-2"><h3 className="text-[13.5px] font-bold text-foreground">{title}</h3><p className="text-body text-muted-foreground">{empty}</p></section> : null;
  const done = rows[0].state === "DONE";
  return (
    <section id={id} className="scroll-mt-24 space-y-2">
      <h3 className="text-[13.5px] font-bold text-foreground">
        {title} <span className="font-normal text-muted-foreground">{rows.length}</span>
      </h3>
      <ul className="divide-y lg:hidden">
        {rows.map((r) => (
          <li key={r.key} className="space-y-1.5 py-3 text-body">
            <div className="flex items-center justify-between gap-3">
              <Title r={r} />
              {r.amount != null && <span className="shrink-0 font-semibold tabular-nums">{shortRupees(r.amount)}</span>}
            </div>
            {r.detail && <p className="text-meta text-muted-foreground">{r.detail}</p>}
            <p className="flex flex-wrap items-center gap-2 text-meta">
              {!done && <Level r={r} />}
              <span className="font-medium">{r.who}</span>
              <Status r={r} />
            </p>
            {!done && <p className="text-meta">{r.why}</p>}
            {!done && (r.needs || r.holdsUp) && (
              <div className="text-meta">
                <Depends r={r} />
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto lg:block">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>Task</TableHead>
              {!done && <TableHead className="w-28">Importance</TableHead>}
              <TableHead className="w-28">With</TableHead>
              {!done && <TableHead className="w-[26%]">Depends on</TableHead>}
              <TableHead className="w-24 text-right">Amount</TableHead>
              <TableHead className={cn("text-right", done ? "w-[34%]" : "w-40")}>{done ? "What was done" : "Where it stands"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key} className="align-top">
                <TableCell className="whitespace-normal">
                  <Title r={r} />
                  {r.detail && <span className={LOOK_ROW_SUB}>{r.detail}</span>}
                  {!done && <span className="mt-[3px] block text-[12px] leading-[1.4]">{r.why}</span>}
                </TableCell>
                {!done && <TableCell><Level r={r} /></TableCell>}
                <TableCell className="whitespace-normal font-medium">{r.who}</TableCell>
                {!done && <TableCell className="whitespace-normal text-meta"><Depends r={r} /></TableCell>}
                <TableCell className="text-right tabular-nums">{r.amount == null ? "—" : shortRupees(r.amount)}</TableCell>
                <TableCell className="whitespace-normal text-right"><Status r={r} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
