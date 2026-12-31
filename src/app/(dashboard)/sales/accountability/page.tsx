import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import { PageHeader } from "@/components/layout/page-header";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { formatIstDay, formatIstTime } from "@/lib/home/ist";
import { loadBoard, type LeadRow, type MissedRow } from "@/lib/sales-ops/board.server";
import { LEADER_ACTIONS, reasonLabel } from "@/lib/sales-ops/rules";
import { cn, formatINR } from "@/lib/utils";
import { ActButton, FillValuesButton } from "./_components/act-button";
import { salesGate } from "./_components/gate";

export const metadata = { title: "Sales accountability · Veloria Grand" };
export const dynamic = "force-dynamic";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// What the Head of Sales has to act on, and what was done about it day by day.
export default async function SalesAccountabilityPage() {
  const no = await salesGate();
  if (no) return no;
  const b = await loadBoard();
  const today = b.days[0]?.count;
  const canFill = b.noValue.filter((l) => (l.value ?? 0) > 0).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Sales accountability" description="Missed follow-ups, deleted leads and unpaid wins, with a record of what was done about each." />

      <Card>
        <CardContent className="space-y-6 p-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
            <Figure label="Missed follow-ups waiting" n={b.waiting.length} bad href="#missed" />
            <Figure label="Acted on today" n={today?.acted ?? 0} href="#days" />
            <Figure label="Deleted leads to review" n={b.deleted.total} bad href="/sales/accountability/deleted" />
            <Figure label="Won without payment" n={b.unpaid.length} bad href="#unpaid" />
          </dl>
        </CardContent>
      </Card>

      <Card id="missed" className="scroll-mt-20">
        <CardContent className="space-y-4 p-5">
          <Head title="Missed follow-ups" n={b.waiting.length}>
            Nobody called the customer or wrote a note within 3 hours. Nearest event first.
          </Head>
          <Missed rows={b.waiting} empty="Nothing is waiting." />
          {b.acted.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <h3 className="text-body font-semibold">
                Acted on, customer not contacted yet <span className="font-normal text-muted-foreground">{b.acted.length}</span>
              </h3>
              <p className="text-body text-muted-foreground">These come back to the list after two days.</p>
              <Missed rows={b.acted} />
            </div>
          )}
          {b.overdue.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <h3 className="text-body font-semibold">All overdue follow-ups, by salesperson</h3>
              <p className="text-body text-muted-foreground">The list above holds the last 7 days and leads with an event in the next 60 days. These numbers include the older ones.</p>
              <ul className="flex flex-wrap gap-2">
                {b.overdue.map((o) => (
                  <li key={o.ownerId || "none"}>
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/leads?scope=all&due=overdue&owner=${o.ownerId || "NONE"}`}>
                        {o.owner} <span className="tabular-nums text-muted-foreground">{o.n}</span>
                      </Link>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="days" className="scroll-mt-20">
        <CardContent className="space-y-4 p-5">
          <Head title="Day by day">Acted on = somebody recorded what they did. A changed date alone is not counted.</Head>
          {b.days.length === 0 ? (
            <p className="text-body text-muted-foreground">The record starts with the first missed follow-up.</p>
          ) : (
            <ul className="divide-y text-body">
              {b.days.map((d, i) => (
                <li key={d.key.toISOString()} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2">
                  <span className={cn(i === 0 && "font-semibold")}>{i === 0 ? "Today" : formatIstDay(d.key)}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {d.count.acted} acted on, {d.count.contacted} contacted by the salesperson, {d.count.waiting} waiting
                    {d.count.late > 0 && <span className="font-semibold text-destructive">, {d.count.late} over a day</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {b.doneToday.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <h3 className="text-body font-semibold">Done today</h3>
              <ul className="divide-y text-body">
                {b.doneToday.map((a) => (
                  <li key={a.id} className="py-2">
                    <p>
                      <Link href={`/leads/${a.leadId}`} className="font-medium underline-offset-4 hover:underline">{a.customer}</Link>
                      <span className="text-muted-foreground"> · {reasonLabel(LEADER_ACTIONS, a.kind)} · {a.by ?? "Someone"}, {formatIstTime(a.at)}</span>
                    </p>
                    {a.note && <p className="break-words text-muted-foreground">{a.note}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <Head title="Deleted leads to review" n={b.deleted.total}>
            {b.deleted.total === 0
              ? "Every deleted lead has been reviewed."
              : `${b.deleted.talked} had a call of 2 minutes or more and no other lead. None is erased until it is reviewed.`}
          </Head>
          {b.deleted.total > 0 && (
            <Button asChild>
              <Link href="/sales/accountability/deleted">Review deleted leads</Link>
            </Button>
          )}
        </CardContent>
      </Card>

      <Card id="unpaid" className="scroll-mt-20">
        <CardContent className="space-y-4 p-5">
          <Head title="Won without payment" n={b.unpaid.length}>
            Won since 1 October with no payment recorded and no reason that still holds. Open the lead to give one.
          </Head>
          <Leads rows={b.unpaid} empty="Every Won lead has a payment or a reason." when="Won" />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Head title="Quoted without a value" n={b.noValue.length}>
              Open leads at Proposal sent or Negotiation, or with an approved quotation, and no expected value.
            </Head>
            {canFill > 0 && <FillValuesButton n={canFill} />}
          </div>
          <Leads rows={b.noValue} empty="Every quoted lead has a value." when="Event" />
        </CardContent>
      </Card>
    </div>
  );
}

function Head({ title, n, children }: { title: string; n?: number; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h2 className="text-title font-semibold">
        {title} {n ? <span className="font-normal tabular-nums text-muted-foreground">{n}</span> : null}
      </h2>
      <p className="text-body text-muted-foreground">{children}</p>
    </div>
  );
}

function Figure({ label, n, bad, href }: { label: string; n: number; bad?: boolean; href: string }) {
  return (
    <div>
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd className="text-display font-semibold tabular-nums">
        <Link href={href} className="underline-offset-4 hover:underline">
          <span className={cn(bad && n > 0 && "text-destructive")}>{n}</span>
        </Link>
      </dd>
    </div>
  );
}

function Missed({ rows, empty }: { rows: MissedRow[]; empty?: string }) {
  if (rows.length === 0) return empty ? <p className="text-body text-muted-foreground">{empty}</p> : null;
  return (
    <ul className="divide-y">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-body">
          <div className="min-w-0 flex-1 basis-64 space-y-0.5">
            <p className="flex flex-wrap items-center gap-2">
              <Link href={`/leads/${r.leadId}`} className="font-medium underline-offset-4 hover:underline">{r.customer}</Link>
              {r.late && <Badge variant="destructive">Over a day</Badge>}
            </p>
            <p className="text-muted-foreground">
              {r.owner} · due {formatFollowUp(r.dueAt)}
              {r.eventDate && ` · event ${formatIstDay(r.eventDate)}`}
              {r.value ? ` · ${formatINR(r.value)}` : ""}
            </p>
            {r.last && (
              <p className="break-words text-muted-foreground">
                {reasonLabel(LEADER_ACTIONS, r.last.kind)}, {r.last.by ?? "someone"}, {formatIstDay(r.last.at)}: {r.last.note}
              </p>
            )}
          </div>
          <ActButton itemId={r.id} customer={r.customer} again={!!r.last} />
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 10;

function Leads({ rows, empty, when }: { rows: LeadRow[]; empty: string; when: string }) {
  if (rows.length === 0) return <p className="text-body text-muted-foreground">{empty}</p>;
  const line = (r: LeadRow) => (
    <li key={r.leadId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2 text-body">
      <span className="min-w-0">
        <Link href={`/leads/${r.leadId}`} className="font-medium underline-offset-4 hover:underline">{r.customer}</Link>
        <span className="text-muted-foreground"> · {r.owner}{r.detail ? ` · ${r.detail}` : ""}</span>
      </span>
      <span className="tabular-nums text-muted-foreground">
        {r.at && `${when} ${formatIstDay(r.at)}`}
        {r.value ? `${r.at ? " · " : ""}${formatINR(r.value)}` : ""}
      </span>
    </li>
  );
  return (
    <>
      <ul className="divide-y">{rows.slice(0, SHOWN).map(line)}</ul>
      {rows.length > SHOWN && (
        <details>
          <summary className="cursor-pointer text-body font-medium text-primary">Show {plural(rows.length - SHOWN, "more lead")}</summary>
          <ul className="divide-y">{rows.slice(SHOWN).map(line)}</ul>
        </details>
      )}
    </>
  );
}
