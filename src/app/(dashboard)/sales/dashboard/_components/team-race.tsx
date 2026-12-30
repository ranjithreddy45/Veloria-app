import Link from "next/link";
import { ArrowRight, Compass, Flag, Flame, Trophy } from "lucide-react";
import type { SalesMonth, SalesMonthPerson } from "@/lib/crm/daily-sales-report.server";
import { pace as paceOfPerson } from "@/lib/crm/daily-sales-report";
import { GOLD_BAR, initials, lanePicker, MEDAL, Podium, type Lane } from "@/components/crm/arena/podium";
import { closingStreak, gameMoney, streakText, weeklyRowOf } from "@/lib/crm/dashboard-game";
import type { NextMove } from "@/lib/crm/game-plan";
import { coldHref, openHref, overdueHref, quotedHref, soldHref, untouchedHref, wonHref } from "@/lib/crm/sales-dashboard";
import type { WeeklyClosures } from "@/lib/crm/weekly-closures";
import { cn, formatINR } from "@/lib/utils";
import { Panel } from "./panel";
import { RACE_FOLDED_ROW, RaceFold } from "./race-fold";

// ============================================================
// The race: a podium for the first three, then one lane a salesperson, in the
// 7 PM report's order (share of their own target first). A lane keeps its
// colour all month; the bar is gold for a finished target, rose below pace
// and green on it, with the "even month" tick. Under the bar: what they did
// today, what is slipping, and their next move (the home page's game plan,
// for that one person) with how far their waiting quotations would carry
// them. Every figure opens the list it was counted from.
// ============================================================

const amount = (p: SalesMonthPerson, n: number) => (p.unit === "value" ? gameMoney(n) : `${Math.ceil(n).toLocaleString("en-IN")}`);
const exact = (p: SalesMonthPerson) => (p.unit === "value" ? `${formatINR(Math.round(p.achieved))} of ${formatINR(p.target)}` : `${p.achieved} of ${p.target} bookings`);

/** Where a person's next move opens: the leads it is about. */
const moveHref = (key: NextMove["key"], id: string) => (key === "advance" || key === "done" ? quotedHref(id) : key === "untouched" ? untouchedHref(id) : openHref(id));

export function TeamRace({
  month,
  headId,
  from,
  to,
  viewerId,
  weekly,
  moves,
}: {
  month: SalesMonth;
  headId: string | null;
  from: string;
  to: string;
  viewerId: string;
  weekly: WeeklyClosures | null;
  /** Each person's next move, by id. Null = the open leads could not be read. */
  moves: ReadonlyMap<string, NextMove> | null;
}) {
  const people = month.people;
  const expected = month.whole?.expectedPct ?? null;
  const tick = expected !== null && expected > 0 ? Math.min(100, expected) : null;
  const sum = (k: keyof SalesMonthPerson) => people.reduce((n, p) => n + Number(p[k] ?? 0), 0);
  const soldValue = month.closes.reduce((n, a) => n + a.value, 0);
  const laneOf = lanePicker(people);
  // The report's order is the ranking; a step stays open until someone has closed a booking.
  const step = (i: number) => (people[i] && people[i]!.achieved > 0 ? { ...people[i]!, place: i + 1 } : null);
  const sold = (id: string) => soldHref(from, to, id);
  // On a phone a lane is a third of a screen: the first three and your own stay, the rest fold.
  const folded = (p: SalesMonthPerson, i: number) => i >= 3 && p.id !== viewerId;

  return (
    <Panel icon={Flag} hue="gold" title="The race" note={month.whole ? `Everyone: ${month.whole.pct}% of ${month.whole.unit === "value" ? gameMoney(month.whole.target) : `${month.whole.target} bookings`}` : "Each lead once, by its first payment"} id="team">
      {people.length === 0 ? (
        <p className="text-body text-muted-foreground">Nobody has a target this month. Set them on the Leads page.</p>
      ) : (
        <>
          {people.length > 1 && <Podium steps={[step(0), step(1), step(2)]} viewerId={viewerId} laneOf={laneOf} hrefOf={sold} amount={(p) => `${amount(p, p.achieved)} of ${amount(p, p.target)}`} exact={exact} />}
          <RaceFold more={people.filter((p, i) => folded(p, i)).length}>
          <ol className="flex flex-col gap-1" aria-label="Everyone in the race">
            {people.map((p, i) => (
              <li key={p.id} className={folded(p, i) ? RACE_FOLDED_ROW : undefined}>
                <LaneRow
                  p={p}
                  place={p.achieved > 0 ? i + 1 : null}
                  lane={laneOf(p.id)}
                  tag={p.id === headId ? "Head of Sales" : p.id === viewerId ? "You" : `${p.leadsMonth} ${p.leadsMonth === 1 ? "lead" : "leads"}`}
                  me={p.id === viewerId}
                  pace={paceOfPerson(p, expected)}
                  tick={tick}
                  from={from}
                  to={to}
                  streak={streakText(closingStreak(weeklyRowOf(weekly, p)?.counts ?? []))}
                  move={moves?.get(p.id) ?? null}
                />
              </li>
            ))}
          </ol>
          </RaceFold>
        </>
      )}
      {people.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 text-detail text-muted-foreground">
          <span className="tabular-nums">
            <b className="font-bold text-foreground">Everyone</b> · <Link href={soldHref(from, to)} className="hover:underline"><span><b className="font-semibold text-foreground">{month.closes.length}</b> closed · {gameMoney(soldValue)}</span></Link> · <b className="font-semibold text-foreground">{sum("engagedToday")}</b> worked today · {sum("calls")} calls
          </span>
          <span className="flex flex-wrap gap-1.5">
            {sum("overdue") > 0 && <Link href={overdueHref()} className="rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">{sum("overdue")} overdue</Link>}
            {sum("cold") > 0 && <Link href={coldHref()} className="rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">{sum("cold")} going cold</Link>}
            {sum("wonNoPay") > 0 && <Link href={wonHref(from, to)} className="rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 hover:ring-2 hover:ring-rose-400/50 dark:text-rose-300">{sum("wonNoPay")} won, unpaid</Link>}
          </span>
        </div>
      )}
      <p className="text-meta text-muted-foreground">
        Ranked by share of each person&apos;s own target, as in the 7 PM report. The tick is where an even month would be today. Worked today = different leads called or noted. Next = the strongest move in that person&apos;s open leads; a quotation is not money until its advance comes in.
      </p>
    </Panel>
  );
}

function LaneRow({ p, place, lane, tag, me, pace, tick, from, to, streak, move }: { p: SalesMonthPerson; place: number | null; lane: Lane; tag: string; me: boolean; pace: ReturnType<typeof paceOfPerson>; tick: number | null; from: string; to: string; streak: string | null; move: NextMove | null }) {
  const sold = soldHref(from, to, p.id);
  const done = p.toGo === 0;
  const at = Math.min(100, Math.max(0, p.pct));
  const bad: { n: number; label: string; href: string; title: string }[] = [
    { n: p.overdue, label: "overdue", href: overdueHref(p.id), title: "Open leads whose follow-up time has passed" },
    { n: p.cold, label: "going cold", href: coldHref(p.id), title: "Open leads nobody has called or noted in 7 days" },
    { n: p.wonNoPay, label: "won, unpaid", href: wonHref(from, to, p.id), title: "Marked Won this month with no payment recorded" },
  ].filter((b) => b.n > 0);
  const bar = done ? GOLD_BAR : pace === "behind" ? "bg-[linear-gradient(90deg,oklch(0.62_0.2_20),oklch(0.72_0.18_30))]" : "bg-[linear-gradient(90deg,oklch(0.55_0.13_160),oklch(0.72_0.16_160))]";

  return (
    <div className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 rounded-2xl px-2 py-2.5 sm:gap-x-4", me && "bg-primary/6 ring-1 ring-inset ring-primary/15")}>
      <Link href={sold} className="relative mt-0.5 block size-11 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`${p.name}: open their bookings`}>
        <span className={cn("flex size-11 items-center justify-center rounded-full text-detail font-bold tracking-wide", lane.chip)} aria-hidden>
          {initials(p.name)}
        </span>
        <span className={cn("absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ring-2 ring-card", (place && MEDAL[place]) || "bg-muted text-muted-foreground")} aria-hidden>
          {place ?? "–"}
        </span>
      </Link>

      <div className="min-w-0">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex min-w-0 items-baseline gap-2">
            <Link href={sold} className="truncate text-copy font-bold text-foreground hover:underline">{p.name}</Link>
            <span className={cn("shrink-0 text-meta", me ? "rounded-md bg-primary px-1.5 py-px font-semibold text-primary-foreground" : "text-muted-foreground")}>{tag}</span>
          </div>
          <Link href={sold} className="shrink-0 whitespace-nowrap hover:underline" title={exact(p)}>
            <span className="numeric text-lede font-bold tabular-nums text-foreground">{amount(p, p.achieved)}</span>
            <span className="numeric ml-1.5 hidden text-detail tabular-nums text-muted-foreground sm:inline">of {amount(p, p.target)}</span>
            <span className={cn("numeric ml-2 text-detail font-bold tabular-nums", done ? "text-gold" : pace === "behind" ? "text-rose-600 dark:text-rose-300" : pace === "ahead" ? "text-emerald-700 dark:text-emerald-300" : "text-foreground")}>{p.pct}%</span>
          </Link>
        </div>

        {/* The track: the bar, the runner at its head, the finish on the right. */}
        <Link href={sold} className="mt-1.5 flex items-center gap-2 outline-none" aria-label={`${p.pct}% of target`}>
          <span className="relative block h-3.5 min-w-0 flex-1 rounded-full bg-foreground/8">
            <span className={cn("absolute inset-y-0 left-0 origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", bar)} style={{ width: `${at}%` }} />
            {tick !== null && !done && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/55" style={{ left: `${tick}%` }} title="Where an even month would be today" />}
            {at > 0 && !done && (
              <span
                className={cn("absolute top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-white shadow-sm animate-[race-run_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", lane.edge)}
                style={{ left: `${Math.min(98, Math.max(2, at))}%` }}
                aria-hidden
              />
            )}
          </span>
          {done ? <Trophy className="size-4 shrink-0 text-gold" fill="currentColor" aria-hidden /> : <Flag className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />}
        </Link>

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-detail text-muted-foreground">
          <span className="min-w-0 tabular-nums">
            <b className="font-semibold text-foreground">{p.bookedMonth}</b> closed ·{" "}
            <b className={cn("font-semibold", p.engagedToday > 0 ? "text-foreground" : "text-rose-600 dark:text-rose-300")}>{p.engagedToday}</b> worked today ·{" "}
            {p.calls} {p.calls === 1 ? "call" : "calls"} ·{" "}
            <Link href={quotedHref(p.id)} className="hover:underline" title="Quotations approved this month; opens their leads waiting for an answer"><span><b className="font-semibold text-foreground">{p.quotesMonth}</b> quoted</span></Link>
            {p.toGo > 0 && <span className={cn(pace === "behind" && "text-rose-600 dark:text-rose-300")}> · {amount(p, p.toGo)} to go</span>}
          </span>
          <span className="flex flex-wrap gap-1.5">
            {done && (
              <Chip className="bg-gold/15 text-amber-800 dark:text-gold-bright">
                <Trophy className="size-3" aria-hidden />
                {p.pct > 100 ? `Target done, ${p.pct - 100}% over` : "Target done"}
              </Chip>
            )}
            {streak && (
              <Chip className="bg-orange-500/12 text-orange-700 dark:text-orange-300">
                <Flame className="size-3" aria-hidden />
                {streak}
              </Chip>
            )}
            {bad.map((b) => (
              <Link key={b.label} href={b.href} title={b.title} className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-rose-500/12 px-1.5 py-0.5 text-meta font-semibold text-rose-700 outline-none hover:ring-2 hover:ring-rose-400/50 focus-visible:ring-2 focus-visible:ring-rose-400/60 dark:text-rose-300">
                {b.n} {b.label}
              </Link>
            ))}
            {bad.length === 0 && <Chip className="bg-emerald-500/12 text-emerald-800 dark:text-emerald-200">Nothing slipping</Chip>}
          </span>
        </div>

        {move && <NextLine move={move} href={moveHref(move.key, p.id)} />}
      </div>
    </div>
  );
}

/** One person's next move, with how much of what is left their waiting quotations would cover. */
function NextLine({ move, href }: { move: NextMove; href: string }) {
  const tone = move.key === "advance" || move.key === "done" ? "text-emerald-700 dark:text-emerald-300" : move.key === "quote" ? "text-amber-700 dark:text-amber-300" : "text-rose-600 dark:text-rose-300";
  return (
    <Link href={href} className="group mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-border/70 bg-card/60 px-2.5 py-1.5 outline-none transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary/60">
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-2 text-detail leading-snug text-foreground/90">
        <Compass className={cn("mt-0.5 size-3.5 shrink-0", tone)} aria-hidden />
        <span className="min-w-0">
          <b className={cn("font-semibold", tone)}>Next:</b> {move.text}
        </span>
      </span>
      {move.cover !== null && (
        <span className="flex shrink-0 items-center gap-2 text-meta text-muted-foreground" title="Their quotations waiting for an advance, against what they still have to do, if every one closes">
          <span className="relative block h-1.5 w-16 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
            <span className="absolute inset-y-0 left-0 rounded-full bg-emerald-500" style={{ width: `${move.cover}%` }} />
          </span>
          <span className="numeric tabular-nums">
            covers <b className="font-semibold text-foreground">{move.cover}%</b> of what is left
          </span>
        </span>
      )}
      <ArrowRight className="hidden size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 sm:block" aria-hidden />
    </Link>
  );
}

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-meta font-semibold", className)}>{children}</span>;
}
