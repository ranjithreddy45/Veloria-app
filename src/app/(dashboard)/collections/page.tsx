// ============================================================
// /collections: is the team collecting payments on time?
// Owner, 21 Dec 2026: "How is collected and how much is pending and their
// timelines?" Management, Finance and the Head of Sales see every booking; a
// salesperson sees only their own; anyone else sees a plain refusal.
// loadCollections checks invoices:read (with per-person overrides) and decides scope.
// Filters (?person=<userId>&venue=<venueId>) apply in the all-bookings view.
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
  dayOfKey,
} from "@/components/finance/collections-parts";

export const metadata: Metadata = { title: "Collections · Veloria Grand" };

/** "Coming due" looks this many days ahead. */
const COMING_DAYS = 60;
/** Longest table we draw; the rest is counted below it. */
const MAX_ROWS = 300;

const CARD = "rounded-2xl border border-border bg-card p-4 sm:p-5";
const TH = "whitespace-nowrap px-2 py-1.5 font-medium sm:px-3";
const TD = "whitespace-nowrap px-2 py-2 sm:px-3";

type Row = CollectionsData["overdue"][number];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 64) || null;

export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ person?: string | string[]; venue?: string | string[] }>;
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

  const coming = data.upcoming.filter((s) => -s.daysOverdue < COMING_DAYS);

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

      <CollectionsTiles todayKey={data.todayKey} collectedMonth={data.collectedMonth} summary={data.summary} />

      <div className={CARD}>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <WeekStrip weeks={data.summary.weeks} />
          </div>
          <div className="lg:col-span-5">
            <AgeingBands ageing={data.summary.ageing} />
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

      <section className={CARD} aria-label="Overdue payments">
        <h2 className="text-base font-bold text-foreground">Overdue payments</h2>
        <p className="text-meta text-muted-foreground">
          {data.overdue.length === 0 ? "Nothing is overdue." : `${data.overdue.length} ${data.overdue.length === 1 ? "payment" : "payments"}, oldest first.`}
        </p>
        {data.overdue.length > 0 && (
          <StepTable
            rows={data.overdue}
            todayKey={data.todayKey}
            columns={["invoice", "customer", "step", "person", "venue", "unpaid", "late", "event"]}
          />
        )}
      </section>

      <section className={CARD} aria-label="Coming due">
        <h2 className="text-base font-bold text-foreground">Coming due</h2>
        <p className="text-meta text-muted-foreground">
          {coming.length === 0
            ? `Nothing falls due in the next ${COMING_DAYS} days.`
            : `${coming.length} ${coming.length === 1 ? "payment" : "payments"} due in the next ${COMING_DAYS} days, soonest first.`}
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

type Column = "due" | "invoice" | "customer" | "step" | "person" | "venue" | "unpaid" | "amount" | "late" | "event";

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
