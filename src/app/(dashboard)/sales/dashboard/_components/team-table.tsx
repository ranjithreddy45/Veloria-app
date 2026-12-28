import Link from "next/link";
import { Users } from "lucide-react";
import type { SalesMonth, SalesMonthPerson } from "@/lib/crm/daily-sales-report.server";
import { pace as paceOfPerson } from "@/lib/crm/daily-sales-report";
import { shortRupees } from "@/components/finance/collections-parts";
import { coldHref, overdueHref, quotedHref, soldHref, wonHref } from "@/lib/crm/sales-dashboard";
import { cn, formatINR } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// Who is doing what: each salesperson with a target, in the 7 PM report's
// order (share of their own target first). Closed, progress and today's work
// on the left; what is slipping on the right. Every number opens its list.
// ============================================================

const MEDAL: Record<number, string> = {
  0: "bg-amber-100 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200",
  1: "bg-slate-200 text-slate-800 dark:bg-slate-400/20 dark:text-slate-200",
  2: "bg-orange-100 text-orange-900 dark:bg-orange-400/20 dark:text-orange-200",
};
const TH = "whitespace-nowrap px-2 py-2 text-right text-meta font-semibold uppercase tracking-[0.04em] text-muted-foreground";
const TD = "whitespace-nowrap px-2 py-2.5 text-right tabular-nums";
const NAME = "sticky left-0 z-10 bg-card py-2.5 pr-3 text-left";

export function TeamTable({ month, headId, from, to, viewerId }: { month: SalesMonth; headId: string | null; from: string; to: string; viewerId: string }) {
  const people = month.people;
  const expected = month.whole?.expectedPct ?? null;
  const sum = (k: keyof SalesMonthPerson) => people.reduce((n, p) => n + Number(p[k] ?? 0), 0);
  return (
    <Panel icon={Users} hue="indigo" title="Who is doing what" note="This month, each lead once by its first payment" id="team">
      {people.length === 0 ? (
        <p className="text-body text-muted-foreground">Nobody has a target this month. Set them on the Leads page.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5">
          <table className="w-full min-w-[760px] text-body">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={cn(NAME, "text-meta font-semibold uppercase tracking-[0.04em] text-muted-foreground")}>Person</th>
                <th scope="col" className={TH}>Closed</th>
                <th scope="col" className={cn(TH, "w-[26%] text-left")}>Target</th>
                <th scope="col" className={TH}>Worked today</th>
                <th scope="col" className={TH}>Quoted</th>
                <th scope="col" className={TH}>Overdue</th>
                <th scope="col" className={TH}>Going cold</th>
                <th scope="col" className={TH}>Won, unpaid</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p, i) => {
                const pace = paceOfPerson(p, expected);
                const pct = Math.min(100, p.pct);
                const me = p.id === viewerId;
                return (
                  <tr key={p.id} className={cn("border-b border-border/60 last:border-0", me && "bg-primary/6")}>
                    <th scope="row" className={cn(NAME, "font-medium", me && "bg-primary/6")}>
                      <Link href={soldHref(from, to, p.id)} className="flex items-center gap-2.5 hover:underline">
                        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-meta font-bold tabular-nums", p.achieved > 0 && MEDAL[i] ? MEDAL[i] : "bg-muted text-muted-foreground")} aria-hidden>
                          {i + 1}
                        </span>
                        <span className="min-w-0">
                          <span className="block max-w-40 truncate text-foreground sm:max-w-56">{p.name}</span>
                          <span className="block text-meta font-normal text-muted-foreground">
                            {p.id === headId ? "Head of Sales" : me ? "You" : `${p.leadsMonth} leads this month`}
                          </span>
                        </span>
                      </Link>
                    </th>
                    <td className={cn(TD, "font-semibold")}>
                      <Link href={soldHref(from, to, p.id)} className="hover:underline" title={formatINR(Math.round(p.achieved))}>
                        {p.bookedMonth}
                        <span className="ml-1.5 font-normal text-muted-foreground">{p.unit === "value" ? shortRupees(p.achieved) : ""}</span>
                      </Link>
                    </td>
                    <td className="px-2 py-2.5 text-left">
                      <Link href={soldHref(from, to, p.id)} className="block min-w-36" title={`${p.unit === "value" ? formatINR(Math.round(p.achieved)) : p.achieved} of ${p.unit === "value" ? formatINR(p.target) : p.target}`}>
                        <span className="flex items-center justify-between gap-2 text-meta tabular-nums">
                          <span className="font-semibold text-foreground">{p.pct}%</span>
                          <span className={cn("font-semibold", pace === "behind" ? "text-rose-600 dark:text-rose-300" : pace === "ahead" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>
                            {p.toGo === 0 ? "Done" : pace === "behind" ? `${p.unit === "value" ? shortRupees(p.toGo) : p.toGo} to go` : pace === "ahead" ? "On track" : "Nothing yet"}
                          </span>
                        </span>
                        <span className="relative mt-1 block h-1.5 rounded-full bg-foreground/8">
                          <span className={cn("absolute inset-y-0 left-0 rounded-full", pace === "behind" ? "bg-rose-500" : p.toGo === 0 ? "bg-gold" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
                          {expected !== null && expected > 0 && p.toGo > 0 && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/50" style={{ left: `${Math.min(100, expected)}%` }} />}
                        </span>
                      </Link>
                    </td>
                    <td className={TD} title={`${p.engagedToday} leads called or noted today · ${p.calls} calls, ${p.connected} connected`}>
                      <span className={cn("font-semibold", p.engagedToday === 0 && "text-muted-foreground")}>{p.engagedToday}</span>
                      <span className="ml-1.5 text-muted-foreground">{p.calls} {p.calls === 1 ? "call" : "calls"}</span>
                    </td>
                    <td className={TD}>
                      <Link href={quotedHref(p.id)} className="hover:underline" title="Quotations approved this month; opens their leads waiting for an answer">{p.quotesMonth}</Link>
                    </td>
                    <td className={TD}>
                      <Bad href={overdueHref(p.id)} n={p.overdue} title="Open leads whose follow-up time has passed" />
                    </td>
                    <td className={TD}>
                      <Bad href={coldHref(p.id)} n={p.cold} title="Open leads nobody has called or noted in 7 days; opens their open leads, longest left alone first" />
                    </td>
                    <td className={TD}>
                      <Bad href={wonHref(from, to, p.id)} n={p.wonNoPay} title="Marked Won this month with no payment recorded; opens their Won leads" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <th scope="row" className={cn(NAME, "font-bold")}>Everyone</th>
                <td className={TD}>
                  <Link href={soldHref(from, to)} className="hover:underline">
                    {month.closes.length}
                    <span className="ml-1.5 font-normal text-muted-foreground">{shortRupees(month.closes.reduce((n, a) => n + a.value, 0))}</span>
                  </Link>
                </td>
                <td className="px-2 py-2.5 text-left text-meta text-muted-foreground">{month.whole ? `${month.whole.pct}% of ${shortRupees(month.whole.target)}` : ""}</td>
                <td className={TD}>{sum("engagedToday")}<span className="ml-1.5 font-normal text-muted-foreground">{sum("calls")} calls</span></td>
                <td className={TD}>{sum("quotesMonth")}</td>
                <td className={TD}><Bad href={overdueHref()} n={sum("overdue")} /></td>
                <td className={TD}><Bad href={coldHref()} n={sum("cold")} /></td>
                <td className={TD}><Bad href={wonHref(from, to)} n={sum("wonNoPay")} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-meta text-muted-foreground">
        Ranked by share of each person&apos;s own target, as in the 7 PM report. Worked today = different leads called or noted. The tick on each bar is where an even month would be today.
      </p>
    </Panel>
  );
}

/** A count that is bad news when it is not zero. */
function Bad({ href, n, title }: { href: string; n: number; title?: string }) {
  if (n === 0) return <span className="text-muted-foreground/60">0</span>;
  return (
    <Link href={href} title={title} className="inline-flex min-w-8 items-center justify-center rounded-lg bg-rose-500/12 px-2 py-0.5 font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">
      {n}
    </Link>
  );
}
