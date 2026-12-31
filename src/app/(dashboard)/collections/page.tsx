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

const CARD = "rounded-2xl border border-border bg-card p-4 sm:p-5";
const TH = "whitespace-nowrap px-2 py-1.5 font-medium sm:px-3";
const TD = "whitespace-nowrap px-2 py-2 sm:px-3";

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
        <PageHeader eyebrow="Finance" title="Collections" />
        <p className="text-body text-muted-foreground">You don&apos;t have access to collections.</p>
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
        eyebrow={
          <span>
            FINANCE · <span className="numeric">{formatINR(data.summary.outstanding)}</span> still to collect
          </span>
        }
        title={all ? "Collections" : "My collections"}
        description={
          all
            ? "What has been collected, what is still owed, when it falls due, and whether customers pay on time."
            : "Your bookings only: what has been collected, what is still owed, and when it falls due."
        }
      />

      {all && (
        <form method="get" action="/collections" className={`${CARD} flex flex-wrap items-end gap-3`}>
          <label className="flex min-w-48 flex-col gap-1 text-meta font-medium text-muted-foreground">
            Salesperson
            <select
              name="person"
              defaultValue={data.filter.ownerId ?? ""}
              className="rounded-xl border border-border bg-background px-3 py-2 text-body text-foreground"
            >
              <option value="">Everyone</option>
              {data.choices.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-48 flex-col gap-1 text-meta font-medium text-muted-foreground">
            Venue
            <select
              name="venue"
              defaultValue={data.filter.venueId ?? ""}
              className="rounded-xl border border-border bg-background px-3 py-2 text-body text-foreground"
            >
              <option value="">All venues</option>
              {data.choices.venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-xl bg-primary px-4 py-2 text-body font-semibold text-primary-foreground hover:opacity-90">
            Show
          </button>
          {filtered && (
            <p className="text-detail text-muted-foreground">
              Showing {[personName, venueName].filter(Boolean).join(" · ")}.{" "}
              <Link href="/collections" className="font-medium text-primary hover:underline">
                Show everyone
              </Link>
            </p>
          )}
        </form>
      )}

      <CollectionsTiles todayKey={data.todayKey} collectedMonth={data.collectedMonth} summary={data.summary} links={links} />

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

      <div className="grid grid-cols-1 gap-5">
        {all && (
          <section className={CARD} aria-label="By salesperson">
            <h2 className="text-base font-bold text-foreground">By salesperson</h2>
            <GroupTable rows={data.people} firstColumn="Salesperson" hrefOf={(r) => (r.key ? withFilter({ person: r.key }) : null)} />
          </section>
        )}
        <section className={CARD} aria-label="By venue">
          <h2 className="text-base font-bold text-foreground">By venue</h2>
          <GroupTable rows={data.venues} firstColumn="Venue" hrefOf={all ? (r) => (r.key ? withFilter({ venue: r.key }) : null) : undefined} />
        </section>
      </div>

      {show === "received" && (
        <section id="received" className={`${CARD} scroll-mt-24`} aria-label="Received this month">
          <h2 className="text-base font-bold text-foreground">Received in {monthOfKey(data.todayKey)}</h2>
          <p className="text-meta text-muted-foreground">
            {data.received.length === 0
              ? "No payments received yet this month."
              : `${data.received.length} ${data.received.length === 1 ? "payment" : "payments"} · ${formatINR(data.received.reduce((n, r) => n + r.amount, 0))}, newest first.`}{" "}
            <Link href={without("show", "owed")} className="font-medium text-primary hover:underline">
              Hide
            </Link>
          </p>
          {data.received.length > 0 && <ReceivedTable rows={data.received} todayKey={data.todayKey} />}
        </section>
      )}

      {show === "ontime" && (
        <section id="ontime" className={`${CARD} scroll-mt-24`} aria-label="Paid on time">
          <h2 className="text-base font-bold text-foreground">Payments due in the last 90 days</h2>
          <p className="text-meta text-muted-foreground">
            {data.summary.onTime.onTime} on time, {data.summary.onTime.late} late, {data.summary.onTime.unpaid} still unpaid, latest due first.{" "}
            <Link href={without("show", "owed")} className="font-medium text-primary hover:underline">
              Hide
            </Link>
          </p>
          {data.recentDue.length > 0 && (
            <StepTable rows={data.recentDue} todayKey={data.todayKey} columns={["due", "invoice", "customer", "step", "person", "paid", "result"]} />
          )}
        </section>
      )}

      <section id="owed" className={`${CARD} scroll-mt-24`} aria-label="Still to collect">
        <h2 className="text-base font-bold text-foreground">Still to collect, by booking</h2>
        <p className="text-meta text-muted-foreground">
          {data.owed.length === 0
            ? "Nothing is owed."
            : `${data.owed.length} ${data.owed.length === 1 ? "booking" : "bookings"} · ${formatINR(data.summary.outstanding)}, most owed first.`}
        </p>
        {data.owed.length > 0 && <OwedTable rows={data.owed} todayKey={data.todayKey} />}
      </section>

      <section id="overdue" className={`${CARD} scroll-mt-24`} aria-label="Overdue payments">
        <h2 className="text-base font-bold text-foreground">Overdue payments{ageLabel ? `, ${ageLabel} late` : ""}</h2>
        <p className="text-meta text-muted-foreground">
          {overdue.length === 0
            ? ageLabel
              ? `Nothing is ${ageLabel} late.`
              : "Nothing is overdue."
            : `${overdue.length} ${overdue.length === 1 ? "payment" : "payments"} · ${formatINR(overdue.reduce((n, r) => n + r.unpaid, 0))}, oldest first.`}
          {ageLabel && (
            <>
              {" "}
              <Link href={without("age", "overdue")} className="font-medium text-primary hover:underline">
                Show all overdue
              </Link>
            </>
          )}
        </p>
        {overdue.length > 0 && (
          <StepTable
            rows={overdue}
            todayKey={data.todayKey}
            columns={["invoice", "customer", "step", "person", "venue", "unpaid", "late", "event"]}
          />
        )}
      </section>

      <section id="coming" className={`${CARD} scroll-mt-24`} aria-label="Coming due">
        <h2 className="text-base font-bold text-foreground">Coming due{windowLabel ? `: ${windowLabel}` : ""}</h2>
        <p className="text-meta text-muted-foreground">
          {coming.length === 0
            ? windowLabel
              ? `Nothing is ${windowLabel}.`
              : `Nothing falls due in the next ${COMING_DAYS} days.`
            : `${coming.length} ${coming.length === 1 ? "payment" : "payments"} · ${formatINR(coming.reduce((n, r) => n + r.unpaid, 0))} ${windowLabel ?? `due in the next ${COMING_DAYS} days`}, soonest first.`}
          {windowLabel && (
            <>
              {" "}
              <Link href={without("window", "coming")} className="font-medium text-primary hover:underline">
                Show the next {COMING_DAYS} days
              </Link>
            </>
          )}
        </p>
        {coming.length > 0 && (
          <StepTable rows={coming} todayKey={data.todayKey} columns={["due", "invoice", "customer", "step", "person", "venue", "amount"]} />
        )}
      </section>

      <p className="text-detail text-muted-foreground">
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

function StepTable({ rows, todayKey, columns }: { rows: readonly Row[]; todayKey: string; columns: readonly Column[] }) {
  const shown = rows.slice(0, MAX_ROWS);
  const cell = (r: Row, c: Column): React.ReactNode => {
    switch (c) {
      case "due":
        return dayOfKey(r.dueKey, todayKey);
      case "invoice":
        return (
          <Link href={`/invoices/${r.invoiceId}`} className="font-medium text-primary hover:underline">
            {r.invoiceNumber}
          </Link>
        );
      case "customer":
        return r.customer ?? "–";
      case "step":
        return r.step;
      case "person":
        return r.ownerName ?? "No salesperson";
      case "venue":
        return r.venueName ?? "–";
      case "unpaid":
        return <span className="font-semibold">{formatINR(r.unpaid)}</span>;
      case "amount":
        return <span className="font-semibold">{formatINR(r.unpaid)}</span>;
      case "late":
        return <OverduePill days={r.daysOverdue} />;
      case "paid":
        return r.paidKey ? dayOfKey(r.paidKey, todayKey) : <span className="text-muted-foreground">Not paid</span>;
      case "result":
        return r.result === "on-time" ? (
          <span className="font-semibold text-emerald-600 dark:text-emerald-400">On time</span>
        ) : r.result === "late" && r.paidKey ? (
          <span className="font-semibold text-amber-700 dark:text-amber-400">{lateBy(r.dueKey, r.paidKey)}</span>
        ) : (
          <span className="font-semibold text-rose-600 dark:text-rose-400">Unpaid</span>
        );
      case "event":
        return r.eventOver ? (
          <span className="text-muted-foreground">Event over</span>
        ) : r.eventKey ? (
          dayOfKey(r.eventKey, todayKey)
        ) : (
          "–"
        );
    }
  };
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-body">
        <thead>
          <tr className="border-b border-border text-left text-meta text-muted-foreground">
            {columns.map((c) => (
              <th key={c} scope="col" className={RIGHT.has(c) ? `${TH} text-right` : TH}>
                {HEAD[c]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={`${r.invoiceId}:${r.dueKey}:${i}`} className="border-b border-border/50 last:border-0">
              {columns.map((c) => (
                <td key={c} className={RIGHT.has(c) ? `${TD} text-right tabular-nums` : TD}>
                  {cell(r, c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown.length && (
        <p className="mt-2 text-meta text-muted-foreground">
          Showing the first {shown.length} of {rows.length}.
        </p>
      )}
    </div>
  );
}

/** "3 days late" between a due day and the day it was paid. */
function lateBy(dueKey: string, paidKey: string): string {
  const d = daysBetweenKeys(dueKey, paidKey);
  return `${d} ${d === 1 ? "day" : "days"} late`;
}

function Table({ head, right, children, more }: { head: string[]; right: ReadonlySet<number>; children: React.ReactNode; more?: React.ReactNode }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-body">
        <thead>
          <tr className="border-b border-border text-left text-meta text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} scope="col" className={right.has(i) ? `${TH} text-right` : TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {more}
    </div>
  );
}

const ROW_CLASS = "border-b border-border/50 last:border-0";

function OwedTable({ rows, todayKey }: { rows: CollectionsData["owed"]; todayKey: string }) {
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <Table
      head={["Invoice", "Customer", "Salesperson", "Venue", "Still to collect", "Overdue", "Next due", "Event date"]}
      right={new Set([4, 5])}
      more={rows.length > shown.length && <p className="mt-2 text-meta text-muted-foreground">Showing the first {shown.length} of {rows.length}.</p>}
    >
      {shown.map((r) => (
        <tr key={r.invoiceId} className={ROW_CLASS}>
          <td className={TD}>
            <Link href={`/invoices/${r.invoiceId}`} className="font-medium text-primary hover:underline">
              {r.invoiceNumber}
            </Link>
          </td>
          <td className={TD}>{r.customer ?? "–"}</td>
          <td className={TD}>{r.ownerName ?? "No salesperson"}</td>
          <td className={TD}>{r.venueName ?? "–"}</td>
          <td className={`${TD} text-right font-semibold tabular-nums`}>{formatINR(r.unpaid)}</td>
          <td className={`${TD} text-right tabular-nums`}>
            <span className={r.overdue > 0 ? "font-semibold text-rose-500 dark:text-rose-400" : "text-muted-foreground"}>{formatINR(r.overdue)}</span>
          </td>
          <td className={TD}>{dayOfKey(r.nextDueKey, todayKey)}</td>
          <td className={TD}>{r.eventOver ? <span className="text-muted-foreground">Event over</span> : r.eventKey ? dayOfKey(r.eventKey, todayKey) : "–"}</td>
        </tr>
      ))}
    </Table>
  );
}

function ReceivedTable({ rows, todayKey }: { rows: CollectionsData["received"]; todayKey: string }) {
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <Table
      head={["Paid on", "Invoice", "Customer", "Amount"]}
      right={new Set([3])}
      more={rows.length > shown.length && <p className="mt-2 text-meta text-muted-foreground">Showing the first {shown.length} of {rows.length}.</p>}
    >
      {shown.map((r) => (
        <tr key={r.id} className={ROW_CLASS}>
          <td className={TD}>{dayOfKey(r.dayKey, todayKey)}</td>
          <td className={TD}>
            {r.invoiceId ? (
              <Link href={`/invoices/${r.invoiceId}`} className="font-medium text-primary hover:underline">
                {r.invoiceNumber}
              </Link>
            ) : (
              "–"
            )}
          </td>
          <td className={TD}>{r.customer ?? "–"}</td>
          <td className={`${TD} text-right font-semibold tabular-nums`}>{formatINR(r.amount)}</td>
        </tr>
      ))}
    </Table>
  );
}
