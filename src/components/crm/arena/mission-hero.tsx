import Link from "next/link";
import { ChevronsUp, Crown, Flag, Lock, Star, Timer, Trophy } from "lucide-react";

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
// own. The ground is plum with the palace at dusk, the same on the home page
// and the Sales dashboard, so the two read as one product. Every figure opens
// its leads. The white line on the track is where an even month would be.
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

export function MissionHero({
  board,
  canOpenLeads,
  chase,
  sentence,
  raceHref,
}: {
  board: TargetBoard;
  canOpenLeads: boolean;
  /** The viewer's own next step in the race, when they are in it. */
  chase?: string | null;
  /** In place of the one-line verdict: the Sales dashboard's sentence, each phrase a link. */
  sentence?: React.ReactNode;
  /** Where the race is, when the page has one: shows the "Race" button. */
  raceHref?: string;
}) {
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
    <section aria-label={title} className="relative isolate overflow-hidden rounded-[22px] bg-[#4b0c2d] text-white shadow-premium">
      {/* The palace at dusk on the right, under a plum wash that keeps every
          figure on the left on a solid ground (owner's design, 30 Dec 2026). */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-[url(/dashboard/mission-palace.webp)] bg-[length:auto_74%] bg-[position:80%_top] bg-no-repeat sm:bg-[length:85%_auto] sm:bg-[position:right_48%]" />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#47102ff7,#501031c4_46%,#510b2e33_86%),linear-gradient(0deg,#340a23_5%,#440e2de8_34%,transparent_68%)] sm:bg-[linear-gradient(90deg,#44102f_0%,#501031f7_21%,#571036c7_38%,#510b2e3b_64%,transparent_87%),linear-gradient(0deg,#300c24_0%,#330e28e8_16%,#410d2922_42%,transparent_60%)]"
      />
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-white/25" />

      <div className="relative px-5 pb-3 pt-5 sm:px-8 sm:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="flex items-center gap-2 text-detail font-semibold uppercase tracking-[0.1em] text-gold-bright">
              <Trophy className="size-4" aria-hidden />
              {title}
            </p>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-1 text-detail font-semibold text-white ring-1 ring-inset ring-white/25">
              <Timer className="size-3.5 text-gold-bright" aria-hidden />
              {plan.daysLeft === 1 ? "Last day" : `${plan.daysLeft} days left`}
            </span>
          </div>
          {raceHref && (
            <a href={raceHref} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-black/35 px-3.5 text-detail font-semibold text-white ring-1 ring-inset ring-white/25 backdrop-blur-sm transition-colors hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
              <Flag className="size-4 text-gold-bright" aria-hidden />
              See the race
            </a>
          )}
        </div>

        <div className="mt-4 flex items-center gap-4 sm:gap-6">
          <Maybe href={sold} className="relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70" title={`${plan.pct}% of the target`}>
            <Donut value={pct} size={108} thickness={7} colorClass="text-gold-bright" trackClass="stroke-white/20" hideLabel ariaLabel={`${plan.pct}% of target`} />
            <span className="absolute inset-0 flex flex-col items-center justify-center leading-none" aria-hidden>
              <span className="numeric text-[26px] font-bold tracking-[-0.02em] text-white">{plan.pct}%</span>
              <span className="mt-1 text-meta font-medium text-white/75">of target</span>
            </span>
          </Maybe>
          <div className="min-w-0">
            <Maybe href={sold} className="block hover:underline" title={`${exact(plan, plan.achieved)} of ${exact(plan, plan.target)}`}>
              <span className="numeric whitespace-nowrap text-[40px] font-bold leading-none tracking-[-0.03em] text-white sm:text-[60px]">
                {plan.unit === "value" ? <GameCount value={plan.achieved} /> : amount(plan, plan.achieved)}
              </span>
              <span className="numeric mt-1 block whitespace-nowrap text-lede font-medium text-white/80 sm:ml-2.5 sm:mt-0 sm:inline sm:text-[26px]">of {amount(plan, plan.target)}</span>
            </Maybe>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-detail text-white/80">
              <span>{plan.unit === "value" ? "Without GST" : "Bookings"}</span>
              {head && (
                <>
                  <span className="hidden sm:inline" aria-hidden>·</span>
                  {/* On a phone this takes its own line. The words are one run of
                      text, so a long name wraps like a sentence: "Head of" and
                      "Sales:" never stack beside it. */}
                  <span className="flex basis-full items-start gap-1.5 sm:basis-auto">
                    <Crown className="mt-0.5 size-3.5 shrink-0 text-gold-bright" aria-hidden />
                    <span>
                      {head.isViewer ? "The whole team's target is yours" : (
                        <>
                          Head of Sales: <span className="font-semibold text-white">{head.name}</span>
                        </>
                      )}
                    </span>
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        {/* Where the month stands against an even pace, in one sentence. */}
        <p className="mt-4 max-w-2xl text-body font-medium leading-relaxed text-white/95 [&_a]:underline-offset-4 [&_a:hover]:underline">{sentence ?? verdict(plan, team && !mine)}</p>
        {chase && (
          <p className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-gold-bright px-3 py-1 text-detail font-semibold text-gold-foreground">
            <ChevronsUp className="size-4" aria-hidden />
            {chase}
          </p>
        )}

        <dl className="mt-4 flex flex-wrap items-stretch gap-x-0 gap-y-3">
          <Figure href={open} label="Still to do" value={plan.toGo > 0 ? amount(plan, plan.toGo) : "Done"} note={plan.toGo > 0 ? `${100 - plan.pct}% of the target` : "Target reached"} title={exact(plan, plan.toGo)} first />
          <Figure href={open} label="Needed a day" value={plan.toGo > 0 ? amount(plan, plan.perDay) : "–"} note={daysLeftText(plan.daysLeft)} title={exact(plan, plan.perDay)} />
          {board.bookings && plan.toGo > 0 && (
            <Figure href={open} label="About" value={`${board.bookings.count.toLocaleString("en-IN")} ${board.bookings.count === 1 ? "booking" : "bookings"}`} note={`at ${gameMoney(board.bookings.each)} each, this month's average`} />
          )}
        </dl>
      </div>

      {/* The level track: four levels on the way to the target. */}
      <div className="relative px-5 pb-5 sm:px-8 sm:pb-6">
        <div className="relative py-2.5" role="img" aria-label={`${plan.pct}% of target, level ${level.reached} of ${MILESTONES.length}${tick !== null ? `, an even month would be at ${plan.expectedPct}%` : ""}`}>
          <div className="relative h-1.5 rounded-full bg-white/25">
            <div
              className={cn(
                "absolute inset-y-0 left-0 origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]",
                pace === "behind" ? "bg-[linear-gradient(90deg,oklch(0.76_0.15_30),oklch(0.86_0.14_86))]" : "bg-[linear-gradient(90deg,oklch(0.82_0.14_86),oklch(0.9_0.12_92))]",
              )}
              style={{ width: `${pct}%` }}
            />
            {pct > 0 && pct < 100 && <span aria-hidden className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_3px_oklch(0.86_0.14_86/45%)]" style={{ left: `${pct}%` }} />}
            {tick !== null && (
              <span className="absolute -top-2.5 z-10 flex -translate-x-1/2 flex-col items-center" style={{ left: `${tick}%` }} title={`Where an even month would be today: ${exact(plan, plan.expected)}`}>
                <span className="h-[26px] w-0.5 rounded-full bg-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.35)]" />
              </span>
            )}
          </div>
          {MILESTONES.map((m, i) => {
            const on = i < level.reached;
            const last = m === 100;
            const Icon = last ? Trophy : on ? Star : Lock;
            return (
              <span
                key={m}
                title={`Level ${i + 1}: ${exact(plan, (plan.target * m) / 100)}`}
                className={cn(
                  "absolute top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full",
                  last ? "right-0" : "-translate-x-1/2",
                  on ? "bg-gold-bright text-gold-foreground shadow-[0_0_0_3px_rgba(255,255,255,0.22),0_0_18px_oklch(0.85_0.14_88/70%)]" : "bg-[#3a1029] text-white/70 ring-1 ring-inset ring-white/35",
                )}
                style={last ? undefined : { left: `${m}%` }}
              >
                <Icon className="size-3.5" aria-hidden fill={on && !last ? "currentColor" : "none"} />
              </span>
            );
          })}
        </div>
        <div className="relative mt-1 h-9 text-meta font-medium text-white/80" aria-hidden>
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
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-detail text-white/85">
          <span>
            {level.next ? (
              <>
                <b className="font-semibold text-white">{level.reached === 0 ? "Level 1 is next" : `Level ${level.reached} of ${MILESTONES.length}`}.</b>{" "}
                {amount(plan, level.next.toGo)} more reaches {level.next.pct === 100 ? "the target" : `level ${level.reached + 1}`}.
              </>
            ) : (
              <b className="font-semibold text-gold-bright">All four levels reached.</b>
            )}
          </span>
          {tick !== null && (
            <span className="inline-flex items-center gap-1.5 text-white/75">
              <span aria-hidden className="h-3 w-0.5 rounded-full bg-white" />
              The white line is where an even month would be today
            </span>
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

function Figure({ href, label, value, note, title, first }: { href: string | null; label: string; value: string; note: string; title?: string; first?: boolean }) {
  const inner = (
    <>
      <dt className="whitespace-nowrap text-detail font-medium text-white/75">{label}</dt>
      <dd>
        <span title={title} className="numeric block whitespace-nowrap text-[22px] font-bold leading-tight text-white">
          {value}
        </span>
        <span className="block text-meta text-white/70">{note}</span>
      </dd>
    </>
  );
  const cls = cn("block min-w-0 pr-5 sm:pr-7", !first && "border-l border-white/25 pl-5 sm:pl-7");
  return href ? (
    <Link href={href} className={cn(cls, "outline-none hover:[&_dd>span:first-child]:underline focus-visible:ring-2 focus-visible:ring-white/70")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
