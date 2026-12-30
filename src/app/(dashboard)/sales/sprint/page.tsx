import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { sessionAllows } from "@/lib/permission-claims";
import { loadTargetBoard } from "@/lib/crm/sales-targets.server";
import { managesLeads } from "@/lib/crm/lead-filters";
import { loadPipelines } from "@/lib/crm/sales-game.server";
import { gameMoney, MILESTONES } from "@/lib/crm/dashboard-game";
import { challengeOf, focusDeals, whatIfDeals } from "@/lib/crm/sales-sprint";
import { requireSprint, sprintDate } from "@/lib/crm/sales-sprint.server";
import { SprintHero } from "@/components/crm/sprint/sprint-hero";
import { WhatIf } from "@/components/crm/sprint/what-if";
import { FocusDeals } from "@/components/crm/sprint/focus-deals";
import { RulesDialog } from "@/components/crm/sprint/rules-dialog";
import { HEADER_LINK, SprintHeader } from "@/components/crm/sprint/sprint-header";

// ============================================================
// Sales sprint (owner's design, 30 Dec 2026; behind the `sales_sprint`
// switch): today's short version of the month. The level being chased, a
// "what if we close…" sum, and up to three deals to focus on.
//
// Nothing here is counted afresh: the target and its levels are the
// dashboard's (target board, lib/crm/dashboard-game) and the deals are the
// game plan's own lists (lib/crm/game-plan), so this page and the dashboard
// can never disagree. A manager sees the team; a salesperson their own;
// anyone else (open to all staff since 30 Dec 2026) the team's month, and
// the deal lists only if they can open leads. The page only shows and
// suggests: it awards no points and changes nothing.
// ============================================================

export const metadata: Metadata = { title: "Sales sprint" };
export const dynamic = "force-dynamic";

export default async function SalesSprintPage() {
  const { session, user } = await requireSprint();

  const now = new Date();
  const canOpenLeads = sessionAllows(session, "leads:read");
  const viewer = { id: user.id, role: user.role ?? "" };
  // A manager sees the team and a salesperson their own month. Anyone else has
  // no target of their own, so they are shown the team's (owner, 30 Dec 2026:
  // the sprint is open to all staff).
  const board = (await loadTargetBoard(viewer, now)) ?? (managesLeads(viewer.role) ? null : await loadTargetBoard(viewer, now, { team: true }));
  const amount = (n: number) => (board?.plan.unit === "value" ? gameMoney(n) : `${Math.round(n)} ${Math.round(n) === 1 ? "booking" : "bookings"}`);
  // Points as set in the app today: the Rules dialog and the cards show these and nothing else.
  const velosRows = await prisma.velosConfig
    .findMany({ where: { eventType: { in: ["advance_received", "quote_sent", "site_visit_done", "payment_collected_on_or_before_due"] } }, orderBy: { points: "desc" }, select: { eventType: true, points: true, label: true } })
    .catch(() => []);
  const assistSet = await prisma.velosConfig.count({ where: { eventType: "assist_credit" } }).catch(() => 0);

  const header = (
    <SprintHeader eyebrow={`${board?.team === false ? "Your sprint" : "Sales team"} · ${sprintDate(now)}`} title="Today’s sales sprint.">
      <RulesDialog
        levels={board && board.plan.target > 0 ? MILESTONES.map((m, i) => ({ name: i === 3 ? "Target" : `Level ${i + 1}`, pct: m, amount: amount((board.plan.target * m) / 100) })) : []}
        velos={velosRows.filter((r) => r.points !== 0).map((r) => ({ label: r.label, points: r.points }))}
      />
      <Link href="/dashboard" className={HEADER_LINK}>
        Dashboard
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </SprintHeader>
  );

  if (!board) {
    return (
      <div className="space-y-5 sm:space-y-6">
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
  // The deal lists name customers and their quotations: only for people who can open leads.
  const pipes = canOpenLeads ? await loadPipelines(owners, now, undefined, 8) : null;
  const nameById: Record<string, string> = Object.fromEntries(board.people.map((p) => [p.id, p.name.split(" ")[0] ?? p.name]));
  const noBookingYet = new Set(team ? board.people.filter((p) => p.plan.achieved <= 0).map((p) => p.id) : []);
  const challenge = challengeOf(board.plan);
  const deals = pipes ? focusDeals(pipes.all, noBookingYet, (id) => (id ? (nameById[id] ?? null) : null)) : [];
  const advance = velosRows.find((r) => r.eventType === "advance_received")?.points ?? null;
  const velos = { advance: advance !== null && advance > 0 ? advance : null, assist: assistSet > 0 };

  return (
    <div className="space-y-5 sm:space-y-6">
      {header}

      {pipes ? (
        <>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <SprintHero plan={board.plan} challenge={challenge} team={team} month={board.month} amount={amount} raceHref="/sales/sprint/competitions" />
            <WhatIf
              plan={{ achieved: board.plan.achieved, target: board.plan.target, unit: board.plan.unit }}
              level={challenge.done ? null : { no: challenge.level, amount: challenge.amount }}
              deals={whatIfDeals(pipes.all)}
              owners={team ? nameById : {}}
            />
          </div>

          <FocusDeals deals={deals} owners={team ? nameById : {}} canOpenLeads={canOpenLeads} velos={velos} listHref={canOpenLeads ? "/leads" : null} />
        </>
      ) : (
        <>
          <SprintHero plan={board.plan} challenge={challenge} team={team} month={board.month} amount={amount} raceHref="/sales/sprint/competitions" />
          <p className="rounded-[22px] border border-dashed border-border bg-card p-5 text-body text-muted-foreground">
            This is the sales team&rsquo;s month. The deals behind it are shown to people who work on leads. See who leads in{" "}
            <Link href="/sales/sprint/competitions" className="font-semibold text-primary hover:underline">
              Competitions
            </Link>
            , and your own points in{" "}
            <Link href="/sales/sprint/earn" className="font-semibold text-primary hover:underline">
              Earn Velos
            </Link>
            .
          </p>
        </>
      )}

      <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-4 text-detail text-muted-foreground">
        <span className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          A booking counts when its first advance is recorded, without GST. This page only suggests: it awards nothing and changes nothing.
        </span>
        <Link href="/sales/sprint/earn" className="inline-flex min-h-10 items-center rounded-lg font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
          How Velos are earned
        </Link>
      </p>
    </div>
  );
}
