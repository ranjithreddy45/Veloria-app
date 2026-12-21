import Link from "next/link";
import { Activity, CalendarClock, Hash, IndianRupee, Percent } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import { drillHref, type DashboardFilter, type MetricUnit, type MetricValue } from "@/lib/hr-ops/dashboards";
import { deltaIntent, fmtDelta, fmtValue } from "@/lib/hr-ops/dashboard-format";

// ============================================================
// Dashboard numbers (spec 10.5, AC 17). Every number is a link to the list of
// exactly the records it counts, with the same filters. A point-in-time
// figure says so; a flow figure shows the previous period beside it.
// ============================================================

const ICON: Record<MetricUnit, React.ReactNode> = {
  COUNT: <Hash className="size-4" />,
  PCT: <Percent className="size-4" />,
  AVG_DAYS: <CalendarClock className="size-4" />,
  PER_HIRE: <IndianRupee className="size-4" />,
};

export const drillFor = (m: MetricValue, filter: DashboardFilter, extra: { group?: string; previous?: boolean } = {}) => drillHref({ metric: m.key, filter, ...extra });

export function MetricTile({ m, filter }: { m: MetricValue; filter: DashboardFilter }) {
  const d = fmtDelta(m);
  const sub = m.snapshot ? `Point in time · ${m.refs.length} record${m.refs.length === 1 ? "" : "s"}` : `${m.refs.length} record${m.refs.length === 1 ? "" : "s"}`;
  return (
    <Link href={drillFor(m, filter)} className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${m.label}: ${fmtValue(m.unit, m.value)}. Open the records.`}>
      <StatTile label={m.label} value={fmtValue(m.unit, m.value)} accent={m.unit === "PCT" ? "emerald" : m.unit === "COUNT" ? "indigo" : "cyan"} icon={ICON[m.unit]} sub={sub} trend={d ? { text: d.text, tone: d.tone, intent: deltaIntent(m.key, d.tone) } : undefined} />
    </Link>
  );
}

export function MetricGrid({ metrics, filter }: { metrics: MetricValue[]; filter: DashboardFilter }) {
  if (!metrics.length) return null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {metrics.map((m) => <MetricTile key={m.key} m={m} filter={filter} />)}
    </div>
  );
}

/** The detail figures as a table: value, previous period, records, and how it is counted. */
export function MetricTable({ metrics, filter, title = "All figures" }: { metrics: MetricValue[]; filter: DashboardFilter; title?: string }) {
  if (!metrics.length) return null;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[760px] text-body">
        <caption className="px-3 pt-3 text-left text-copy font-medium">{title}</caption>
        <thead className="border-b text-left text-meta text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Figure</th>
            <th className="px-3 py-2 font-medium">Value</th>
            <th className="px-3 py-2 font-medium">Previous period</th>
            <th className="px-3 py-2 font-medium">How it is counted</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => (
            <tr key={m.key} className="border-b align-top last:border-0 hover:bg-muted/40">
              <td className="px-3 py-2 font-medium">{m.label}</td>
              <td className="px-3 py-2 tabular-nums">
                <Link className="hover:underline" href={drillFor(m, filter)}>{fmtValue(m.unit, m.value)}</Link>
                <span className="text-meta text-muted-foreground"> · {m.refs.length} record{m.refs.length === 1 ? "" : "s"}</span>
                {m.groups.filter((g) => g.refs.length).slice(0, 4).map((g) => (
                  <div key={g.key} className="text-meta">
                    <Link className="text-muted-foreground hover:underline" href={drillFor(m, filter, { group: g.key })}>{g.label}: {g.refs.length}</Link>
                  </div>
                ))}
              </td>
              <td className="px-3 py-2 tabular-nums">
                {m.snapshot || !m.previous ? (
                  <span className="text-muted-foreground">Point in time</span>
                ) : (
                  <Link className="hover:underline" href={drillFor(m, filter, { previous: true })}>{fmtValue(m.unit, m.previous.value)}</Link>
                )}
              </td>
              <td className="px-3 py-2 text-meta text-muted-foreground">{m.formula}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function NoFigures({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-detail text-muted-foreground">
      <Activity className="size-4" aria-hidden /> {text}
    </p>
  );
}
