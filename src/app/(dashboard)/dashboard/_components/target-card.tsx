"use client";

import Link from "next/link";
import { ArrowRight, Info, Trophy } from "lucide-react";
import { GameCount } from "@/components/crm/arena/game-count";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { achievedHref, gameMoney, levelOf, MILESTONES } from "@/lib/crm/dashboard-game";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { cn, formatINR } from "@/lib/utils";

export interface TargetSummary {
  month: string;
  plan: TargetPlan;
  /** The whole team's target; false = the viewer's own. */
  team: boolean;
  /** The viewer's own next step in the race, when they are in it. */
  chase: string | null;
  /** How many bookings are left at this month's average; null = no average yet. */
  bookingsLeft: number | null;
}

/**
 * The month's target (owner's option A, 31 Dec 2026): how much, how far, how
 * long, over the palace at dusk. The four dots are the levels; the thin white
 * line is where an even month would be today.
 */
export function TargetCard({ target, canOpenLeads, onPlan }: { target: TargetSummary; canOpenLeads: boolean; onPlan?: () => void }) {
  const { plan, team } = target;
  const amount = (n: number) => (plan.unit === "value" ? gameMoney(n) : Math.ceil(n).toLocaleString("en-IN"));
  const exact = (n: number) => (plan.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);
  const pct = Math.min(100, Math.max(0, plan.pct));
  const level = levelOf(plan.achieved, plan.target);
  const tick = plan.toGo > 0 && plan.expectedPct > 0 ? Math.min(100, plan.expectedPct) : null;
  const title = `${target.month} target`;
  const figure = (
    <>
      <span className="text-[44px] font-bold leading-none tracking-[-0.035em] sm:text-[52px]">{plan.unit === "value" ? <GameCount value={plan.achieved} /> : amount(plan.achieved)}</span>
      <span className="text-lede font-medium text-white/80">of {amount(plan.target)}</span>
    </>
  );

  return (
    <section id="target" aria-label={title} className="relative isolate flex min-h-[232px] scroll-mt-24 min-w-0 flex-col justify-between overflow-hidden rounded-[22px] bg-[#4b0c2d] p-5 text-white shadow-premium sm:p-7">
      <div aria-hidden className="absolute inset-0 -z-10 bg-[url(/dashboard/mission-palace.webp)] bg-cover bg-[position:78%_32%]" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#3d0c28f5_0%,#470f2de0_38%,#4b0f2f8a_68%,#4b0f2f33_100%),linear-gradient(0deg,#300c24d9_0%,#330e2899_34%,transparent_66%)]" />

      <div className="flex items-center gap-2">
        <p className="flex items-center gap-2.5 text-detail font-semibold uppercase tracking-[0.12em] text-gold-bright">
          <Trophy className="size-[18px]" aria-hidden />
          {team ? title : `Your ${title}`}
        </p>
        <Popover>
          <PopoverTrigger aria-label="How the target is counted" className="flex size-10 items-center justify-center rounded-full text-white/75 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/70">
            <Info className="size-[17px]" aria-hidden />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 text-body leading-relaxed">
            <p>A booking counts once, in the month its first advance comes in. GST is not counted.</p>
            <ul className="mt-2 flex flex-col gap-1">
              {MILESTONES.map((m, i) => (
                <li key={m} className="numeric flex justify-between gap-3">
                  <span className={cn(i < level.reached ? "font-semibold text-foreground" : "text-muted-foreground")}>{m === 100 ? "Target" : `Level ${i + 1}`}{i < level.reached ? " · reached" : ""}</span>
                  <span>{amount((plan.target * m) / 100)}</span>
                </li>
              ))}
            </ul>
            {tick !== null && <p className="mt-2 text-muted-foreground">The white line on the bar is where an even month would be today: {amount(plan.expected)}.</p>}
          </PopoverContent>
        </Popover>
      </div>

      {canOpenLeads ? (
        <Link href={achievedHref(team ? "team" : "mine")} title={`${exact(plan.achieved)} of ${exact(plan.target)}`} className="numeric mt-2 flex w-fit flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white/70">
          {figure}
        </Link>
      ) : (
        <p className="numeric mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">{figure}</p>
      )}

      <div className="mt-5 flex items-center gap-4">
        <div role="img" aria-label={`${plan.pct}% of the target, level ${level.reached} of ${MILESTONES.length}${tick !== null ? `; an even month would be at ${plan.expectedPct}%` : ""}`} className="relative h-2 min-w-0 flex-1 rounded-full bg-white/30">
          <div className="absolute inset-y-0 left-0 origin-left animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both] rounded-full bg-[linear-gradient(90deg,oklch(0.8_0.14_80),oklch(0.92_0.1_92))]" style={{ width: `${pct}%` }} />
          {tick !== null && <span className="absolute -top-1.5 h-5 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.35)]" style={{ left: `${tick}%` }} />}
          {MILESTONES.map((m, i) => (
            <span key={m} className={cn("absolute top-1/2 size-3.5 -translate-y-1/2 rounded-full border-[2.5px]", m === 100 ? "right-0" : "-translate-x-1/2", i < level.reached ? "border-[#fdeec2] bg-[#7a4a12]" : "border-white bg-[#4b0f2f]")} style={m === 100 ? undefined : { left: `${m}%` }} />
          ))}
        </div>
        <span className="numeric text-lede font-bold" aria-hidden>
          {plan.pct}%
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="numeric text-body font-medium text-white/95">
          {plan.toGo > 0 ? `${amount(plan.toGo)} to go` : "Target done"}
          <span aria-hidden className="mx-2 text-white/60">·</span>
          {plan.daysLeft === 1 ? "last day" : `${plan.daysLeft} days left${plan.toGo > 0 ? `, ${amount(plan.perDay)} a day` : ""}`}
          {target.bookingsLeft !== null && plan.toGo > 0 && (
            <>
              <span aria-hidden className="mx-2 text-white/60">·</span>
              about {target.bookingsLeft} {target.bookingsLeft === 1 ? "booking" : "bookings"}
            </>
          )}
        </p>
        {onPlan && (
          <button type="button" onClick={onPlan} className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-copy font-semibold text-gold-bright underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white/70">
            Game plan
            <ArrowRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {target.chase && <p className="mt-1 text-body font-medium text-gold-bright">{target.chase}</p>}
    </section>
  );
}
