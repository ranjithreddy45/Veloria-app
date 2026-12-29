import Link from "next/link";
import { Crown, Target } from "lucide-react";
import { Donut } from "@/components/ui/donut";
import { shortRupees } from "@/components/finance/collections-parts";
import type { TargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { daysLeftText, openHref, paceOf, soldHref } from "@/lib/crm/sales-dashboard";
import { cn, formatINR } from "@/lib/utils";
import { MoneyCount } from "./money-count";

// ============================================================
// The hero: the month's target on a deep plum-to-emerald ground with the gold
// of the brand, so the one number that matters is the first thing the eye
// lands on. The same plan the home page's target board draws (a lead manager
// sees the team's, a salesperson their own). Under the number, the verdict
// sentence; across the bottom, the race bar with the "even month" tick.
// Every figure opens the leads behind it.
// ============================================================

const amount = (p: TargetPlan, n: number) => (p.unit === "value" ? shortRupees(n) : `${Math.ceil(n).toLocaleString("en-IN")}`);
const exact = (p: TargetPlan, n: number) => (p.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);

export function MoneyHero({ board, monthName, from, to, viewerId, canOpenLeads, verdict }: { board: TargetBoard; monthName: string; from: string; to: string; viewerId: string; canOpenLeads: boolean; verdict: React.ReactNode }) {
  const { plan, team, head } = board;
  const pace = paceOf(plan);
  const owner = team ? null : viewerId;
  const sold = canOpenLeads ? soldHref(from, to, owner) : null;
  const open = canOpenLeads ? openHref(owner) : null;
  const title = team && !head?.isViewer ? `Team target · ${monthName}` : `Your target · ${monthName}`;
  const pct = Math.min(100, plan.pct);
  const tick = plan.toGo > 0 && plan.expectedPct > 0 ? Math.min(100, plan.expectedPct) : null;

  return (
    <section aria-label={title} className="relative overflow-hidden rounded-[26px] text-white shadow-premium">
      {/* Plum to emerald, lit by gold top-right: the brand's own three colours. */}
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(118deg,#3d0f2e_0%,#6d1b52_42%,#114b3c_100%)]" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(640px_300px_at_88%_-10%,oklch(0.82_0.15_86/45%),transparent_62%),radial-gradient(520px_260px_at_8%_110%,oklch(0.7_0.14_160/35%),transparent_60%)]" />
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-white/25" />

      <div className="relative grid gap-6 px-5 pb-5 pt-6 sm:px-7 sm:pt-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-10">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.08em] text-white/70">
            <Target className="size-3.5 text-gold-bright" aria-hidden />
            {title}
            {plan.unit === "value" && <span className="normal-case tracking-normal text-white/60">without GST</span>}
          </div>
          <Maybe href={sold} className="mt-2 block hover:underline" title={`${exact(plan, plan.achieved)} of ${exact(plan, plan.target)}`}>
            <span className="numeric text-display font-bold tracking-[-0.03em] text-white sm:text-[56px]">
              {plan.unit === "value" ? <MoneyCount value={plan.achieved} /> : amount(plan, plan.achieved)}
            </span>
            <span className="numeric ml-3 text-lede font-medium text-white/70">of {amount(plan, plan.target)}</span>
          </Maybe>
          <p className="mt-3 max-w-2xl text-copy font-medium leading-relaxed text-white/90 [&_a]:underline-offset-4 [&_a:hover]:underline">{verdict}</p>
          {head && (
            <p className="mt-2 flex items-center gap-1.5 text-detail text-white/70">
              <Crown className="size-3.5 text-gold-bright" aria-hidden />
              {head.isViewer ? "The whole team's target is yours" : <>Head of Sales: <span className="font-semibold text-white">{head.name}</span></>}
            </p>
          )}
        </div>

        <div className="flex items-center gap-5 sm:gap-6">
          <Maybe href={sold} className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70" title={`${plan.pct}% of the target`}>
            <Donut value={pct} size={128} thickness={12} colorClass={pace === "behind" ? "text-rose-300" : "text-gold-bright"} trackClass="stroke-white/15" label={`${plan.pct}%`} ariaLabel={`${plan.pct}% of target`} className="text-white" />
          </Maybe>
          <dl className="grid gap-2.5">
            <Figure href={open} label="Still to do" value={plan.toGo > 0 ? amount(plan, plan.toGo) : "Done"} note={plan.toGo > 0 ? `${100 - plan.pct}% of the target` : "Target reached"} title={exact(plan, plan.toGo)} strong />
            <Figure href={open} label="Needed a day" value={plan.toGo > 0 ? amount(plan, plan.perDay) : "–"} note={daysLeftText(plan.daysLeft)} title={exact(plan, plan.perDay)} />
            {board.bookings && plan.toGo > 0 && <Figure href={open} label="That is about" value={`${board.bookings.count} ${board.bookings.count === 1 ? "booking" : "bookings"}`} note={`at ${shortRupees(board.bookings.each)}, this month's average`} />}
          </dl>
        </div>
      </div>

      {/* The race bar: how far the month has run, and where an even month would be. */}
      <div className="relative px-5 pb-5 sm:px-7 sm:pb-6">
        <div className="relative h-3 overflow-hidden rounded-full bg-white/15" role="img" aria-label={`${plan.pct}% of target${tick !== null ? `, an even month would be at ${plan.expectedPct}%` : ""}`}>
          <div className={cn("h-full origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", pace === "behind" ? "bg-[linear-gradient(90deg,oklch(0.75_0.17_20),oklch(0.82_0.15_86))]" : "bg-[linear-gradient(90deg,oklch(0.78_0.15_160),oklch(0.85_0.14_88))]")} style={{ width: `${pct}%` }} />
          {tick !== null && <div className="absolute -inset-y-1 w-0.5 rounded-full bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.25)]" style={{ left: `${tick}%` }} title="Where an even month would be today" />}
        </div>
        <div className="mt-1.5 flex justify-between text-meta font-medium text-white/60">
          <span>{amount(plan, 0)}</span>
          {tick !== null && <span>Even month would be here: {amount(plan, plan.expected)}</span>}
          <span>{amount(plan, plan.target)}</span>
        </div>
      </div>
    </section>
  );
}

function Maybe({ href, className, title, children }: { href: string | null; className?: string; title?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={className} title={title}>{children}</Link>
  ) : (
    <div className={className} title={title}>{children}</div>
  );
}

function Figure({ href, label, value, note, title, strong }: { href: string | null; label: string; value: string; note: string; title?: string; strong?: boolean }) {
  const inner = (
    <>
      <dt className="whitespace-nowrap text-meta font-semibold uppercase tracking-[0.06em] text-white/60">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-2">
        <span title={title} className={cn("numeric whitespace-nowrap text-lede font-bold leading-tight", strong ? "text-gold-bright" : "text-white")}>{value}</span>
        <span className="text-meta text-white/60">{note}</span>
      </dd>
    </>
  );
  const cls = "block min-w-0 rounded-xl bg-white/10 px-3.5 py-2 ring-1 ring-inset ring-white/10 backdrop-blur-sm";
  return href ? (
    <Link href={href} className={cn(cls, "outline-none transition-colors hover:bg-white/16 focus-visible:ring-white/70")}>{inner}</Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
