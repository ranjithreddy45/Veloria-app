import Link from "next/link";
import { Activity, CalendarClock, ChevronDown, Hash, IndianRupee, Percent } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { drillHref, metricMeaning, metricTone, type DashboardFilter, type DateRange, type MetricTone, type MetricUnit, type MetricValue } from "@/lib/hr-ops/dashboards";
import { currentRange } from "@/lib/hr-ops/dashboard-query";
import { deltaIntent, fmtDelta, fmtValue } from "@/lib/hr-ops/dashboard-format";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";

// ============================================================
// Dashboard numbers (spec 10.5, AC 17). Every number is a link to the list of
// exactly the records it counts, with the same filters. The tile colour says
// what a high number means (proposal 4.5): amber when high is bad, emerald
// when high is good, indigo when it is neither. The line under it is the
// number's one-line meaning; the record count is in the label read aloud.
// ============================================================

const ICON: Record<MetricUnit, React.ReactNode> = {
  COUNT: <Hash className="size-4" />,
  PCT: <Percent className="size-4" />,
  AVG_DAYS: <CalendarClock className="size-4" />,
  PER_HIRE: <IndianRupee className="size-4" />,
};

const ACCENT: Record<MetricTone, "amber" | "emerald" | "indigo"> = { "bad-when-high": "amber", "good-when-high": "emerald", neutral: "indigo" };

export const drillFor = (m: MetricValue, filter: DashboardFilter, extra: { group?: string; previous?: boolean } = {}) => drillHref({ metric: m.key, filter, ...extra });

const records = (n: number) => `${n} record${n === 1 ? "" : "s"}`;

/** "Last month" when the period shown is the current one, otherwise "Month before" (and so on). */
export function previousLabel(range: DateRange, asOf: Date): string {
  if (range.kind === "CUSTOM") return "Period before";
  const isCurrent = currentRange(range.kind, asOf).key === range.key;
  if (range.kind === "DAY") return isCurrent ? "Yesterday" : "Day before";
  if (range.kind === "WEEK") return isCurrent ? "Last week" : "Week before";
  return isCurrent ? "Last month" : "Month before";
}

export function MetricTile({ m, filter, meaning }: { m: MetricValue; filter: DashboardFilter; meaning?: string }) {
  const d = fmtDelta(m);
  const empty = m.value == null;
  const shown = empty ? "—" : fmtValue(m.unit, m.value);
  const sub = empty ? "Starts once there is data" : (meaning ?? metricMeaning(m.key));
  const value = m.snapshot && !empty ? (
    <>
      {shown}
      <span className="ml-1.5 align-middle text-meta font-normal text-muted-foreground">right now</span>
    </>
  ) : (
    shown
  );
  return (
    <Link
      href={drillFor(m, filter)}
      className="block rounded-[var(--look-r-card,22px)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`${m.label}: ${empty ? "no data yet" : shown}${m.snapshot ? " right now" : ""}, ${records(m.refs.length)}. Open the records.`}
    >
      <StatTile
        label={m.label}
        value={value}
        accent={ACCENT[metricTone(m.key)]}
        icon={ICON[m.unit]}
        sub={sub}
        trend={d && !empty ? { text: d.text, tone: d.tone, intent: deltaIntent(m.key, d.tone) } : undefined}
      />
    </Link>
  );
}

/** The headline numbers: a row of tiles, or with `strip` one joined card (the design's strip). */
export function MetricGrid({ metrics, filter, meanings = {}, strip = false }: { metrics: MetricValue[]; filter: DashboardFilter; meanings?: Record<string, string>; strip?: boolean }) {
  if (!metrics.length) return null;
  const tiles = metrics.map((m) => <MetricTile key={m.key} m={m} filter={filter} meaning={meanings[m.key]} />);
  if (strip) return <MetricStrip>{tiles}</MetricStrip>;
  return (
    <div className={`grid grid-cols-2 gap-3 lg:gap-4 ${metrics.length >= 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
      {tiles}
    </div>
  );
}

/**
 * Every other figure, collapsed: "Show all figures (14)". Each row is the
 * figure's name with its meaning underneath, the value (opens the records)
 * and, for figures over a period, the value the period before. Rows stack on
 * a phone; nothing runs off the right edge.
 */
export function MetricTable({ metrics, filter, title = "All figures", open = false }: { metrics: MetricValue[]; filter: DashboardFilter; title?: string; open?: boolean }) {
  if (!metrics.length) return null;
  const before = previousLabel(filter.range, filter.asOf);
  return (
    <details className={`group ${LOOK_CARD}`} open={open || undefined}>
      <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 rounded-[14px] px-[15px] py-3 sm:px-[22px] hover:text-primary group-open:rounded-b-none ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}>
        <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden />
        <span className="group-open:hidden">Show {title.toLowerCase()} ({metrics.length})</span>
        <span className="hidden group-open:inline">{title} ({metrics.length})</span>
      </summary>
      <div className="border-t border-[color:var(--look-rule,var(--border))]">
        <div className="hidden h-[41px] grid-cols-[minmax(0,1fr)_9rem_9rem] items-center gap-3 border-b border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] px-[22px] text-[11.25px] font-[650] uppercase tracking-[0.038em] text-[#756972] dark:text-muted-foreground sm:grid">
          <span>Figure</span>
          <span>Now</span>
          <span>{before}</span>
        </div>
        <ul className="divide-y divide-[color:var(--look-rule,var(--border))]">
          {metrics.map((m) => {
            const empty = m.value == null;
            return (
              <li key={m.key} className="grid gap-1 px-[15px] py-3 sm:grid-cols-[minmax(0,1fr)_9rem_9rem] sm:gap-3 sm:px-[22px]">
                <div className="min-w-0">
                  <p className="text-body font-medium">{m.label}</p>
                  <p className="text-meta text-muted-foreground" title={m.formula}>{metricMeaning(m.key)}</p>
                </div>
                <div className="text-body tabular-nums">
                  <span className="text-meta text-muted-foreground sm:hidden">Now: </span>
                  {empty ? (
                    <span className="text-muted-foreground" title="Starts once there is data">—</span>
                  ) : (
                    <Link className="font-semibold text-primary hover:underline" href={drillFor(m, filter)} aria-label={`${m.label}: ${fmtValue(m.unit, m.value)}, ${records(m.refs.length)}. Open the records.`}>
                      {fmtValue(m.unit, m.value)}
                    </Link>
                  )}
                  {m.groups.filter((g) => g.refs.length).slice(0, 2).map((g) => (
                    <div key={g.key} className="text-meta">
                      <Link className="text-muted-foreground hover:underline" href={drillFor(m, filter, { group: g.key })}>{g.label}: {g.refs.length}</Link>
                    </div>
                  ))}
                </div>
                <div className="text-body tabular-nums">
                  {m.snapshot || !m.previous ? (
                    <span className="text-meta text-muted-foreground">Right now</span>
                  ) : (
                    <>
                      <span className="text-meta text-muted-foreground sm:hidden">{before}: </span>
                      {m.previous.value == null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <Link className="hover:underline" href={drillFor(m, filter, { previous: true })}>{fmtValue(m.unit, m.previous.value)}</Link>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

export function NoFigures({ text }: { text: string }) {
  return (
    <p className={`flex items-center gap-2 px-[15px] py-3.5 text-[13px] text-muted-foreground sm:px-[22px] ${LOOK_CARD}`}>
      <Activity className="size-4" aria-hidden /> {text}
    </p>
  );
}
