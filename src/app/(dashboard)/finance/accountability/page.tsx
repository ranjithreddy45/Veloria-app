import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/layout/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortRupees } from "@/lib/finance-ops/checks";
import { dayLabel } from "@/lib/finance-ops/forecast";
import { HISTORY_GROUPS, pickMonth, type HistoryGroup } from "@/lib/finance-ops/accountability";
import { loadAccountability, loadHistory, type HeldRow, type HistoryRow, type PersonRow } from "@/lib/finance-ops/server/accountability";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney } from "@/lib/finance-ops/server/money";
import { MoneyOff, monthTitle, NotForYou } from "../money/_components/money-bits";

export const metadata = { title: "Finance accountability · Veloria Grand" };
export const dynamic = "force-dynamic";

type Search = { month?: string; person?: string; kind?: string; q?: string; page?: string };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

// Who holds what, who acted in time, and everything that was done, by whom and
// when. Everything here is read from what is already recorded.
export default async function FinanceAccountabilityPage({ searchParams }: { searchParams: Promise<Record<keyof Search, string | string[] | undefined>> }) {
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) return <MoneyOff />;
  if (!canSeeMoney(actor)) return <NotForYou />;
  const raw = await searchParams;
  const now = new Date();
  const month = pickMonth(one(raw.month), now);
  const kind = one(raw.kind);
  const f = { month, person: one(raw.person), group: kind && kind in HISTORY_GROUPS ? kind : undefined, text: one(raw.q), page: Number(one(raw.page) ?? 1) };
  const [view, history] = await Promise.all([loadAccountability(month, now), loadHistory(f)]);

  const current = pickMonth(undefined, now);
  const prev = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const href = (over: Partial<Record<"month" | "person" | "kind" | "q" | "page", string>>) => {
    const p = new URLSearchParams();
    const all = { month: month === current ? undefined : month, person: f.person, kind: f.group, q: f.text, ...over };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/finance/accountability?${s}` : "/finance/accountability";
  };
  const late = view.held.filter((h) => h.late).length;
  const filtered = !!(f.person || f.group || f.text);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Finance accountability"
        description={`Who is holding what, who acted on time, and everything that was done. ${monthTitle(month)}.`}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={href({ month: prev, page: undefined })}>Previous month</Link>
            </Button>
            {month !== current && (
              <Button variant="outline" size="sm" asChild>
                <Link href={href({ month: undefined, page: undefined })}>This month</Link>
              </Button>
            )}
          </div>
        }
      />

      <Card>
        <CardContent className="space-y-3 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-title font-semibold">Who is holding what now</h2>
            <span className="text-meta text-muted-foreground">
              {view.held.length} open{late ? <span className="font-semibold text-destructive">, {late} late</span> : null}
            </span>
          </div>
          {view.held.length === 0 ? <p className="text-body text-muted-foreground">Nothing is waiting on anyone.</p> : <Held rows={view.held} />}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-5">
          <h2 className="text-title font-semibold">By person, {monthTitle(month)}</h2>
          <People rows={view.people} hrefFor={(id) => href({ person: id, page: undefined })} />
          <p className="text-meta text-muted-foreground">
            On time means someone called, asked, gave a date, explained or closed the item before its deadline. It does not depend on when the customer pays. Time spent waiting for a person counts against that person, not Finance.
            On-time counts start on {dayLabel(view.since)}, when Finance controls began.
          </p>
        </CardContent>
      </Card>

      <Card id="history">
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-title font-semibold">Full history, {monthTitle(month)}</h2>
            <span className="text-meta text-muted-foreground">
              {history.total} {history.total === 1 ? "entry" : "entries"}
            </span>
          </div>
          <form action="/finance/accountability" className="flex flex-wrap items-end gap-3">
            {month !== current && <input type="hidden" name="month" value={month} />}
            <Pick name="person" label="Person" value={f.person} all="Everyone" options={history.people.map((p) => [p.id, p.name])} />
            <Pick name="kind" label="What" value={f.group} all="Everything" options={Object.entries(HISTORY_GROUPS)} />
            <label className="min-w-[200px] flex-1 space-y-1 text-meta font-medium">
              <span>Event, vendor, invoice or receipt</span>
              <Input name="q" defaultValue={f.text} placeholder="Search the history" />
            </label>
            <Button type="submit">Show</Button>
            {filtered && (
              <Button variant="ghost" asChild>
                <Link href={href({ person: undefined, kind: undefined, q: undefined, page: undefined })}>Clear</Link>
              </Button>
            )}
          </form>
          {history.rows.length === 0 ? (
            <p className="text-body text-muted-foreground">{filtered ? "Nothing matches. Clear the filters to see everything." : "Nothing was recorded this month."}</p>
          ) : (
            <History rows={history.rows} />
          )}
          {history.cut && <p className="text-meta text-muted-foreground">Only the latest 5,000 records of each kind are searched for this month.</p>}
          {history.pages > 1 && (
            <div className="flex items-center justify-between text-meta">
              {history.page > 1 ? <Link className="text-primary underline-offset-4 hover:underline" href={`${href({ page: String(history.page - 1) })}#history`}>Newer</Link> : <span />}
              <span className="text-muted-foreground">Page {history.page} of {history.pages}</span>
              {history.page < history.pages ? <Link className="text-primary underline-offset-4 hover:underline" href={`${href({ page: String(history.page + 1) })}#history`}>Older</Link> : <span />}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const amount = (n: number | null) => (n == null ? null : shortRupees(n));

function Held({ rows }: { rows: HeldRow[] }) {
  const state = (r: HeldRow) => <span className={r.late ? "font-semibold text-destructive" : "text-muted-foreground"}>{r.state}</span>;
  const title = (r: HeldRow) => (r.link ? <Link href={r.link} className="font-medium underline-offset-4 hover:underline">{r.title}</Link> : <span className="font-medium">{r.title}</span>);
  return (
    <>
      <ul className="divide-y sm:hidden">
        {rows.map((r) => (
          <li key={r.key} className="space-y-1 py-3 text-body">
            <div className="flex justify-between gap-3">
              {title(r)}
              {r.amount != null && <span className="font-semibold tabular-nums">{amount(r.amount)}</span>}
            </div>
            {r.detail && <p className="text-meta text-muted-foreground">{r.detail}</p>}
            <p className="text-meta">
              <span className="font-medium">{r.holder}</span> · {state(r)}
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead>With</TableHead>
              <TableHead className="w-1/2">What</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">Where it stands</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-semibold">{r.holder}</TableCell>
                <TableCell className="whitespace-normal">
                  {title(r)}
                  {r.detail && <span className="block text-meta text-muted-foreground">{r.detail}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{amount(r.amount) ?? "—"}</TableCell>
                <TableCell className="text-right">{state(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function People({ rows, hrefFor }: { rows: PersonRow[]; hrefFor: (id: string) => string }) {
  const name = (p: PersonRow) => (p.key.startsWith("team:") ? p.name : <Link href={`${hrefFor(p.key)}#history`} className="underline-offset-4 hover:underline">{p.name}</Link>);
  const judged = (p: PersonRow) => p.onTime + p.late + p.overdue;
  const bad = (n: number, word: string) => (n ? <span className="font-semibold text-destructive">{n} {word}</span> : null);
  const time = (p: PersonRow) =>
    judged(p) || p.open ? (
      <span>
        {judged(p) ? `${p.onTime} of ${judged(p)}` : "None due yet"}
        <span className="block text-meta">
          {bad(p.late, "late")}
          {p.late && p.overdue ? ", " : null}
          {bad(p.overdue, "not acted on")}
        </span>
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  const waited = (p: PersonRow) =>
    p.waits ? (
      <span>
        {p.waited}
        <span className="block text-meta text-muted-foreground">
          {p.waits} {p.waits === 1 ? "time" : "times"}
          {p.stillWaiting ? `, ${p.stillWaiting} still waiting` : ""}
        </span>
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  return (
    <>
      <ul className="divide-y sm:hidden">
        {rows.map((p) => (
          <li key={p.key} className="space-y-2 py-3 text-body">
            <p className="font-semibold">
              {name(p)} <span className="text-meta font-normal text-muted-foreground">{p.roles}</span>
            </p>
            <dl className="grid grid-cols-2 gap-2 text-body">
              <Pair label="Acted on time">{time(p)}</Pair>
              <Pair label="Holding now">{p.holding}</Pair>
              <Pair label="Kept others waiting">{waited(p)}</Pair>
              <Pair label="Things done">{p.actions}</Pair>
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead className="text-right">Acted on time</TableHead>
              <TableHead className="text-right">Holding now</TableHead>
              <TableHead className="text-right">Kept others waiting</TableHead>
              <TableHead className="text-right">Things done</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => (
              <TableRow key={p.key}>
                <TableCell className="font-semibold">
                  {name(p)}
                  <span className="block text-meta font-normal text-muted-foreground">{p.roles}</span>
                </TableCell>
                <TableCell className="text-right">{time(p)}</TableCell>
                <TableCell className="text-right tabular-nums">{p.holding}</TableCell>
                <TableCell className="text-right">{waited(p)}</TableCell>
                <TableCell className="text-right tabular-nums">{p.actions}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Pick({ name, label, value, all, options }: { name: string; label: string; value?: string; all: string; options: [string, string][] }) {
  return (
    <label className="space-y-1 text-meta font-medium">
      <span className="block">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="h-9 max-w-[220px] rounded-md border border-input bg-background px-3 text-body">
        <option value="">{all}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

/** Newest first, under a heading for each day. */
function History({ rows }: { rows: HistoryRow[] }) {
  const days: { day: string; rows: HistoryRow[] }[] = [];
  for (const r of rows) {
    if (days.at(-1)?.day !== r.day) days.push({ day: r.day, rows: [] });
    days.at(-1)!.rows.push(r);
  }
  return (
    <div className="space-y-5">
      {days.map((d) => (
        <section key={d.day}>
          <h3 className="text-meta font-semibold text-muted-foreground">{dayLabel(d.day)}</h3>
          <ul className="divide-y">
            {d.rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-2.5 text-body sm:flex-row sm:gap-4">
                <span className="shrink-0 text-meta tabular-nums text-muted-foreground sm:w-20 sm:pt-0.5">{r.time}</span>
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-semibold">{r.by}</span>{" "}
                    <span className={isBlocked(r.group) ? "font-semibold text-destructive" : undefined}>{r.what.charAt(0).toLowerCase() + r.what.slice(1)}</span>
                  </p>
                  {r.about && (
                    <p className="text-meta text-muted-foreground">
                      {r.link ? <Link href={r.link} className="underline-offset-4 hover:underline">{r.about}</Link> : r.about}
                    </p>
                  )}
                  {r.note && <p className="text-meta">{isBlocked(r.group) ? r.note : `“${r.note}”`}</p>}
                </div>
                {r.amount != null && <span className="shrink-0 font-semibold tabular-nums">{amount(r.amount)}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const isBlocked = (g: HistoryGroup) => g === "blocked";
