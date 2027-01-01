"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, PieChart, Pie, Cell,
} from "recharts";
import { format, parseISO } from "date-fns";
import { Face, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOOK_LINK, LOOK_TAB, LOOK_TAB_OFF, LOOK_TAB_ON } from "@/lib/ui/workspace-look";

// ============================================================
// The BD CRM dashboard's body, laid out to the owner's design of 1 Jan 2027:
// the acquisition funnel beside the period's owner enquiries, one joined strip
// of the other headline numbers, then the executives' table and the rest.
// Every figure is the analytics action's own: nothing is counted here.
// ============================================================

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────
interface EmployeeRow {
  userId: string; name: string;
  leadsCold: number; leadsCampaign: number; leadsTotal: number;
  dealsCreated: number; dealsQualified: number; dealsWon: number; dealsLost: number;
  callsMade: number; notesFollowups: number; siteVisitsDone: number; taskScore: number;
}

interface Analytics {
  range: { key: string; label: string; from: string; to: string };
  totals: {
    leadsCold: number; leadsCampaign: number; leadsTotal: number;
    dealsCreated: number; dealsQualified: number; dealsWon: number; dealsLost: number;
    callsMade: number; notesFollowups: number; siteVisitsDone: number;
    taskScore: number; wonValue: number; lostValue: number;
  };
  employees: EmployeeRow[];
  leaderboard: { userId: string; name: string; taskScore: number }[];
  leadSources: { source: string; label: string; count: number }[];
  funnel: { key: string; label: string; count: number }[];
  lossReasons: { reason: string; label: string; count: number; value: number }[];
  conversion: { leadToQualified: number; qualifiedToWon: number; winRate: number };
  pipelineTrend: { date: string; leads: number; dealsCreated: number; qualified: number; won: number; lost: number }[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
const pct = (n: number) => `${Math.round(n * 100)}%`;
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/** The design has no violet or indigo: wine first, then its rose, teal, blue and gold. */
const WINE = "var(--chart-1, #842749)";
const SOURCE_COLORS: Record<string, string> = {
  COLD_CALL: WINE,
  REFERRAL: "#c2748c",
  WEBSITE: "#249a77",
  WALK_IN: "#528ac8",
  SOCIAL_MEDIA: "#d99225",
  BROKER: "#b08143",
  OTHER: "#918793",
};
/** The five lines of the trend chart and their legend dots. */
const TREND_COLORS = { leads: WINE, dealsCreated: "#d99225", qualified: "#528ac8", won: "#249a77", lost: "#df596e" } as const;

/** The design's bar colours, in order: wine, rose, teal, then rose again. */
const BAR_TONES = ["bg-[#842749] dark:bg-[#b5446c]", "bg-[#c2748c]", "bg-[#4f9686]", "bg-[#c2748c]"];

// ─────────────────────────────────────────────────────────────────────────────
// One funnel stage: its name, a bar against the first stage, its count and the
// share that came through from the stage before.
// ─────────────────────────────────────────────────────────────────────────────
function FunnelRow({ label, count, maxCount, convPct, index, last }: { label: string; count: number; maxCount: number; convPct: string; index: number; last: boolean }) {
  const w = maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;
  const tone = last ? BAR_TONES[0] : BAR_TONES[index % BAR_TONES.length];
  return (
    <div className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto] items-center gap-x-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto] sm:gap-x-5">
      <span className="truncate text-[13px] font-[570] text-foreground">{label}</span>
      <span className="h-[10px] overflow-hidden rounded-full bg-muted" aria-hidden>
        {count > 0 && <span className={`block h-full rounded-full transition-[width] duration-700 ${tone}`} style={{ width: `${Math.max(2, w)}%` }} />}
      </span>
      <span className="flex items-baseline justify-end gap-2 tabular-nums">
        <b className="min-w-6 text-right text-[13px] font-[680] text-foreground">{count.toLocaleString("en-IN")}</b>
        <span className="w-10 text-right text-[12px] text-muted-foreground">{convPct}</span>
      </span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Employee Performance — tab pills + horizontal bars with numbers on right
// ─────────────────────────────────────────────────────────────────────────────
const EMP_METRICS: { key: keyof EmployeeRow; label: string }[] = [
  { key: "leadsTotal",     label: "Leads" },
  { key: "dealsCreated",   label: "Deals created" },
  { key: "dealsQualified", label: "Qualified" },
  { key: "dealsWon",       label: "Won" },
  { key: "dealsLost",      label: "Lost" },
  { key: "callsMade",      label: "Calls" },
  { key: "notesFollowups", label: "Notes / follow-ups" },
  { key: "siteVisitsDone", label: "Site visits" },
  { key: "taskScore",      label: "Task score" },
];

function EmployeePerformance({ employees }: { employees: EmployeeRow[] }) {
  const [activeKey, setActiveKey] = useState<keyof EmployeeRow>("leadsTotal");

  const sorted = useMemo(
    () =>
      [...employees]
        .map((e) => ({ userId: e.userId, name: e.name.split(" ").slice(0, 2).join(" "), value: Number(e[activeKey]) || 0 }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 12),
    [employees, activeKey]
  );
  const maxVal = sorted[0]?.value || 1;

  return (
    <div className="flex h-full flex-col gap-4">
      {/* One pill per measure */}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Measure to compare">
        {EMP_METRICS.map((m) => (
          <button
            key={m.key}
            onClick={() => setActiveKey(m.key)}
            type="button"
            aria-pressed={activeKey === m.key}
            className={`${LOOK_TAB} max-sm:h-10 ${activeKey === m.key ? LOOK_TAB_ON : LOOK_TAB_OFF}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Names, bars and numbers */}
      <div className="flex-1 space-y-2.5">
        {sorted.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-muted-foreground">No activity in this period. Pick a longer period above to compare executives.</p>
        ) : (
          sorted.map((row) => {
            const w = maxVal > 0 ? Math.round((row.value / maxVal) * 100) : 0;
            return (
              <div key={row.userId} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_2.5rem] items-center gap-x-3">
                <span className="truncate text-[13px] text-foreground">{row.name}</span>
                <span className="h-[10px] overflow-hidden rounded-full bg-muted" aria-hidden>
                  {row.value > 0 && <span className={`block h-full rounded-full transition-[width] duration-500 ${BAR_TONES[0]}`} style={{ width: `${Math.max(2, w)}%` }} />}
                </span>
                <b className="text-right text-[13px] font-[680] tabular-nums text-foreground">{row.value.toLocaleString("en-IN")}</b>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tooltip for line chart
// ─────────────────────────────────────────────────────────────────────────────
function TrendTooltip({ active, payload, label }: { active?: boolean; payload?: { color: string; name: string; value: number }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  let lbl = label ?? "";
  try { lbl = format(parseISO(lbl), "d MMM"); } catch {}
  return (
    <div className="rounded-xl border border-border bg-card/95 p-2.5 shadow-xl text-xs backdrop-blur">
      <p className="text-muted-foreground font-semibold mb-1.5 text-[11px]">{lbl}</p>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2 py-0.5">
          <span className="size-1.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
          <span className="text-muted-foreground capitalize text-[11px]">{p.name}</span>
          <span className="ml-auto font-bold text-foreground tabular-nums">{p.value}</span>
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main exported component
// ─────────────────────────────────────────────────────────────────────────────
export function BdDashboardClient({ data: a }: { data: Analytics }) {
  const t = a.totals;
  const funnelMax = a.funnel[0]?.count || 1;
  const totalSources = a.leadSources.reduce((s, x) => s + x.count, 0) || 1;

  // Sparkline data — daily trend for each metric
  const trend = a.pipelineTrend;
  const sparkLeads       = trend.map((d) => d.leads);

  // x-axis date labels for pipeline chart
  const trendChart = useMemo(() => {
    const pts = trend.length > 31
      ? trend.filter((_, i) => i % Math.ceil(trend.length / 31) === 0)
      : trend;
    return pts.map((d) => ({
      ...d,
      lbl: (() => { try { return format(parseISO(d.date), "d MMM"); } catch { return d.date; } })(),
    }));
  }, [trend]);

  // The period's enquiries in up to six equal steps, for the small bars beside the funnel.
  const leadSteps = (() => {
    if (sparkLeads.length === 0) return [] as number[];
    const size = Math.max(1, Math.ceil(sparkLeads.length / 6));
    const out: number[] = [];
    for (let i = 0; i < sparkLeads.length; i += size) out.push(sparkLeads.slice(i, i + size).reduce((x, y) => x + y, 0));
    return out;
  })();
  const stepMax = Math.max(1, ...leadSteps);
  const ranked = a.leaderboard.filter((l) => l.taskScore > 0);

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {/* ── The funnel, and the period's owner enquiries ─────────────────── */}
      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(309px,1fr)]">
        <SectionCard
          title="Acquisition funnel"
          description={
            <>
              Lead to qualified <b className="font-[650] text-foreground">{pct(a.conversion.leadToQualified)}</b> · Qualified to won{" "}
              <b className="font-[650] text-foreground">{pct(a.conversion.qualifiedToWon)}</b>
            </>
          }
        >
          <div className="space-y-[18px] pt-1">
            {a.funnel.map((row, i) => {
              const prev = i > 0 ? a.funnel[i - 1].count : 0;
              const convPct = i === 0 ? "100%" : prev > 0 ? `${Math.round((row.count / prev) * 100)}%` : "0%";
              return <FunnelRow key={row.key} label={row.label} count={row.count} maxCount={funnelMax} convPct={convPct} index={i} last={i === a.funnel.length - 1} />;
            })}
          </div>
        </SectionCard>

        <SectionCard title="Owner enquiries">
          <p className="font-serif text-[40px] font-[540] leading-none tracking-[-0.04em] tabular-nums text-primary">{t.leadsTotal.toLocaleString("en-IN")}</p>
          <p className="mt-2.5 text-[13px] text-muted-foreground">
            {a.range.label} · {t.leadsCold.toLocaleString("en-IN")} cold · {t.leadsCampaign.toLocaleString("en-IN")} campaign
          </p>
          {leadSteps.some((v) => v > 0) ? (
            <div className="mt-5 flex h-[80px] items-end gap-[7px]" role="img" aria-label={`Enquiries through ${a.range.label}: ${leadSteps.join(", ")}`}>
              {leadSteps.map((v, i) => (
                <span
                  key={i}
                  className={`min-w-0 flex-1 rounded-t-[5px] ${v === stepMax ? "bg-[#842749] dark:bg-[#b5446c]" : "bg-[#f4d8e3] dark:bg-primary/25"}`}
                  style={{ height: `${Math.max(6, Math.round((v / stepMax) * 100))}%` }}
                />
              ))}
            </div>
          ) : (
            <p className="mt-5 rounded-[10px] bg-muted/60 px-3 py-4 text-center text-[13px] text-muted-foreground">No enquiries in this period yet.</p>
          )}
          <Link href="/bd/leads" className={`${LOOK_LINK} mt-4 min-h-10`}>
            Leads
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </SectionCard>
      </div>

      {/* ── The other headline numbers, joined ───────────────────────────── */}
      <MetricStrip className="sm:grid-flow-row sm:grid-cols-4 sm:gap-y-[18px]">
        <StatTile label="Deals created" value={t.dealsCreated} sub={a.range.label} />
        <StatTile label="Qualified" value={t.dealsQualified} sub={`${pct(a.conversion.leadToQualified)} of leads`} />
        <StatTile label="Won" value={t.dealsWon} sub={`${pct(a.conversion.winRate)} win rate`} />
        <StatTile label="Lost" value={t.dealsLost} sub={t.lostValue > 0 ? `${inr(t.lostValue)} total value` : a.range.label} />
        <StatTile label="Calls made" value={t.callsMade} sub={a.range.label} />
        <StatTile label="Notes / follow-ups" value={t.notesFollowups} sub={a.range.label} />
        <StatTile label="Site visits" value={t.siteVisitsDone} sub={a.range.label} />
        <StatTile label="Task score" value={t.taskScore} sub={`Total points · ${a.range.label}`} />
      </MetricStrip>

      {/* ── The executives, one row each ─────────────────────────────────── */}
      <SectionCard title="Employee performance" description={`Every BD executive's numbers for ${a.range.label}.`} flush>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>BD executive</TableHead>
              {["Leads", "Deals", "Won", "Lost", "Calls", "Notes", "Visits", "Score"].map((h) => (
                <TableHead key={h} className="text-right">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {a.employees.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                  No activity in this period. Pick a longer period above, or log the first call on a lead.
                </TableCell>
              </TableRow>
            ) : (
              a.employees.map((e) => (
                <TableRow key={e.userId}>
                  <TableCell>
                    <span className="flex min-w-[9rem] items-center gap-[11px]">
                      <Face name={e.name} seed={e.userId} />
                      <b className="truncate font-[620]">{e.name}</b>
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{e.leadsTotal}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.dealsCreated}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{e.dealsWon}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-rose-700 dark:text-rose-400">{e.dealsLost}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.callsMade}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.notesFollowups}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.siteVisitsDone}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <b>{e.taskScore}</b>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </SectionCard>

      {/* ── Compare on one measure  |  Leaderboard ───────────────────────── */}
      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(309px,1fr)]">
        <SectionCard title="Compare executives" description="Pick one measure to rank the team on.">
          <EmployeePerformance employees={a.employees} />
        </SectionCard>

        <SectionCard
          title="Leaderboard · Task score"
          flush
          action={
            <Link href="/bd/reports" className={`${LOOK_LINK} min-h-10`}>
              View all
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          }
        >
          {ranked.length === 0 ? (
            <p className="px-[15px] pb-[18px] text-[13px] text-muted-foreground sm:px-[22px] sm:pb-[22px]">No points awarded yet in this period.</p>
          ) : (
            <ol className="max-h-[420px] overflow-y-auto">
              {a.leaderboard.slice(0, 10).map((l, i) => (
                <li key={l.userId} className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3 sm:px-[22px]">
                  <span className={`w-5 shrink-0 text-center text-[12px] font-[650] tabular-nums ${i < 3 ? "text-[#b08143]" : "text-muted-foreground"}`}>{i + 1}</span>
                  <Face name={l.name} seed={l.userId} />
                  <span className="min-w-0 flex-1 truncate text-[13.7px] font-[620] text-foreground">{l.name}</span>
                  <b className="text-[14px] font-[680] tabular-nums text-foreground">{l.taskScore.toLocaleString("en-IN")}</b>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>

      {/* ── Pipeline trend  |  Leads by source ───────────────────────────── */}
      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(309px,1fr)]">
        <SectionCard
          title="Pipeline trend"
          action={
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {[
                { key: "leads", color: TREND_COLORS.leads, label: "Leads" },
                { key: "dealsCreated", color: TREND_COLORS.dealsCreated, label: "Deals created" },
                { key: "qualified", color: TREND_COLORS.qualified, label: "Qualified" },
                { key: "won", color: TREND_COLORS.won, label: "Won" },
                { key: "lost", color: TREND_COLORS.lost, label: "Lost" },
              ].map((l) => (
                <span key={l.key} className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <span className="size-2 rounded-full" style={{ backgroundColor: l.color }} />
                  {l.label}
                </span>
              ))}
            </div>
          }
        >
          {trendChart.every((d) => d.leads === 0) ? (
            <div className="flex h-44 items-center justify-center text-[13px] text-muted-foreground">No trend data for this period.</div>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={trendChart} margin={{ left: -16, right: 8, top: 4, bottom: 4 }}>
                <CartesianGrid stroke="rgba(120,100,110,0.14)" strokeDasharray="3 3" />
                <XAxis dataKey="lbl" tick={{ fontSize: 11, fill: "#857a81" }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 11, fill: "#857a81" }} axisLine={false} tickLine={false} />
                <Tooltip content={<TrendTooltip />} />
                <Line type="monotone" dataKey="leads"        name="Leads"        stroke={TREND_COLORS.leads} strokeWidth={2} dot={{ r: 2, fill: TREND_COLORS.leads }} />
                <Line type="monotone" dataKey="dealsCreated" name="Deals Created" stroke={TREND_COLORS.dealsCreated} strokeWidth={2} dot={{ r: 2, fill: TREND_COLORS.dealsCreated }} />
                <Line type="monotone" dataKey="qualified"    name="Qualified"    stroke={TREND_COLORS.qualified} strokeWidth={2} dot={{ r: 2, fill: TREND_COLORS.qualified }} />
                <Line type="monotone" dataKey="won"          name="Won"          stroke={TREND_COLORS.won} strokeWidth={2} dot={{ r: 2, fill: TREND_COLORS.won }} />
                <Line type="monotone" dataKey="lost"         name="Lost"         stroke={TREND_COLORS.lost} strokeWidth={2} dot={{ r: 2, fill: TREND_COLORS.lost }} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </SectionCard>

        <SectionCard title="Leads by source">
          {a.leadSources.length === 0 ? (
            <p className="py-4 text-center text-[13px] text-muted-foreground">No leads in this period, so there is no source to show.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              {/* Donut with the total in the middle */}
              <div className="relative shrink-0">
                <PieChart width={130} height={130}>
                  <Pie data={a.leadSources} dataKey="count" cx={65} cy={65} innerRadius={42} outerRadius={60} strokeWidth={0}>
                    {a.leadSources.map((s) => (
                      <Cell key={s.source} fill={SOURCE_COLORS[s.source] ?? WINE} />
                    ))}
                  </Pie>
                </PieChart>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[19px] font-[700] tabular-nums text-foreground">{t.leadsTotal}</span>
                  <span className="text-center text-[10px] leading-tight text-muted-foreground">Total leads</span>
                </div>
              </div>

              <div className="min-w-[9rem] flex-1 space-y-2">
                {a.leadSources.map((s) => {
                  const p = Math.round((s.count / totalSources) * 100);
                  return (
                    <div key={s.source} className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: SOURCE_COLORS[s.source] ?? WINE }} />
                      <span className="flex-1 truncate text-[13px] text-muted-foreground">{s.label}</span>
                      <b className="w-6 text-right text-[13px] font-[680] tabular-nums text-foreground">{s.count}</b>
                      <span className="w-9 text-right text-[12px] tabular-nums text-muted-foreground">{p}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </SectionCard>
      </div>

      {/* ── Loss reasons  |  Recent activity ─────────────────────────────── */}
      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-2">
        <SectionCard title="Loss reasons" flush={a.lossReasons.length > 0}>
          {a.lossReasons.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">No lost deals in this period.</p>
          ) : (
            a.lossReasons.map((r) => (
              <div key={r.reason} className="flex items-center justify-between gap-3 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3 sm:px-[22px]">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full bg-rose-500" />
                  <span className="truncate text-[13px] text-foreground">{r.label}</span>
                </span>
                <b className="shrink-0 text-[13px] font-[650] tabular-nums text-foreground">
                  {r.count} · {inr(r.value)}
                </b>
              </div>
            ))
          )}
        </SectionCard>

        <SectionCard
          title="Recent activity"
          action={
            <Link href="/bd/leads" className={`${LOOK_LINK} min-h-10`}>
              View all
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          }
        >
          <p className="text-[13px] text-muted-foreground">No recent activity available for the selected period. Open Leads to see each lead&apos;s calls and notes.</p>
        </SectionCard>
      </div>
    </div>
  );
}
