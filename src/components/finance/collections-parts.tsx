// ============================================================
// Collections: the pieces the dashboard panel and the /collections page share.
// Server-safe (no hooks, no "use client"): every prop is plain data from
// loadCollections (src/lib/finance/collections.server.ts).
//
// Owner, 21 Dec 2026: "How is collected and how much is pending and their
// timelines?" Tiles answer the first two, the week strip the timelines, the
// ageing bands how late the late money is.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CalendarClock, CheckCircle2, Hourglass, Wallet } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { formatINR } from "@/lib/utils";
import { TIMELINE_WEEKS, type CollectionsGroupRow, type CollectionsSummary, type OnTime } from "@/lib/finance/collections";

/** "₹12,45,000", allowed to wrap only after a digit-group comma (a narrow tile never cuts a figure). */
export function Money({ amount }: { amount: number }) {
  const groups = formatINR(Math.round(amount)).split(",");
  return (
    <span className="numeric">
      {groups.map((g, i) => (
        <React.Fragment key={i}>
          {g}
          {i < groups.length - 1 && (
            <>
              ,<wbr />
            </>
          )}
        </React.Fragment>
      ))}
    </span>
  );
}

/** Short Indian figure for small spaces: ₹850, ₹45k, ₹4.2 L, ₹1.3 Cr. */
export function shortRupees(n: number): string {
  const v = Math.round(n);
  if (v >= 1_00_00_000) return `₹${trim(v / 1_00_00_000)} Cr`;
  if (v >= 1_00_000) return `₹${trim(v / 1_00_000)} L`;
  if (v >= 1_000) return `₹${Math.round(v / 1_000)}k`;
  return `₹${v}`;
}
const trim = (x: number) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, ""));

const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const DAY_YEAR = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const keyDate = (key: string) => new Date(`${key}T00:00:00Z`);

/** "December" for an India day key. */
export function monthOfKey(key: string): string {
  return MONTH.format(keyDate(key));
}

/** "24 Dec" (this year) or "24 Dec 2027". */
export function dayOfKey(key: string, todayKey: string): string {
  return (key.slice(0, 4) === todayKey.slice(0, 4) ? DAY : DAY_YEAR).format(keyDate(key));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function onTimeText(t: OnTime): string {
  return t.pct === null ? "–" : `${t.pct}%`;
}

/** The five headline tiles. */
export function CollectionsTiles({
  todayKey,
  collectedMonth,
  summary,
  tileClassName,
}: {
  todayKey: string;
  collectedMonth: number;
  summary: CollectionsSummary;
  tileClassName?: string;
}) {
  const s = summary;
  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
      <StatTile
        label={`Collected · ${monthOfKey(todayKey)}`}
        value={<span title={formatINR(collectedMonth)}>{shortRupees(collectedMonth)}</span>}
        accent="emerald"
        icon={<Wallet className="size-4" />}
        sub="Payments received this month"
        className={tileClassName}
      />
      <StatTile
        label="Still to collect"
        value={<span title={formatINR(s.outstanding)}>{shortRupees(s.outstanding)}</span>}
        accent="gold"
        icon={<Hourglass className="size-4" />}
        sub={`${plural(s.outstandingInvoices, "booking", "bookings")} with money owed`}
        className={tileClassName}
      />
      <StatTile
        label="Overdue now"
        value={<span title={formatINR(s.overdue)}>{shortRupees(s.overdue)}</span>}
        accent="rose"
        icon={<AlertCircle className="size-4" />}
        sub={`${plural(s.overdueSteps, "payment", "payments")} · ${shortRupees(s.overdueAfterEvent)} after the event`}
        className={tileClassName}
      />
      <StatTile
        label="Due next 30 days"
        value={<span title={formatINR(s.dueNext30)}>{shortRupees(s.dueNext30)}</span>}
        accent="cyan"
        icon={<CalendarClock className="size-4" />}
        sub={`${shortRupees(s.dueNext7)} of it this week`}
        className={tileClassName}
      />
      <StatTile
        label="Paid on time"
        value={onTimeText(s.onTime)}
        accent="indigo"
        icon={<CheckCircle2 className="size-4" />}
        sub={
          s.onTime.total
            ? `${s.onTime.onTime} of ${plural(s.onTime.total, "payment", "payments")} due in the last 90 days`
            : "No payments fell due in the last 90 days"
        }
        className={tileClassName}
      />
    </div>
  );
}

function weekLabel(i: number): string {
  if (i === 0) return "This week";
  if (i === 1) return "Next week";
  if (i >= TIMELINE_WEEKS) return "Later";
  return `Week ${i + 1}`;
}

/** Money still to come in, by the week it falls due. */
export function WeekStrip({ weeks }: { weeks: readonly number[] }) {
  const max = Math.max(1, ...weeks);
  return (
    <div>
      <h3 className="text-sm font-bold text-foreground">When the money is due</h3>
      <p className="text-meta text-muted-foreground">Unpaid amounts by the week they fall due. Overdue money is not in these bars.</p>
      <ol className="mt-3 flex h-40 items-end gap-1.5 sm:gap-2" aria-label="Money due by week">
        {weeks.map((amount, i) => (
          <li key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${weekLabel(i)}: ${formatINR(amount)}`}>
            <span className="whitespace-nowrap text-meta font-semibold tabular-nums text-foreground">{amount ? shortRupees(amount) : "–"}</span>
            <span className="flex min-h-0 w-full flex-1 items-end" aria-hidden>
              <span
                className={i === 0 ? "w-full rounded-t-md bg-cyan-500" : i >= TIMELINE_WEEKS ? "w-full rounded-t-md bg-slate-400/60" : "w-full rounded-t-md bg-cyan-500/55"}
                style={{ height: `${amount ? Math.max(4, Math.round((amount / max) * 100)) : 2}%` }}
              />
            </span>
            <span className="w-full text-center text-meta leading-tight text-muted-foreground">{weekLabel(i)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const BAND_BAR: Readonly<Record<string, string>> = {
  "1-7": "bg-amber-400",
  "8-30": "bg-orange-500",
  "31-60": "bg-rose-500",
  "60+": "bg-red-600",
};

/** How late the overdue money is. */
export function AgeingBands({ ageing }: { ageing: CollectionsSummary["ageing"] }) {
  const max = Math.max(1, ...ageing.map((b) => b.amount));
  return (
    <div>
      <h3 className="text-sm font-bold text-foreground">How late is the overdue money</h3>
      <p className="text-meta text-muted-foreground">Days past the due date.</p>
      <ul className="mt-3 flex flex-col gap-2.5">
        {ageing.map((b) => (
          <li key={b.key} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 text-detail">
            <span className="text-muted-foreground">{b.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-muted">
              <span className={`block h-full rounded-full ${BAND_BAR[b.key] ?? "bg-rose-500"}`} style={{ width: `${b.amount ? Math.max(3, Math.round((b.amount / max) * 100)) : 0}%` }} />
            </span>
            <span className="whitespace-nowrap text-right tabular-nums">
              <span className="font-semibold text-foreground" title={formatINR(b.amount)}>{shortRupees(b.amount)}</span>
              <span className="ml-1.5 text-muted-foreground">({b.count})</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const TH = "whitespace-nowrap px-1.5 py-1.5 text-right font-medium sm:px-3";
const TD = "whitespace-nowrap px-1.5 py-2 text-right tabular-nums sm:px-3";

/** One row per salesperson or venue. `hrefOf` makes the name a link (the page's filter). */
export function GroupTable({
  rows,
  firstColumn,
  hrefOf,
}: {
  rows: readonly (CollectionsGroupRow & { name: string })[];
  firstColumn: string;
  hrefOf?: (row: CollectionsGroupRow) => string | null;
}) {
  if (rows.length === 0) return <p className="py-4 text-detail text-muted-foreground">Nothing owed and nothing fell due lately.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-body">
        <thead>
          <tr className="border-b border-border text-left text-meta text-muted-foreground">
            <th scope="col" className="py-1.5 pr-3 font-medium">{firstColumn}</th>
            <th scope="col" className={TH}>Still to collect</th>
            <th scope="col" className={TH}>Overdue</th>
            <th scope="col" className={TH}>Due in 30 days</th>
            <th scope="col" className={TH}>Paid on time</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const href = hrefOf?.(r) ?? null;
            return (
              <tr key={r.key ?? "none"} className="border-b border-border/50 last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-medium text-foreground">
                  {href ? (
                    <Link href={href} className="hover:underline">
                      {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </th>
                <td className={`${TD} font-semibold`}>{formatINR(r.outstanding)}</td>
                <td className={TD}>
                  <span className={r.overdue > 0 ? "font-semibold text-rose-500 dark:text-rose-400" : "text-muted-foreground"}>{formatINR(r.overdue)}</span>
                  {r.overdueSteps > 0 && <span className="ml-1.5 text-muted-foreground">({r.overdueSteps})</span>}
                </td>
                <td className={TD}>{formatINR(r.dueNext30)}</td>
                <td className={TD} title={r.onTime.total ? `${r.onTime.onTime} on time, ${r.onTime.late} late, ${r.onTime.unpaid} still unpaid` : undefined}>
                  {onTimeText(r.onTime)}
                  {r.onTime.total > 0 && <span className="ml-1.5 text-muted-foreground">({r.onTime.onTime}/{r.onTime.total})</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** "Overdue by N days": amber up to 30 days, red after. */
export function OverduePill({ days }: { days: number }) {
  const red = days > 30;
  return (
    <span
      className={
        red
          ? "inline-flex whitespace-nowrap rounded-full bg-red-500/15 px-2 py-0.5 text-meta font-semibold text-red-600 ring-1 ring-red-500/30 dark:text-red-400"
          : "inline-flex whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-meta font-semibold text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-400"
      }
    >
      {plural(days, "day", "days")}
    </span>
  );
}
