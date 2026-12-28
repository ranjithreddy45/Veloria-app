import Link from "next/link";
import { Flag } from "lucide-react";
import type { SalesMonth, SalesMonthPerson } from "@/lib/crm/daily-sales-report.server";
import { pace as paceOfPerson } from "@/lib/crm/daily-sales-report";
import { shortRupees } from "@/components/finance/collections-parts";
import { coldHref, overdueHref, quotedHref, soldHref, wonHref } from "@/lib/crm/sales-dashboard";
import { SOLID_CHIP, type Hue } from "@/lib/ui/hues";
import { cn, formatINR } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// The race: one lane a salesperson, in the 7 PM report's order (share of
// their own target first). A coloured avatar, the amount closed, a thick bar
// that grows on first paint with the "even month" tick, then what they did
// today and what is slipping. Every figure opens the list it was counted from.
// ============================================================

const LANE_HUES: Hue[] = ["gold", "indigo", "emerald", "pink", "cyan", "teal", "blue", "amber"];
const MEDAL: Record<number, string> = {
  0: "bg-gold-bright text-gold-foreground",
  1: "bg-slate-300 text-slate-900",
  2: "bg-orange-300 text-orange-950",
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function TeamRace({ month, headId, from, to, viewerId }: { month: SalesMonth; headId: string | null; from: string; to: string; viewerId: string }) {
  const people = month.people;
  const expected = month.whole?.expectedPct ?? null;
  const tick = expected !== null && expected > 0 ? Math.min(100, expected) : null;
  const sum = (k: keyof SalesMonthPerson) => people.reduce((n, p) => n + Number(p[k] ?? 0), 0);
  const soldValue = month.closes.reduce((n, a) => n + a.value, 0);
  return (
    <Panel icon={Flag} hue="gold" title="The race" note={month.whole ? `Everyone: ${month.whole.pct}% of ${month.whole.unit === "value" ? shortRupees(month.whole.target) : `${month.whole.target} bookings`}` : "Each lead once, by its first payment"} id="team">
      {people.length === 0 ? (
        <p className="text-body text-muted-foreground">Nobody has a target this month. Set them on the Leads page.</p>
      ) : (
        <ol className="flex flex-col gap-4">
          {people.map((p, i) => {
            const pace = paceOfPerson(p, expected);
            const me = p.id === viewerId;
            const hue = LANE_HUES[i % LANE_HUES.length]!;
            const bad: { n: number; label: string; href: string; title: string }[] = [
              { n: p.overdue, label: "overdue", href: overdueHref(p.id), title: "Open leads whose follow-up time has passed" },
              { n: p.cold, label: "going cold", href: coldHref(p.id), title: "Open leads nobody has called or noted in 7 days" },
              { n: p.wonNoPay, label: "won, unpaid", href: wonHref(from, to, p.id), title: "Marked Won this month with no payment recorded" },
            ].filter((b) => b.n > 0);
            return (
              <li key={p.id} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 sm:gap-x-4", me && "-mx-2 rounded-2xl bg-primary/6 px-2 py-2")}>
                <Link href={soldHref(from, to, p.id)} className="relative mt-0.5 block size-11 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`${p.name}: open their bookings`}>
                  <span className={cn("flex size-11 items-center justify-center rounded-full text-detail font-bold tracking-wide", SOLID_CHIP[hue])} aria-hidden>
                    {initials(p.name)}
                  </span>
                  <span className={cn("absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ring-2 ring-card", p.achieved > 0 && MEDAL[i] ? MEDAL[i] : "bg-muted text-muted-foreground")} aria-hidden>
                    {i + 1}
                  </span>
                </Link>
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex min-w-0 items-baseline gap-2">
                      <Link href={soldHref(from, to, p.id)} className="truncate text-copy font-bold text-foreground hover:underline">{p.name}</Link>
                      <span className="shrink-0 text-meta text-muted-foreground">{p.id === headId ? "Head of Sales" : me ? "You" : `${p.leadsMonth} leads`}</span>
                    </div>
                    <Link href={soldHref(from, to, p.id)} className="shrink-0 whitespace-nowrap hover:underline" title={p.unit === "value" ? `${formatINR(Math.round(p.achieved))} of ${formatINR(p.target)}` : `${p.achieved} of ${p.target} bookings`}>
                      <span className="numeric text-lede font-bold tabular-nums text-foreground">{p.unit === "value" ? shortRupees(p.achieved) : p.achieved}</span>
                      <span className={cn("ml-1.5 text-detail font-semibold tabular-nums", pace === "behind" ? "text-rose-600 dark:text-rose-300" : pace === "ahead" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{p.pct}%</span>
                    </Link>
                  </div>
                  <Link href={soldHref(from, to, p.id)} className="relative mt-1.5 block h-3 overflow-hidden rounded-full bg-foreground/8" aria-label={`${p.pct}% of target`}>
                    <span
                      className={cn("block h-full origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", pace === "behind" ? "bg-[linear-gradient(90deg,oklch(0.62_0.2_20),oklch(0.72_0.18_30))]" : p.toGo === 0 ? "bg-[linear-gradient(90deg,oklch(0.65_0.13_80),oklch(0.8_0.15_86))]" : "bg-[linear-gradient(90deg,oklch(0.55_0.13_160),oklch(0.72_0.16_160))]")}
                      style={{ width: `${Math.min(100, p.pct)}%` }}
                    />
                    {tick !== null && p.toGo > 0 && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/60" style={{ left: `${tick}%` }} />}
                  </Link>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-detail text-muted-foreground">
                    <span className="min-w-0 tabular-nums">
                      <b className="font-semibold text-foreground">{p.bookedMonth}</b> closed ·{" "}
                      <b className={cn("font-semibold", p.engagedToday > 0 ? "text-foreground" : "text-rose-600 dark:text-rose-300")}>{p.engagedToday}</b> worked today ·{" "}
                      {p.calls} {p.calls === 1 ? "call" : "calls"} ·{" "}
                      <Link href={quotedHref(p.id)} className="hover:underline" title="Quotations approved this month; opens their leads waiting for an answer"><b className="font-semibold text-foreground">{p.quotesMonth}</b>{" "}quoted</Link>
                      {p.toGo > 0 && pace === "behind" && <span className="text-rose-600 dark:text-rose-300"> · {p.unit === "value" ? shortRupees(p.toGo) : p.toGo} to go</span>}
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      {bad.map((b) => (
                        <Link key={b.label} href={b.href} title={b.title} className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 outline-none hover:ring-2 hover:ring-rose-400/50 focus-visible:ring-2 focus-visible:ring-rose-400/60 dark:text-rose-300">
                          {b.n} {b.label}
                        </Link>
                      ))}
                      {bad.length === 0 && <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-meta font-semibold text-emerald-800 dark:text-emerald-200">Nothing slipping</span>}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {people.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 text-detail text-muted-foreground">
          <span className="tabular-nums">
            <b className="font-bold text-foreground">Everyone</b> · <Link href={soldHref(from, to)} className="hover:underline"><b className="font-semibold text-foreground">{month.closes.length}</b>{" "}closed · {shortRupees(soldValue)}</Link> · <b className="font-semibold text-foreground">{sum("engagedToday")}</b> worked today · {sum("calls")} calls
          </span>
          <span className="flex flex-wrap gap-1.5">
            {sum("overdue") > 0 && <Link href={overdueHref()} className="rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">{sum("overdue")} overdue</Link>}
            {sum("cold") > 0 && <Link href={coldHref()} className="rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">{sum("cold")} going cold</Link>}
            {sum("wonNoPay") > 0 && <Link href={wonHref(from, to)} className="rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">{sum("wonNoPay")} won, unpaid</Link>}
          </span>
        </div>
      )}
      <p className="text-meta text-muted-foreground">Ranked by share of each person&apos;s own target, as in the 7 PM report. The tick is where an even month would be today. Worked today = different leads called or noted.</p>
    </Panel>
  );
}
