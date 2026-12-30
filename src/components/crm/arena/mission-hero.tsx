import Link from "next/link";
import { ChevronsUp, Crown, Star, Target, Timer, Trophy } from "lucide-react";

import { GameCount } from "@/components/crm/arena/game-count";
import { Donut } from "@/components/ui/donut";
import { achievedHref, gameMoney, levelOf, MILESTONES, openLeadsHref } from "@/lib/crm/dashboard-game";
import { daysLeftText, paceOf } from "@/lib/crm/sales-dashboard";
import type { TargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { cn, formatINR } from "@/lib/utils";

// ============================================================
// The month's mission: the target as a game with four levels (a quarter, half,
// three quarters, done). The same plan the target board drew, so no figure
// here is counted afresh: a lead manager sees the team's, a salesperson their
// own. The ground is the Sales dashboard's hero (plum to emerald, lit by
// gold), so the two pages read as one product. Every figure opens its leads.
// ============================================================

const amount = (p: TargetPlan, n: number) => (p.unit === "value" ? gameMoney(n) : `${Math.ceil(n).toLocaleString("en-IN")}`);
const exact = (p: TargetPlan, n: number) => (p.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);

/** One honest sentence: where the month stands. */
function verdict(plan: TargetPlan, team: boolean): string {
  const who = team ? "The team is" : "You are";
  if (plan.toGo === 0) return plan.pct > 100 ? `Target done, and ${plan.pct - 100}% over. Everything from here is extra.` : "Target done. Everything from here is extra.";
  const left = plan.daysLeft === 1 ? "on the last day" : `with ${plan.daysLeft} days left`;
  if (plan.achieved <= 0) return `Nothing on the board yet, ${left}. The first advance starts the month.`;
  if (plan.behind > 0) return `${who} at ${plan.pct}% of the target ${left}. An even month would be at ${amount(plan, plan.expected)} by now.`;
  return `${who} at ${plan.pct}% of the target and on track, ${left}.`;
}

export function MissionHero({ board, canOpenLeads, chase, sentence }: { board: TargetBoard; canOpenLeads: boolean; /** The viewer's own next step in the race, when they are in it. */ chase?: string | null; /** In place of the one-line verdict: the Sales dashboard's sentence, each phrase a link. */ sentence?: React.ReactNode }) {
  const { plan, team, head } = board;
  const mine = !team || !!head?.isViewer;
  const who = team ? "team" : "mine";
  const sold = canOpenLeads ? achievedHref(who) : null;
  const open = canOpenLeads ? openLeadsHref(who) : null;
  const title = mine ? `Your mission · ${board.month}` : `Team mission · ${board.month}`;
  const pace = paceOf(plan);
  const pct = Math.min(100, Math.max(0, plan.pct));
  const tick = plan.toGo > 0 && plan.expectedPct > 0 ? Math.min(100, plan.expectedPct) : null;
  const level = levelOf(plan.achieved, plan.target);

  return (
    <section aria-label={title} className="relative overflow-hidden rounded-[26px] text-white shadow-premium">
      {/* Plum to emerald, lit by gold top-right: the brand's own three colours. */}
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(118deg,#3d0f2e_0%,#6d1b52_42%,#114b3c_100%)]" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(640px_300px_at_88%_-10%,oklch(0.82_0.15_86/45%),transparent_62%),radial-gradient(520px_260px_at_8%_110%,oklch(0.7_0.14_160/35%),transparent_60%)]" />
      <Trophy aria-hidden className="absolute -right-10 -top-12 hidden size-64 -rotate-12 text-white/[0.045] sm:block" strokeWidth={1} />
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-white/25" />

      <div className="relative grid gap-6 px-5 pb-4 pt-6 sm:px-7 sm:pt-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.08em] text-white/75">
              <Target className="size-3.5 text-gold-bright" aria-hidden />
              {title}
            </p>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-0.5 text-meta font-semibold text-white ring-1 ring-inset ring-white/15">
              <Timer className="size-3.5 text-gold-bright" aria-hidden />
              {plan.daysLeft === 1 ? "Last day" : `${plan.daysLeft} days left`}
            </span>
          </div>

          <Maybe href={sold} className="mt-2 block hover:underline" title={`${exact(plan, plan.achieved)} of ${exact(plan, plan.target)}`}>
            <span className="numeric text-display font-bold tracking-[-0.03em] text-white sm:text-[56px]">
              {plan.unit === "value" ? <GameCount value={plan.achieved} /> : amount(plan, plan.achieved)}
            </span>
            <span className="numeric ml-3 text-lede font-medium text-white/70">
              of {amount(plan, plan.target)}
              {plan.unit === "value" ? ", without GST" : " bookings"}
            </span>
          </Maybe>

          <p className="mt-3 max-w-2xl text-copy font-medium leading-relaxed text-white/90 [&_a]:underline-offset-4 [&_a:hover]:underline">{sentence ?? verdict(plan, team && !mine)}</p>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {chase && (
              <p className="inline-flex items-center gap-1.5 rounded-full bg-gold-bright px-3 py-1 text-detail font-semibold text-gold-foreground">
                <ChevronsUp className="size-4" aria-hidden />
                {chase}
              </p>
            )}
            {head && (
              <p className="flex items-center gap-1.5 text-detail text-white/70">
                <Crown className="size-3.5 text-gold-bright" aria-hidden />
                {head.isViewer ? "The whole team's target is yours" : (
                  <>
                    Head of Sales: <span className="font-semibold text-white">{head.name}</span>
                  </>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-5 sm:gap-6">
          <Maybe href={sold} className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70" title={`${plan.pct}% of the target`}>
            <Donut value={pct} size={128} thickness={12} colorClass="text-gold-bright" trackClass="stroke-white/15" label={`${plan.pct}%`} ariaLabel={`${plan.pct}% of target`} className="text-white" />
          </Maybe>
          <dl className="grid gap-2.5">
            <Figure href={open} label="Still to do" value={plan.toGo > 0 ? amount(plan, plan.toGo) : "Done"} note={plan.toGo > 0 ? `${100 - plan.pct}% of the target` : "Target reached"} title={exact(plan, plan.toGo)} strong />
            <Figure href={open} label="Needed a day" value={plan.toGo > 0 ? amount(plan, plan.perDay) : "–"} note={daysLeftText(plan.daysLeft)} title={exact(plan, plan.perDay)} />
            {board.bookings && plan.toGo > 0 && (
              <Figure href={open} label="That is about" value={`${board.bookings.count.toLocaleString("en-IN")} ${board.bookings.count === 1 ? "booking" : "bookings"}`} note={`at ${gameMoney(board.bookings.each)}, this month's average`} />
            )}
          </dl>
        </div>
      </div>

      {/* The level track: four levels on the way to the target. */}
      <div className="relative px-5 pb-5 sm:px-7 sm:pb-6">
        <div className="relative py-2" role="img" aria-label={`${plan.pct}% of target, level ${level.reached} of ${MILESTONES.length}${tick !== null ? `, an even month would be at ${plan.expectedPct}%` : ""}`}>
          <div className="relative h-3 rounded-full bg-white/15">
            <div
              className={cn(
                "absolute inset-y-0 left-0 origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]",
                pace === "behind" ? "bg-[linear-gradient(90deg,oklch(0.74_0.16_25),oklch(0.84_0.15_86))]" : "bg-[linear-gradient(90deg,oklch(0.78_0.15_160),oklch(0.86_0.14_88))]",
              )}
              style={{ width: `${pct}%` }}
            />
            {tick !== null && <div className="absolute -inset-y-1 w-0.5 rounded-full bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.25)]" style={{ left: `${tick}%` }} title={`Where an even month would be today: ${exact(plan, plan.expected)}`} />}
          </div>
          {MILESTONES.map((m, i) => {
            const on = i < level.reached;
            const last = m === 100;
            const Icon = last ? Trophy : Star;
            return (
              <span
                key={m}
                title={`Level ${i + 1}: ${exact(plan, (plan.target * m) / 100)}`}
                className={cn(
                  "absolute top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full",
                  last ? "right-0" : "-translate-x-1/2",
                  on ? "bg-gold-bright text-gold-foreground shadow-[0_0_0_3px_rgba(255,255,255,0.22),0_0_18px_oklch(0.85_0.14_88/70%)]" : "bg-[#2b1228] text-white/45 ring-1 ring-inset ring-white/25",
                )}
                style={last ? undefined : { left: `${m}%` }}
              >
                <Icon className="size-3.5" aria-hidden fill={on ? "currentColor" : "none"} />
              </span>
            );
          })}
        </div>
        <div className="relative mt-1 h-9 text-meta font-medium text-white/65" aria-hidden>
          {MILESTONES.map((m, i) => {
            const last = m === 100;
            return (
              <span key={m} className={cn("absolute top-0 whitespace-nowrap leading-tight", last ? "right-0 text-right" : "-translate-x-1/2 text-center", i < level.reached && "text-gold-bright")} style={last ? undefined : { left: `${m}%` }}>
                <span className="block font-semibold">{last ? "Target" : `Level ${i + 1}`}</span>
                <span className="numeric block">{amount(plan, (plan.target * m) / 100)}</span>
              </span>
            );
          })}
        </div>
        <p className="mt-2 text-detail text-white/75">
          {level.next ? (
            <>
              <b className="font-semibold text-white">{level.reached === 0 ? "Level 1 is next" : `Level ${level.reached} of ${MILESTONES.length} reached`}.</b>{" "}
              {amount(plan, level.next.toGo)} more reaches {level.next.pct === 100 ? "the target" : `level ${level.reached + 1}`}.
            </>
          ) : (
            <b className="font-semibold text-gold-bright">All four levels reached.</b>
          )}
        </p>
      </div>
    </section>
  );
}

function Maybe({ href, className, title, children }: { href: string | null; className?: string; title?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={className} title={title}>
      {children}
    </Link>
  ) : (
    <div className={className} title={title}>
      {children}
    </div>
  );
}

function Figure({ href, label, value, note, title, strong }: { href: string | null; label: string; value: string; note: string; title?: string; strong?: boolean }) {
  const inner = (
    <>
      <dt className="whitespace-nowrap text-meta font-semibold uppercase tracking-[0.06em] text-white/60">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-2">
        <span title={title} className={cn("numeric whitespace-nowrap text-lede font-bold leading-tight", strong ? "text-gold-bright" : "text-white")}>
          {value}
        </span>
        <span className="text-meta text-white/60">{note}</span>
      </dd>
    </>
  );
  const cls = "block min-w-0 rounded-xl bg-white/10 px-3.5 py-2 ring-1 ring-inset ring-white/10 backdrop-blur-sm";
  return href ? (
    <Link href={href} className={cn(cls, "outline-none transition-colors hover:bg-white/16 focus-visible:ring-white/70")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
