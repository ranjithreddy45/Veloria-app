// One day of Finance's work: how much is done, what is left, how much each task
// matters, who has it and what it is waiting on. Server component, no state.
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
  return (
    <Card id="tasks">
      <CardContent className="space-y-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-title font-semibold">
              {isToday ? "Today's tasks" : "Tasks"}, {dayLabel(v.day)}
            </h2>
            <p className="text-body text-muted-foreground">
              {c.total === 0 ? "Nothing on the list." : `${c.done} of ${c.total} done.`}
              {v.off && " A day off for Finance, so no daily routine. Open items carry over."}
              {!isToday && c.total > 0 && " As it stood at the end of that day."}
            </p>
          </div>
          <div className="flex gap-2">
            {v.day > v.since && (
              <Button variant="outline" size="sm" asChild>
                <Link href={to(shiftDayKey(v.day, -1))}>Day before</Link>
              </Button>
            )}
            {!isToday && (
              <Button variant="outline" size="sm" asChild>
                <Link href={to(v.today)}>Today</Link>
              </Button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
          <Figure label="Done" n={c.done} />
          <Figure label="Finance to do" n={c.todo} />
          <Figure label="Waiting on others" n={c.waiting} />
          <Figure label="Late" n={c.late} bad />
        </dl>

        <div className="grid gap-6 md:grid-cols-2">
          <section className="space-y-2">
            <h3 className="text-body font-semibold">Who has them</h3>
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
            <h3 className="text-body font-semibold">Day by day</h3>
            <ul className="divide-y text-body">
              {[...v.strip].reverse().map((s) => (
                <li key={s.day} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
                  <Link href={to(s.day)} aria-current={s.day === v.day ? "date" : undefined} className={cn("underline-offset-4 hover:underline", s.day === v.day && "font-semibold")}>
                    {dayLabel(s.day)}
                    {s.off && <span className="font-normal text-muted-foreground"> (off)</span>}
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

        <Group title="Finance to do" rows={of("TODO")} empty={c.total ? "Nothing left for Finance." : null} />
        <Group title="Waiting on others" rows={of("WAITING")} />
        <Group title="Done" rows={of("DONE")} />
        {v.also.length > 0 && (
          <p className="text-body text-muted-foreground">
            Finance also: {v.also.map((a) => `${a.what.charAt(0).toLowerCase()}${a.what.slice(1)} (${a.n})`).join(", ")}.{" "}
            <Link href="#history" className="text-primary underline-offset-4 hover:underline">See the history</Link>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Figure({ label, n, bad }: { label: string; n: number; bad?: boolean }) {
  return (
    <div>
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd className="text-display font-semibold tabular-nums">{bad && n > 0 ? <span className="text-destructive">{n}</span> : n}</dd>
    </div>
  );
}

const VARIANT: Record<Importance, "default" | "secondary" | "outline"> = { URGENT: "default", IMPORTANT: "secondary", NORMAL: "outline" };
const Level = ({ r }: { r: Row }) => <Badge variant={VARIANT[r.importance]}>{IMPORTANCE_WORD[r.importance]}</Badge>;
const Title = ({ r }: { r: Row }) => (r.link ? <Link href={r.link} className="font-medium underline-offset-4 hover:underline">{r.title}</Link> : <span className="font-medium">{r.title}</span>);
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

function Group({ title, rows, empty }: { title: string; rows: Row[]; empty?: string | null }) {
  if (!rows.length) return empty ? <section className="space-y-2"><h3 className="text-body font-semibold">{title}</h3><p className="text-body text-muted-foreground">{empty}</p></section> : null;
  const done = rows[0].state === "DONE";
  return (
    <section className="space-y-2">
      <h3 className="text-body font-semibold">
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
              {!done && <TableHead className="w-28">Importance</TableHead>}
              <TableHead>Task</TableHead>
              <TableHead className="w-28">With</TableHead>
              {!done && <TableHead className="w-[26%]">Depends on</TableHead>}
              <TableHead className="w-24 text-right">Amount</TableHead>
              <TableHead className={cn("text-right", done ? "w-[34%]" : "w-40")}>{done ? "What was done" : "Where it stands"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key} className="align-top">
                {!done && <TableCell><Level r={r} /></TableCell>}
                <TableCell className="whitespace-normal">
                  <Title r={r} />
                  {r.detail && <span className="block text-meta text-muted-foreground">{r.detail}</span>}
                  {!done && <span className="block text-meta">{r.why}</span>}
                </TableCell>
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
