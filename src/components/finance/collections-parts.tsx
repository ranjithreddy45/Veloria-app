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
import { Badge } from "@/components/ui/badge";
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

export type TileKey = "collected" | "outstanding" | "overdue" | "due30" | "onTime";

/**
 * Where each tile, week bar and ageing band leads: the list its number was
 * summed from (owner, 22 Dec 2026). The same addresses from the dashboard
 * panel and from /collections itself, so a click always lands on the rows.
 * `scope` "own" = a salesperson's own bookings: the payments list can't be
 * narrowed to one person, so their "Collected" opens their own list here.
 */
export function collectionsLinks(todayKey: string, scope: "all" | "own"): Record<TileKey, string> {
  return {
    collected: scope === "all" ? `/payments?from=${todayKey.slice(0, 8)}01&to=${todayKey}` : "/collections?show=received#received",
    outstanding: "/collections#owed",
    overdue: "/collections#overdue",
    due30: "/collections?due=30#coming",
    onTime: "/collections?show=ontime#ontime",
  };
}
export const weekHref = (week: number) => `/collections?week=${week}#coming`;
export const ageHref = (key: string) => `/collections?age=${encodeURIComponent(key)}#overdue`;

/** A whole tile or row that opens its list; keeps the tile's own look. */
const TILE_LINK = "block h-full rounded-[22px] outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/60";

function Linked({ href, children, label }: { href?: string; children: React.ReactNode; label?: string }) {
  return href ? (
    <Link href={href} className={TILE_LINK} aria-label={label}>
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

/** The five headline tiles. */
export function CollectionsTiles({
  todayKey,
  collectedMonth,
  summary,
  tileClassName,
  className,
  links,
}: {
  todayKey: string;
  collectedMonth: number;
  summary: CollectionsSummary;
  tileClassName?: string;
  /** Extra classes for the grid itself, e.g. "max-sm:grid-cols-2" for two tiles per row on a phone. */
  className?: string;
  /** Each tile opens its list when given. */
  links?: Partial<Record<TileKey, string>>;
}) {
  const s = summary;
  return (
    <div className={`grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5 ${className ?? ""}`}>
      <Linked href={links?.collected}>
      <StatTile
        label={`Collected · ${monthOfKey(todayKey)}`}
        value={<span title={formatINR(collectedMonth)}>{shortRupees(collectedMonth)}</span>}
        accent="emerald"
        icon={<Wallet className="size-4" />}
        sub="Payments received this month"
        className={`h-full ${tileClassName ?? ""}`}
      />
      </Linked>
      <Linked href={links?.outstanding}>
      <StatTile
        label="Still to collect"
        value={<span title={formatINR(s.outstanding)}>{shortRupees(s.outstanding)}</span>}
        accent="gold"
        icon={<Hourglass className="size-4" />}
        sub={`${plural(s.outstandingInvoices, "booking", "bookings")} with money owed`}
        className={`h-full ${tileClassName ?? ""}`}
      />
      </Linked>
      <Linked href={links?.overdue}>
      <StatTile
        label="Overdue now"
        value={<span title={formatINR(s.overdue)}>{shortRupees(s.overdue)}</span>}
        accent="rose"
        icon={<AlertCircle className="size-4" />}
        sub={`${plural(s.overdueSteps, "payment", "payments")} · ${shortRupees(s.overdueAfterEvent)} after the event`}
        className={`h-full ${tileClassName ?? ""}`}
      />
      </Linked>
      <Linked href={links?.due30}>
      <StatTile
        label="Due next 30 days"
        value={<span title={formatINR(s.dueNext30)}>{shortRupees(s.dueNext30)}</span>}
        accent="cyan"
        icon={<CalendarClock className="size-4" />}
        sub={`${shortRupees(s.dueNext7)} of it this week`}
        className={`h-full ${tileClassName ?? ""}`}
      />
      </Linked>
      <Linked href={links?.onTime}>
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
        className={`h-full ${tileClassName ?? ""}`}
      />
      </Linked>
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
export function WeekStrip({ weeks, hrefOf }: { weeks: readonly number[]; hrefOf?: (week: number) => string }) {
  const max = Math.max(1, ...weeks);
  return (
    <div>
      <h3 className="text-sm font-bold text-foreground">When the money is due</h3>
      <p className="text-meta text-muted-foreground">Unpaid amounts by the week they fall due. Overdue money is not in these bars.</p>
      <ol className="mt-3 flex h-40 items-end gap-1.5 sm:gap-2" aria-label="Money due by week">
        {weeks.map((amount, i) => (
          <li key={i} className="flex h-full min-w-0 flex-1" title={`${weekLabel(i)}: ${formatINR(amount)}`}>
            <BarCell href={amount && hrefOf ? hrefOf(i) : undefined} label={`${weekLabel(i)}: ${formatINR(amount)}`}>
              <span className="whitespace-nowrap text-meta font-semibold tabular-nums text-foreground">{amount ? shortRupees(amount) : "–"}</span>
              <span className="flex min-h-0 w-full flex-1 items-end" aria-hidden>
                <span
                  className={i === 0 ? "w-full rounded-t-md bg-cyan-500" : i >= TIMELINE_WEEKS ? "w-full rounded-t-md bg-slate-400/60" : "w-full rounded-t-md bg-cyan-500/55"}
                  style={{ height: `${amount ? Math.max(4, Math.round((amount / max) * 100)) : 2}%` }}
                />
              </span>
              <span className="w-full text-center text-meta leading-tight text-muted-foreground">{weekLabel(i)}</span>
            </BarCell>
          </li>
        ))}
      </ol>
    </div>
  );
}

const BAR_CELL = "flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1";

/** One week's column: a link to that week's payments when it has any. */
function BarCell({ href, label, children }: { href?: string; label: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} aria-label={label} className={`${BAR_CELL} rounded-md outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary/60`}>
      {children}
    </Link>
  ) : (
    <span className={BAR_CELL}>{children}</span>
  );
}

const BAND_BAR: Readonly<Record<string, string>> = {
  "1-7": "bg-amber-400",
  "8-30": "bg-orange-500",
  "31-60": "bg-rose-500",
  "60+": "bg-red-600",
};

/** How late the overdue money is. */
export function AgeingBands({ ageing, hrefOf }: { ageing: CollectionsSummary["ageing"]; hrefOf?: (key: string) => string }) {
  const max = Math.max(1, ...ageing.map((b) => b.amount));
  return (
    <div>
      <h3 className="text-sm font-bold text-foreground">How late is the overdue money</h3>
      <p className="text-meta text-muted-foreground">Days past the due date.</p>
      <ul className="mt-3 flex flex-col gap-2.5">
        {ageing.map((b) => {
          const href = b.count > 0 && hrefOf ? hrefOf(b.key) : undefined;
          const row = "grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 text-detail";
          const inner = (
            <>
            <span className={href ? "font-medium text-primary" : "text-muted-foreground"}>{b.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-muted">
              <span className={`block h-full rounded-full ${BAND_BAR[b.key] ?? "bg-rose-500"}`} style={{ width: `${b.amount ? Math.max(3, Math.round((b.amount / max) * 100)) : 0}%` }} />
            </span>
            <span className="whitespace-nowrap text-right tabular-nums">
              <span className="font-semibold text-foreground" title={formatINR(b.amount)}>{shortRupees(b.amount)}</span>
              <span className="ml-1.5 text-muted-foreground">({b.count})</span>
            </span>
            </>
          );
          return (
            <li key={b.key}>
              {href ? (
                <Link href={href} className={`${row} -mx-1.5 min-h-10 rounded-md px-1.5 py-0.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary/60 sm:min-h-0`}>
                  {inner}
                </Link>
              ) : (
                <div className={row}>{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const TH = "whitespace-nowrap px-1.5 py-1.5 text-right font-[650] sm:px-3";
const TD = "whitespace-nowrap px-1.5 py-2 text-right tabular-nums sm:px-3";
/** A figure or name in the table that opens its rows: 40px tall on a phone. */
const CELL_LINK = "inline-flex min-h-10 items-center hover:underline sm:min-h-0";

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
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-[color:var(--look-rule,var(--border))] text-left text-[11.25px] uppercase tracking-[0.038em] text-muted-foreground">
            <th scope="col" className="py-1.5 pr-3 font-[650]">{firstColumn}</th>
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
              <tr key={r.key ?? "none"} className="border-b border-[color:var(--look-rule,var(--border))] last:border-0">
                <th scope="row" className="py-2.5 pr-3 text-left font-[620] text-foreground">
                  {href ? (
                    <Link href={href} className={CELL_LINK}>
                      {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </th>
                <td className={`${TD} font-semibold`}>
                  <Cell href={href && r.outstanding > 0 ? drill(href, "", "owed") : null}>{formatINR(r.outstanding)}</Cell>
                </td>
                <td className={TD}>
                  <Cell href={href && r.overdue > 0 ? drill(href, "", "overdue") : null}>
                    <span className={r.overdue > 0 ? "font-semibold text-rose-700 dark:text-rose-400" : "text-muted-foreground"}>{formatINR(r.overdue)}</span>
                    {r.overdueSteps > 0 && <span className="ml-1.5 text-muted-foreground">({r.overdueSteps})</span>}
                  </Cell>
                </td>
                <td className={TD}>
                  <Cell href={href && r.dueNext30 > 0 ? drill(href, "due=30", "coming") : null}>{formatINR(r.dueNext30)}</Cell>
                </td>
                <td className={TD} title={r.onTime.total ? `${r.onTime.onTime} on time, ${r.onTime.late} late, ${r.onTime.unpaid} still unpaid` : undefined}>
                  <Cell href={href && r.onTime.total > 0 ? drill(href, "show=ontime", "ontime") : null}>
                    {onTimeText(r.onTime)}
                    {r.onTime.total > 0 && <span className="ml-1.5 text-muted-foreground">({r.onTime.onTime}/{r.onTime.total})</span>}
                  </Cell>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The row's filter address plus one drill-down ("due=30") and the section to land on. */
function drill(href: string, extra: string, hash: string): string {
  const base = href.split("#")[0]!;
  const withExtra = extra ? `${base}${base.includes("?") ? "&" : "?"}${extra}` : base;
  return `${withExtra}#${hash}`;
}

/** A table figure that opens its rows; plain text when there is nothing to open. */
function Cell({ href, children }: { href: string | null; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={CELL_LINK}>
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

/** "Overdue by N days": amber up to 30 days, red after. */
export function OverduePill({ days }: { days: number }) {
  return (
    <Badge variant={days > 30 ? "red" : "gold"} dot className="whitespace-nowrap">
      {plural(days, "day", "days")}
    </Badge>
  );
}
