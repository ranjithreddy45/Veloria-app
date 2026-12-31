import Link from "next/link";
import { ArrowUpRight, Check, Flag, Lock, Trophy } from "lucide-react";
import { MILESTONES } from "@/lib/crm/dashboard-game";
import type { Challenge } from "@/lib/crm/sales-sprint";
import type { TargetPlan } from "@/lib/crm/target-plan";

// ============================================================
// The sprint's hero: the one level being chased today. The same ground and
// palace as the dashboard's mission (owner's design), with one figure: what
// is left to reach the next level.
// ============================================================

export function SprintHero({
  plan,
  challenge,
  team,
  month,
  amount,
  raceHref,
}: {
  plan: TargetPlan;
  challenge: Challenge;
  team: boolean;
  /** "December" */
  month: string;
  amount: (n: number) => string;
  raceHref: string;
}) {
  const last = challenge.level === 4;
  return (
    <section aria-label="Today's challenge" className="relative isolate flex h-full min-h-[270px] flex-col overflow-hidden rounded-[22px] bg-[#4b0c2d] p-5 text-white shadow-premium sm:p-8">
      <div aria-hidden className="absolute inset-0 -z-10 bg-[url(/dashboard/mission-palace.webp)] bg-[length:auto_100%] bg-[position:78%_center] bg-no-repeat" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#44102f_0%,#501031f2_30%,#571036b8_55%,#510b2e40_82%,transparent),linear-gradient(0deg,#340a23f2_6%,#440e2dcc_38%,transparent_72%)]" />
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-white/25" />

      <p className="flex items-center gap-2 text-detail font-semibold uppercase tracking-[0.1em] text-gold-bright">
        <Trophy className="size-4" aria-hidden />
        {challenge.done ? `${month} target reached` : `${team ? "Team" : "Your"} challenge · Level ${challenge.level}`}
      </p>

      <p className="mt-4 font-serif text-[40px] font-semibold leading-[1.05] tracking-[-0.02em] text-white sm:text-[52px]">
        {challenge.done ? (
          <>{amount(plan.achieved)} booked</>
        ) : (
          <>
            <span className="numeric font-sans font-bold tracking-[-0.03em]">{amount(challenge.toGo)}</span> to go
          </>
        )}
      </p>
      <p className="mt-2.5 max-w-xl text-copy text-white/85">
        {challenge.done
          ? plan.achieved > plan.target
            ? `${amount(plan.achieved - plan.target)} over the month's target of ${amount(plan.target)}. Everything from here is extra.`
            : `The month's target of ${amount(plan.target)} is done.`
          : last
            ? `Reach ${amount(challenge.amount)}: the month's target.`
            : `Reach ${amount(challenge.amount)} to clear level ${challenge.level} of 4.`}
      </p>

      {/* The four levels of the month: the same ones the dashboard's mission shows. */}
      <ol className="mt-6 flex flex-wrap gap-2" aria-label="The month's four levels">
        {MILESTONES.map((m, i) => {
          const at = (plan.target * m) / 100;
          const reached = plan.achieved >= at;
          const chasing = !challenge.done && i + 1 === challenge.level;
          return (
            <li
              key={m}
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-detail ring-1 ring-inset backdrop-blur-sm ${reached ? "bg-gold-bright/20 text-white ring-gold-bright/50" : chasing ? "bg-white/15 text-white ring-white/60" : "bg-black/25 text-white/75 ring-white/15"}`}
            >
              {reached ? <Check className="size-3.5 text-gold-bright" aria-hidden /> : chasing ? <Flag className="size-3.5 text-gold-bright" aria-hidden /> : <Lock className="size-3.5" aria-hidden />}
              <span className="font-semibold">{i === 3 ? "Target" : `Level ${i + 1}`}</span>
              <span className="numeric">{amount(at)}</span>
              <span className="sr-only">{reached ? "reached" : chasing ? "being chased" : "locked"}</span>
            </li>
          );
        })}
      </ol>

      <div className="mt-auto pt-7">
        <div className="flex items-baseline justify-between gap-3 text-detail">
          <span className="text-white">
            <span className="numeric font-bold">{amount(plan.achieved)}</span> booked
          </span>
          {!challenge.done && (
            <span className="text-white/85">
              <span className="numeric font-semibold">{amount(challenge.amount)}</span> {last ? "target" : `level ${challenge.level}`}
            </span>
          )}
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={challenge.pct} aria-label={`${challenge.pct}% of the way to ${last ? "the target" : `level ${challenge.level}`}`}>
          <div className="h-full rounded-full bg-gradient-to-r from-[#ff8a5c] via-gold-bright to-[#ffe1a0]" style={{ width: `${Math.max(2, challenge.pct)}%` }} />
        </div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-detail">
          <span className="text-gold-bright">
            {plan.pct}% of the monthly {amount(plan.target)} target · {plan.daysLeft === 1 ? "last day" : `${plan.daysLeft} days left`}
          </span>
          <Link href={raceHref} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg font-semibold text-white outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white/70">
            View race
            <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}
