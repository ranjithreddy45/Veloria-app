// ============================================================
// /collections: is the team collecting payments on time?
// Owner, 21 Dec 2026: "How is collected and how much is pending and their
// timelines?" Management, Finance and the Head of Sales see every booking; a
// salesperson sees only their own; anyone else sees a plain refusal.
// loadCollections checks invoices:read (with per-person overrides) and decides scope.
// Filters (?person=<userId>&venue=<venueId>) apply in the all-bookings view.
// Drill-downs (owner, 22 Dec 2026: every number opens the rows behind it):
// ?age=8-30 narrows Overdue to one ageing band, ?week=N / ?due=30 narrow
// Coming due to one week bar / the next 30 days, ?show=received and
// ?show=ontime open the lists behind "Collected" and "Paid on time".
// ============================================================

import type * as React from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { loadCollections, type CollectionsData } from "@/lib/finance/collections.server";
import { formatINR } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";
import { SectionCard } from "@/components/ui/list-card";
import { Badge } from "@/components/ui/badge";
import { Table as LookTable, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle, TableRowChevron } from "@/components/ui/table";
import {
  AgeingBands,
  CollectionsTiles,
  GroupTable,
  OverduePill,
  WeekStrip,
  ageHref,
  collectionsLinks,
  dayOfKey,
  monthOfKey,
  weekHref,
} from "@/components/finance/collections-parts";
import { AGE_BANDS, TIMELINE_WEEKS, daysBetweenKeys, inAgeBand, inComingWindow, type ComingWindow } from "@/lib/finance/collections";

export const metadata: Metadata = { title: "Collections · Veloria Grand" };

/** "Coming due" looks this many days ahead. */
const COMING_DAYS = 60;
/** Longest table we draw; the rest is counted below it. */
const MAX_ROWS = 300;

const CARD = `${LOOK_CARD} min-w-0 p-[15px] sm:p-[22px]`;
/** A link inside a sentence: tall enough to tap on a phone. */
const TEXT_LINK = "inline-flex min-h-10 items-center font-semibold text-primary hover:underline sm:min-h-0";
/** A select of the filter row, the height of the buttons beside it. */
const SELECT = "h-10 rounded-[10px] border border-border bg-card px-3 text-[13px] text-foreground outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/40";
/** The soft line under a table that was cut short. */
const MORE = "border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3 text-[12px] text-muted-foreground sm:px-[22px]";

type Row = CollectionsData["overdue"][number] & { result?: CollectionsData["recentDue"][number]["result"] };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 64) || null;

export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<"person" | "venue" | "age" | "week" | "due" | "show", string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const session = await auth();
  const filter = { ownerId: one(sp.person), venueId: one(sp.venue) };
  const data = await loadCollections(session?.user, new Date(), filter);

  if (!data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Collections" />
        <p className="text-[13.5px] text-muted-foreground">You don&apos;t have access to collections.</p>
      </div>
    );
  }

  const all = data.scope === "all";
  const personName = data.filter.ownerId ? (data.choices.people.find((p) => p.id === data.filter.ownerId)?.name ?? "Unknown") : null;
  const venueName = data.filter.venueId ? (data.choices.venues.find((v) => v.id === data.filter.venueId)?.name ?? "Unknown") : null;
  const filtered = !!(personName || venueName);

  /** The page's own URL with one filter changed (null removes it). */
  const withFilter = (change: { person?: string | null; venue?: string | null }) => {
    const q = new URLSearchParams();
    const person = "person" in change ? change.person : data.filter.ownerId;
    const venue = "venue" in change ? change.venue : data.filter.venueId;
    if (person) q.set("person", person);
    if (venue) q.set("venue", venue);
    const s = q.toString();
    return s ? `/collections?${s}` : "/collections";
  };

  // Drill-downs. An unknown value is ignored (the whole list shows).
  const ageKey = AGE_BANDS.some((b) => b.key === one(sp.age)) ? one(sp.age) : null;
  const ageLabel = ageKey ? AGE_BANDS.find((b) => b.key === ageKey)!.label : null;
  const weekNo = Number(one(sp.week));
  const dueDays = Number(one(sp.due));
  const window: ComingWindow | null =
    one(sp.week) !== null && Number.isInteger(weekNo) && weekNo >= 0 && weekNo <= TIMELINE_WEEKS
      ? { week: weekNo }
      : Number.isInteger(dueDays) && dueDays > 0 && dueDays <= 366
        ? { days: dueDays }
        : null;
  const windowLabel = !window
    ? null
    : "days" in window
      ? `due in the next ${window.days} days`
      : window.week === 0
        ? "due this week"
        : window.week === 1
          ? "due next week"
          : window.week >= TIMELINE_WEEKS
            ? `due in ${TIMELINE_WEEKS} weeks or later`
            : `due in week ${window.week + 1}`;
  const show = one(sp.show);
  const overdue = ageKey ? data.overdue.filter((s) => inAgeBand(s, ageKey)) : data.overdue;
  const coming = window ? data.upcoming.filter((s) => inComingWindow(s, window)) : data.upcoming.filter((s) => -s.daysOverdue < COMING_DAYS);
  const links = collectionsLinks(data.todayKey, data.scope);
  /** This page's address with one drill-down removed (keeps the person / venue filter). */
  const without = (key: "age" | "window" | "show", hash: string) => {
    const q = new URLSearchParams();
    if (data.filter.ownerId) q.set("person", data.filter.ownerId);
    if (data.filter.venueId) q.set("venue", data.filter.venueId);
    if (ageKey && key !== "age") q.set("age", ageKey);
    if (window && key !== "window") q.set("days" in window ? "due" : "week", String("days" in window ? window.days : window.week));
    if (show && key !== "show") q.set("show", show);
    const s = q.toString();
    return `/collections${s ? `?${s}` : ""}#${hash}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={all ? "Collections" : "My collections"}
        description={
          all
            ? "Prioritise collections by overdue age and assigned salesperson."
            : "Your bookings only: what has been collected, what is still owed, and when it falls due."
        }
        actions={
          all ? (
            <form method="get" action="/collections" className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <select
                name="person"
                aria-label="Salesperson"
                defaultValue={data.filter.ownerId ?? ""}
                className={`${SELECT} min-w-0 flex-1 sm:max-w-52 sm:flex-none`}
              >
                <option value="">Everyone</option>
                {data.choices.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                name="venue"
                aria-label="Venue"
                defaultValue={data.filter.venueId ?? ""}
                className={`${SELECT} min-w-0 flex-1 sm:max-w-52 sm:flex-none`}
              >
                <option value="">All venues</option>
                {data.choices.venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <button type="submit" className={LOOK_BUTTON}>
                Show
              </button>
            </form>
          ) : undefined
        }
      />

      {all && filtered && (
        <p className="-mt-2 text-[13px] text-muted-foreground">
          Showing {[personName, venueName].filter(Boolean).join(" · ")}.{" "}
          <Link href="/collections" className={TEXT_LINK}>
            Show everyone
          </Link>
        </p>
      )}

      {/* Two tiles per row on a phone (the owner's design); the Dashboard panel keeps one. */}
      <CollectionsTiles todayKey={data.todayKey} collectedMonth={data.collectedMonth} summary={data.summary} links={links} className="max-sm:grid-cols-2 max-sm:gap-3" />

      <div className={CARD}>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <WeekStrip weeks={data.summary.weeks} hrefOf={weekHref} />
          </div>
          <div className="lg:col-span-5">
            <AgeingBands ageing={data.summary.ageing} hrefOf={ageHref} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6">
        {all && (
          <SectionCard
            aria-label="By salesperson"
            title="By salesperson"
            action={
              data.owed.length > 0 ? (
                <span className="text-[12.5px] text-muted-foreground">
                  {data.owed.length} open {data.owed.length === 1 ? "balance" : "balances"} · {formatINR(data.summary.outstanding)} due
                </span>
              ) : undefined
            }
          >
            <GroupTable rows={data.people} firstColumn="Salesperson" hrefOf={(r) => (r.key ? withFilter({ person: r.key }) : null)} />
          </SectionCard>
        )}
        <SectionCard aria-label="By venue" title="By venue">
          <GroupTable rows={data.venues} firstColumn="Venue" hrefOf={all ? (r) => (r.key ? withFilter({ venue: r.key }) : null) : undefined} />
        </SectionCard>
      </div>

      {show === "received" && (
        <SectionCard
          id="received"
          className="scroll-mt-24"
          aria-label="Received this month"
          title={`Received in ${monthOfKey(data.todayKey)}`}
          description={
            <>
              {data.received.length === 0
                ? "No payments received yet this month."
                : `${data.received.length} ${data.received.length === 1 ? "payment" : "payments"} · ${formatINR(data.received.reduce((n, r) => n + r.amount, 0))}, newest first.`}{" "}
              <Link href={without("show", "owed")} className={TEXT_LINK}>
                Hide
              </Link>
            </>
          }
          flush
        >
          {data.received.length > 0 && <ReceivedTable rows={data.received} todayKey={data.todayKey} />}
        </SectionCard>
      )}

      {show === "ontime" && (
        <SectionCard
          id="ontime"
          className="scroll-mt-24"
          aria-label="Paid on time"
          title="Payments due in the last 90 days"
          description={
            <>
              {data.summary.onTime.onTime} on time, {data.summary.onTime.late} late, {data.summary.onTime.unpaid} still unpaid, latest due first.{" "}
              <Link href={without("show", "owed")} className={TEXT_LINK}>
                Hide
              </Link>
            </>
          }
          flush
        >
          {data.recentDue.length > 0 && (
            <StepTable rows={data.recentDue} todayKey={data.todayKey} columns={["due", "invoice", "customer", "step", "person", "paid", "result"]} />
          )}
        </SectionCard>
      )}

      <SectionCard
        id="owed"
        className="scroll-mt-24"
        aria-label="Still to collect"
        title="Still to collect, by booking"
        description={
          data.owed.length === 0
            ? "Nothing is owed. Every invoice in this view is paid in full."
            : `${data.owed.length} ${data.owed.length === 1 ? "booking" : "bookings"} · ${formatINR(data.summary.outstanding)}, most owed first.`
        }
        flush
      >
        {data.owed.length > 0 && <OwedTable rows={data.owed} todayKey={data.todayKey} />}
      </SectionCard>

      <SectionCard
        id="overdue"
        className="scroll-mt-24"
        aria-label="Overdue payments"
        title={`Overdue payments${ageLabel ? `, ${ageLabel} late` : ""}`}
        description={
          <>
            {overdue.length === 0
              ? ageLabel
                ? `Nothing is ${ageLabel} late.`
                : "Nothing is overdue."
              : `${overdue.length} ${overdue.length === 1 ? "payment" : "payments"} · ${formatINR(overdue.reduce((n, r) => n + r.unpaid, 0))}, oldest first.`}
            {ageLabel && (
              <>
                {" "}
                <Link href={without("age", "overdue")} className={TEXT_LINK}>
                  Show all overdue
                </Link>
              </>
            )}
          </>
        }
        flush
      >
        {overdue.length > 0 && (
          <StepTable
            rows={overdue}
            todayKey={data.todayKey}
            columns={["invoice", "customer", "step", "person", "venue", "unpaid", "late", "event"]}
          />
        )}
      </SectionCard>

      <SectionCard
        id="coming"
        className="scroll-mt-24"
        aria-label="Coming due"
        title={`Coming due${windowLabel ? `: ${windowLabel}` : ""}`}
        description={
          <>
            {coming.length === 0
              ? windowLabel
                ? `Nothing is ${windowLabel}.`
                : `Nothing falls due in the next ${COMING_DAYS} days.`
              : `${coming.length} ${coming.length === 1 ? "payment" : "payments"} · ${formatINR(coming.reduce((n, r) => n + r.unpaid, 0))} ${windowLabel ?? `due in the next ${COMING_DAYS} days`}, soonest first.`}
            {windowLabel && (
              <>
                {" "}
                <Link href={without("window", "coming")} className={TEXT_LINK}>
                  Show the next {COMING_DAYS} days
                </Link>
              </>
            )}
          </>
        }
        flush
      >
        {coming.length > 0 && (
          <StepTable rows={coming} todayKey={data.todayKey} columns={["due", "invoice", "customer", "step", "person", "venue", "amount"]} />
        )}
      </SectionCard>

      <p className="text-[12.5px] leading-relaxed text-muted-foreground">
        Paid on time uses the date the payment was paid (or entered). Bookings without an invoice in the CRM are not shown.
      </p>
    </div>
  );
}

type Column = "due" | "invoice" | "customer" | "step" | "person" | "venue" | "unpaid" | "amount" | "late" | "event" | "paid" | "result";

const HEAD: Readonly<Record<Column, string>> = {
  due: "Due date",
  invoice: "Invoice",
  customer: "Customer",
  step: "Payment step",
  person: "Salesperson",
  venue: "Venue",
  unpaid: "Unpaid",
  amount: "Amount",
  late: "Overdue by",
  event: "Event date",
  paid: "Paid on",
  result: "Result",
};

const RIGHT: ReadonlySet<Column> = new Set(["unpaid", "amount"]);
/** The invoice, the customer and the venue share the row's first cell. */
const IN_TITLE: ReadonlySet<Column> = new Set(["invoice", "customer", "venue"]);

/** The first cell of every row: the customer in bold over the invoice number and the venue. */
function Who({ invoiceId, invoiceNumber, customer, venue }: { invoiceId: string | null; invoiceNumber: string | null; customer: string | null; venue?: string | null }) {
  return (
    <RowTitle
      href={invoiceId ? `/invoices/${invoiceId}` : undefined}
      sub={[customer ? invoiceNumber : null, venue].filter(Boolean).join(" · ") || undefined}
    >
      {customer ?? invoiceNumber ?? "–"}
    </RowTitle>
  );
}

function StepTable({ rows, todayKey, columns }: { rows: readonly Row[]; todayKey: string; columns: readonly Column[] }) {
  const shown = rows.slice(0, MAX_ROWS);
  const withVenue = columns.includes("venue");
  const rest = columns.filter((c) => !IN_TITLE.has(c));
  const cell = (r: Row, c: Column): React.ReactNode => {
    switch (c) {
      case "due":
        return dayOfKey(r.dueKey, todayKey);
      case "step":
        return r.step;
      case "person":
        return r.ownerName ?? "No salesperson";
      case "unpaid":
      case "amount":
        return <b>{formatINR(r.unpaid)}</b>;
      case "late":
        return <OverduePill days={r.daysOverdue} />;
      case "paid":
        return r.paidKey ? dayOfKey(r.paidKey, todayKey) : <span className="text-muted-foreground">Not paid</span>;
      case "result":
        return r.result === "on-time" ? (
          <Badge variant="teal" dot>On time</Badge>
        ) : r.result === "late" && r.paidKey ? (
          <Badge variant="gold" dot>{lateBy(r.dueKey, r.paidKey)}</Badge>
        ) : (
          <Badge variant="red" dot>Unpaid</Badge>
        );
      case "event":
        return r.eventOver ? (
          <span className="text-muted-foreground">Event over</span>
        ) : r.eventKey ? (
          dayOfKey(r.eventKey, todayKey)
        ) : (
          "–"
        );
      default:
        return null;
    }
  };
  return (
    <>
      <LookTable>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead>
            {rest.map((c) => (
              <TableHead key={c} className={RIGHT.has(c) ? "text-right" : undefined}>
                {HEAD[c]}
              </TableHead>
            ))}
            <TableHead className="w-[34px]">
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((r, i) => (
            <TableRow key={`${r.invoiceId}:${r.dueKey}:${i}`}>
              <TableCell>
                <Who invoiceId={r.invoiceId} invoiceNumber={r.invoiceNumber} customer={r.customer} venue={withVenue ? r.venueName : null} />
              </TableCell>
              {rest.map((c) => (
                <TableCell key={c} className={RIGHT.has(c) ? "whitespace-nowrap text-right tabular-nums" : "whitespace-nowrap"}>
                  {cell(r, c)}
                </TableCell>
              ))}
              <TableRowChevron href={`/invoices/${r.invoiceId}`} label={`Open invoice ${r.invoiceNumber}`} />
            </TableRow>
          ))}
        </TableBody>
      </LookTable>
      {rows.length > shown.length && (
        <p className={MORE}>
          Showing the first {shown.length} of {rows.length}.
        </p>
      )}
    </>
  );
}

/** "3 days late" between a due day and the day it was paid. */
function lateBy(dueKey: string, paidKey: string): string {
  const d = daysBetweenKeys(dueKey, paidKey);
  return `${d} ${d === 1 ? "day" : "days"} late`;
}

function OwedTable({ rows, todayKey }: { rows: CollectionsData["owed"]; todayKey: string }) {
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <>
      <LookTable>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead>
            <TableHead>Salesperson</TableHead>
            <TableHead>Event date</TableHead>
            <TableHead>Next due</TableHead>
            <TableHead className="text-right">Overdue</TableHead>
            <TableHead className="text-right">Still to collect</TableHead>
            <TableHead className="w-[34px]">
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((r) => (
            <TableRow key={r.invoiceId}>
              <TableCell>
                <Who invoiceId={r.invoiceId} invoiceNumber={r.invoiceNumber} customer={r.customer} venue={r.venueName} />
              </TableCell>
              <TableCell className="whitespace-nowrap">{r.ownerName ?? "No salesperson"}</TableCell>
              <TableCell className="whitespace-nowrap">
                {r.eventOver ? <span className="text-muted-foreground">Event over</span> : r.eventKey ? dayOfKey(r.eventKey, todayKey) : "–"}
              </TableCell>
              <TableCell className="whitespace-nowrap">{dayOfKey(r.nextDueKey, todayKey)}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {r.overdue > 0 ? (
                  <Badge variant="red" dot>{formatINR(r.overdue)}</Badge>
                ) : (
                  <span className="text-muted-foreground">{formatINR(r.overdue)}</span>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                <b>{formatINR(r.unpaid)}</b>
              </TableCell>
              <TableRowChevron href={`/invoices/${r.invoiceId}`} label={`Open invoice ${r.invoiceNumber}`} />
            </TableRow>
          ))}
        </TableBody>
      </LookTable>
      {rows.length > shown.length && <p className={MORE}>Showing the first {shown.length} of {rows.length}.</p>}
    </>
  );
}

function ReceivedTable({ rows, todayKey }: { rows: CollectionsData["received"]; todayKey: string }) {
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <>
      <LookTable>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead>
            <TableHead>Paid on</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="w-[34px]">
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <Who invoiceId={r.invoiceId ?? null} invoiceNumber={r.invoiceNumber ?? null} customer={r.customer} />
              </TableCell>
              <TableCell className="whitespace-nowrap">{dayOfKey(r.dayKey, todayKey)}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                <b>{formatINR(r.amount)}</b>
              </TableCell>
              <TableRowChevron href={r.invoiceId ? `/invoices/${r.invoiceId}` : undefined} label={`Open invoice ${r.invoiceNumber ?? ""}`} />
            </TableRow>
          ))}
        </TableBody>
      </LookTable>
      {rows.length > shown.length && <p className={MORE}>Showing the first {shown.length} of {rows.length}.</p>}
    </>
  );
}
