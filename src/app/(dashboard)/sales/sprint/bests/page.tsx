import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarCheck, Check, Flame, Gem, IndianRupee, Lock, Medal, type LucideIcon } from "lucide-react";
import { getIdentityProgress } from "@/actions/velos.actions";
import { HEADER_BUTTON, HEADER_LINK, SprintHeader } from "@/components/crm/sprint/sprint-header";
import { closingStreak, gameMoney, weeklyRowOf } from "@/lib/crm/dashboard-game";
import { istMonthOf } from "@/lib/crm/ist-month";
import { requireSprint } from "@/lib/crm/sales-sprint.server";
import { monthAgainstTarget } from "@/lib/crm/sales-targets.server";
import { bestOf, type Best } from "@/lib/crm/sprint-extras";
import { loadWeeklyClosures } from "@/lib/crm/weekly-closures.server";
import { prisma } from "@/lib/prisma";
import { currentPeriod, VELOS_TIERS } from "@/lib/velos/config";

// ============================================================
// Personal bests (owner's design, 30 Dec 2026): each person against their own
// earlier record, never against a colleague. Private: a page shows only the
// viewer's own figures.
//
// Nothing is counted afresh. Monthly sales are the month against target
// (first advances, without GST) for this and the five months before; weekly
// bookings are the closures-by-week table (three months); Velos are the
// ledger. Beating a record awards nothing: it is only shown.
// ============================================================

export const metadata: Metadata = { title: "Personal bests" };
export const dynamic = "force-dynamic";

/** How many earlier months the monthly record looks back over. */
const MONTHS_BACK = 5;

export default async function PersonalBestsPage() {
  const { user } = await requireSprint();
  const now = new Date();
  const { year, month } = istMonthOf(now);
  // The 15th of each month, India midday: safely inside the month whatever the time zone.
  const months = Array.from({ length: MONTHS_BACK + 1 }, (_, i) => new Date(Date.UTC(year, month - 1 - i, 15, 6)));
  const monthName = (d: Date) => new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(d);

  const [sales, weekly, ledger, identity] = await Promise.all([
    Promise.all(months.map((d) => monthAgainstTarget(user.id, d).then((m) => m.get(user.id)?.value ?? 0))),
    loadWeeklyClosures(now).catch(() => null),
    prisma.velosLedger.groupBy({ by: ["period"], where: { userId: user.id }, _sum: { points: true } }).catch(() => []),
    getIdentityProgress(),
  ]);

  const row = weeklyRowOf(weekly, { id: user.id, name: user.name });
  const counts = row?.counts ?? [];
  const period = currentPeriod();
  const velosNow = ledger.find((l) => l.period === period)?._sum.points ?? 0;
  const velosBefore = ledger.filter((l) => l.period !== period).map((l) => l._sum.points ?? 0);
  const streak = closingStreak(counts);

  const money = bestOf(sales[0]!, sales.slice(1), 1);
  const bestMonth = money.best === null ? null : monthName(months[sales.indexOf(money.best, 1)]!);
  const week = bestOf(counts[0] ?? 0, counts.slice(1));
  const velos = bestOf(velosNow, velosBefore);
  const count = (n: number, one: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : `${one}s`}`;

  const cards: { key: string; icon: LucideIcon; hue: string; title: string; b: Best; now: string; best: string | null; left: string | null; scope: string }[] = [
    { key: "sales", icon: IndianRupee, hue: "bg-emerald-600", title: "Monthly sales", b: money, now: gameMoney(money.now), best: money.best === null ? null : `${gameMoney(money.best)}${bestMonth ? ` · ${bestMonth}` : ""}`, left: money.toBeat ? gameMoney(money.toBeat) : null, scope: `This month against your last ${MONTHS_BACK} months` },
    { key: "week", icon: CalendarCheck, hue: "bg-sky-600", title: "Weekly bookings", b: week, now: String(week.now), best: week.best === null ? null : String(week.best), left: week.toBeat ? count(week.toBeat, "booking") : null, scope: "This week against your last three months" },
    { key: "velos", icon: Gem, hue: "bg-violet-600", title: "Monthly Velos", b: velos, now: `${velos.now.toLocaleString("en-IN")} V`, best: velos.best === null ? null : `${velos.best.toLocaleString("en-IN")} V`, left: velos.toBeat ? `${velos.toBeat.toLocaleString("en-IN")} V` : null, scope: "This month against every earlier month" },
  ];
  const tierIndex = identity ? VELOS_TIERS.findIndex((t) => t.key === identity.tierKey) : -1;

  return (
    <div className="space-y-5 sm:space-y-6">
      <SprintHeader eyebrow={`${user.name || "You"} · Private`} title="Personal bests.">
        <Link href="/sales/sprint" className={HEADER_BUTTON}>
          Plan my day
        </Link>
      </SprintHeader>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* The one record to chase: this month's sales against the person's own best month. */}
        <section aria-label="My challenge" className="relative isolate flex min-h-[230px] flex-col overflow-hidden rounded-[22px] bg-[#4b0c2d] p-5 text-white shadow-premium sm:p-8">
          <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(520px_260px_at_88%_0%,#c9a24b55,transparent_70%),linear-gradient(135deg,#5a1038,#3a0a24)]" />
          <p className="flex items-center gap-2 text-detail font-semibold uppercase tracking-[0.1em] text-gold-bright">
            <Medal className="size-4" aria-hidden />
            My challenge · Monthly sales
          </p>
          <p className="mt-4 text-[36px] font-bold leading-[1.05] tracking-[-0.03em] sm:text-[46px]">
            {money.best === null ? (
              <span className="numeric">{gameMoney(money.now)}</span>
            ) : money.beaten ? (
              <>New personal best</>
            ) : (
              <>
                <span className="numeric">{gameMoney(money.toBeat!)}</span> <span className="font-serif font-semibold tracking-[-0.02em]">to win</span>
              </>
            )}
          </p>
          <p className="mt-2.5 max-w-xl text-copy text-white/85">
            {money.best === null
              ? `Booked this month. No earlier month in the last ${MONTHS_BACK} has a booking under your name, so this month sets your record.`
              : money.beaten
                ? `${gameMoney(money.now)} this month, past your record of ${gameMoney(money.best)} in ${bestMonth}.`
                : `${gameMoney(money.now)} so far. Your record is ${gameMoney(money.best)}, in ${bestMonth}.`}
          </p>
          {money.best !== null && (
            <div className="mt-auto pt-6">
              <div className="h-2 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.floor((money.now / money.best) * 100))} aria-label="This month against your record">
                <div className="h-full rounded-full bg-gradient-to-r from-[#ff8a5c] via-gold-bright to-[#ffe1a0]" style={{ width: `${Math.max(2, Math.min(100, (money.now / money.best) * 100))}%` }} />
              </div>
            </div>
          )}
        </section>

        {/* The Velos ladder: the app's own four stages. */}
        <section aria-label="My level" className="flex flex-col rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-detail font-semibold uppercase tracking-[0.08em] text-muted-foreground">My level</p>
              <p className="mt-1 text-title font-semibold text-foreground">{identity ? `${identity.identity} · Level ${tierIndex + 1} of ${VELOS_TIERS.length}` : "Not started"}</p>
            </div>
            <span className="numeric rounded-full bg-primary/10 px-2.5 py-1 text-detail font-bold text-primary">{(identity?.lifetime ?? 0).toLocaleString("en-IN")} lifetime V</span>
          </div>
          <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4" aria-label="The four levels">
            {VELOS_TIERS.map((t, i) => (
              <li key={t.key} className={`rounded-xl border px-3 py-2 ${i === tierIndex ? "border-primary/50 bg-primary/[0.07]" : i < tierIndex ? "border-emerald-500/30 bg-emerald-500/[0.07]" : "border-border bg-muted/40"}`}>
                <span className="flex items-center gap-1.5 text-detail font-semibold text-foreground">
                  {i < tierIndex ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : i > tierIndex ? <Lock className="size-3.5 text-muted-foreground" aria-hidden /> : <Medal className="size-3.5 text-primary" aria-hidden />}
                  {t.salesIdentity}
                </span>
                <span className="numeric text-detail text-muted-foreground">{t.minLifetime.toLocaleString("en-IN")} V</span>
              </li>
            ))}
          </ol>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-4">
            <p className="text-body text-muted-foreground">
              {identity?.next ? (
                <>
                  <span className="numeric font-semibold text-foreground">{identity.next.toNext.toLocaleString("en-IN")} V</span> to {identity.next.identity}
                </>
              ) : (
                "The top level."
              )}
              {streak.weeks >= 2 && (
                <span className="ml-3 inline-flex items-center gap-1 font-semibold text-foreground">
                  <Flame className="size-4 text-orange-500" aria-hidden />
                  {streak.weeks}
                  {streak.capped ? "+" : ""} week streak
                </span>
              )}
            </p>
            <Link href="/performance/velos" className={HEADER_LINK}>
              Level guide
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </section>
      </div>

      <section aria-label="Beat your own record">
        <h2 className="text-title font-semibold text-foreground">Beat your own record</h2>
        <p className="mt-0.5 text-body text-muted-foreground">Only you see this page. Each card is you against your own earlier best.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((c) => (
            <article key={c.key} className="flex flex-col rounded-[22px] border border-border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2.5">
                <span className={`grid size-9 place-items-center rounded-xl text-white ${c.hue}`}>
                  <c.icon className="size-[18px]" aria-hidden />
                </span>
                <h3 className="text-copy font-semibold text-foreground">{c.title}</h3>
              </div>
              <p className="numeric mt-4 text-[28px] font-bold leading-none tracking-[-0.02em] text-foreground">{c.now}</p>
              <p className="mt-2 text-detail text-muted-foreground">{c.best ? `previous best · ${c.best}` : "No earlier record yet"}</p>
              <p className={`mt-3 inline-flex w-fit rounded-full px-2.5 py-1 text-detail font-bold ${c.b.beaten ? "bg-emerald-500/14 text-emerald-800 dark:text-emerald-300" : "bg-primary/10 text-primary"}`}>
                {c.b.beaten ? "New personal best" : c.left ? `${c.left} more to win` : "This one sets your record"}
              </p>
              <p className="mt-auto pt-4 text-detail text-muted-foreground">{c.scope}</p>
            </article>
          ))}
          <article className="flex flex-col rounded-[22px] border border-border bg-card p-5 shadow-card">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl bg-orange-500 text-white">
                <Flame className="size-[18px]" aria-hidden />
              </span>
              <h3 className="text-copy font-semibold text-foreground">Selling streak</h3>
            </div>
            <p className="numeric mt-4 text-[28px] font-bold leading-none tracking-[-0.02em] text-foreground">
              {streak.weeks}
              {streak.capped ? "+" : ""} {streak.weeks === 1 ? "week" : "weeks"}
            </p>
            <p className="mt-2 text-detail text-muted-foreground">in a row with at least one booking</p>
            <p className="mt-3 inline-flex w-fit rounded-full bg-primary/10 px-2.5 py-1 text-detail font-bold text-primary">
              {(counts[0] ?? 0) > 0 ? "This week is in" : streak.weeks > 0 ? "A booking this week keeps it" : "A booking this week starts one"}
            </p>
            <p className="mt-auto pt-4 text-detail text-muted-foreground">From the last three months of closures</p>
          </article>
        </div>
      </section>

      <p className="border-t border-border pt-4 text-detail text-muted-foreground">
        Sales count when the first advance is recorded, without GST. Beating a record is shown here only: it adds no Velos and no pay.{" "}
        <Link href="/performance/badges" className="font-semibold text-primary hover:underline">
          My badges
        </Link>
      </p>
    </div>
  );
}
