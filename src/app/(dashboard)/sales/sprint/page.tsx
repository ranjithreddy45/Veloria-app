import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDown, Flag, Gem, ShieldCheck, Zap } from "lucide-react";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { isVenueScopedRole } from "@/lib/roles";
import { sessionAllows } from "@/lib/permission-claims";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { loadTargetBoard } from "@/lib/crm/sales-targets.server";
import { loadPipelines } from "@/lib/crm/sales-game.server";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { challengeOf, focusDeals, whatIfDeals } from "@/lib/crm/sales-sprint";
import { SprintHero } from "@/components/crm/sprint/sprint-hero";
import { WhatIf } from "@/components/crm/sprint/what-if";
import { FocusDeals } from "@/components/crm/sprint/focus-deals";

// ============================================================
// Sales sprint (owner's design, 30 Dec 2026; behind the `sales_sprint`
// switch): today's short version of the month. The level being chased, a
// "what if we close…" sum, and up to three deals to focus on.
//
// Nothing here is counted afresh: the target and its levels are the
// dashboard's (target board, lib/crm/dashboard-game) and the deals are the
// game plan's own lists (lib/crm/game-plan), so this page and the dashboard
// can never disagree. A manager sees the team; a salesperson their own. The
// page only shows and suggests: it awards no points and changes nothing.
// ============================================================

export const metadata: Metadata = { title: "Sales sprint" };
export const dynamic = "force-dynamic";

const TAB = "inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-body font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60";

export default async function SalesSprintPage() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) redirect("/sign-in");
  if (isVenueScopedRole(user.role)) redirect("/dashboard");
  if (!(await isHrOpsFlagOn("sales_sprint"))) redirect("/sales/dashboard");

  const now = new Date();
  const canOpenLeads = sessionAllows(session, "leads:read");
  const board = await loadTargetBoard({ id: user.id, role: user.role ?? "" }, now);
  const date = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long" }).format(now);

  const header = (
    <>
      <nav aria-label="Sales sprint" className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-border bg-card p-1.5 shadow-card">
        <span aria-current="page" className={`${TAB} bg-primary text-primary-foreground shadow-sm`}>
          <Zap className="size-4" aria-hidden />
          Sales sprint
        </span>
        <Link href="/dashboard#race" className={`${TAB} text-foreground hover:bg-accent`}>
          <Flag className="size-4 text-muted-foreground" aria-hidden />
          The race
        </Link>
        <Link href="/performance/velos" className={`${TAB} text-foreground hover:bg-accent`}>
          <Gem className="size-4 text-muted-foreground" aria-hidden />
          Velos
        </Link>
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <p className="text-detail font-semibold uppercase tracking-[0.1em] text-primary">
            {board?.team === false ? "Your sprint" : "Sales team"} · {date}
          </p>
          <h1 className="mt-1">Today’s sales sprint.</h1>
        </div>
        <Link href="/dashboard" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg text-body font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
          Dashboard
          <ArrowDown className="size-4 -rotate-90" aria-hidden />
        </Link>
      </div>
    </>
  );

  if (!board) {
    return (
      <div className="space-y-5">
        {header}
        <div className="rounded-[22px] border border-dashed border-border bg-card p-8 text-center">
          <p className="text-lede font-semibold text-foreground">No target is set for this month</p>
          <p className="mx-auto mt-1.5 max-w-md text-body text-muted-foreground">The sprint chases the month&rsquo;s target, level by level. Once a target is set, today&rsquo;s challenge shows here.</p>
          <Link href="/sales/dashboard" className="mt-4 inline-flex min-h-10 items-center rounded-xl bg-primary px-4 text-body font-semibold text-primary-foreground">
            Open the Sales dashboard
          </Link>
        </div>
      </div>
    );
  }

  // The same owners the dashboard's game plan reads: the team for a manager, the viewer alone otherwise.
  const team = board.team && board.people.length > 0;
  const owners = team ? board.people.map((p) => p.id) : [user.id];
  const [pipes, velosRows] = await Promise.all([
    loadPipelines(owners, now, undefined, 8),
    prisma.velosConfig.findMany({ where: { eventType: { in: ["advance_received", "assist_credit"] } }, select: { eventType: true, points: true } }).catch(() => []),
  ]);
  const nameById: Record<string, string> = Object.fromEntries(board.people.map((p) => [p.id, p.name.split(" ")[0] ?? p.name]));
  const noBookingYet = new Set(team ? board.people.filter((p) => p.plan.achieved <= 0).map((p) => p.id) : []);
  const challenge = challengeOf(board.plan);
  const amount = (n: number) => (board.plan.unit === "value" ? gameMoney(n) : `${Math.round(n)} ${Math.round(n) === 1 ? "booking" : "bookings"}`);
  const deals = focusDeals(pipes.all, noBookingYet, (id) => (id ? (nameById[id] ?? null) : null));
  const advance = velosRows.find((r) => r.eventType === "advance_received")?.points ?? null;
  const velos = { advance: advance !== null && advance > 0 ? advance : null, assist: velosRows.some((r) => r.eventType === "assist_credit") };

  return (
    <div className="space-y-5 sm:space-y-6">
      {header}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SprintHero plan={board.plan} challenge={challenge} team={team} month={board.month} amount={amount} raceHref="/dashboard#race" />
        <WhatIf
          plan={{ achieved: board.plan.achieved, target: board.plan.target, unit: board.plan.unit }}
          level={challenge.done ? null : { no: challenge.level, amount: challenge.amount }}
          deals={whatIfDeals(pipes.all)}
          owners={team ? nameById : {}}
        />
      </div>

      <FocusDeals deals={deals} owners={team ? nameById : {}} canOpenLeads={canOpenLeads} velos={velos} listHref={canOpenLeads ? "/leads" : null} />

      <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-4 text-detail text-muted-foreground">
        <span className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          A booking counts when its first advance is recorded, without GST. This page only suggests: it awards nothing and changes nothing.
        </span>
        <Link href="/performance/velos" className="inline-flex min-h-10 items-center rounded-lg font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
          How Velos are earned
        </Link>
      </p>
    </div>
  );
}
