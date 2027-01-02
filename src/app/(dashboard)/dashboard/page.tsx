import * as React from "react";
import type { Metadata } from "next";
import { auth } from "@/../auth";
import { getDashboardFullData } from "@/actions/dashboard-full.actions";
import { hasPermission } from "@/lib/permissions";
import { sessionAllows, visibleActions } from "@/lib/permission-claims";
import type { HubActionSpec } from "@/components/ui/quick-actions";
import { ArenaCelebration } from "@/components/crm/arena/arena-celebration";
import { GamePlanPanel, PushPanel } from "@/components/crm/arena/game-plan";
import { RaceArena } from "@/components/crm/arena/race-arena";
import { LatestWins, TeamQuests, TeamRecords } from "@/components/crm/arena/team-quests";
import { chase, CloseToday } from "@/components/crm/sales-game";
import { gameMoney, latestWins, levelOf, teamQuests, teamRecords } from "@/lib/crm/dashboard-game";
import { gamePlan, planListHref, whoNeedsAPush } from "@/lib/crm/game-plan";
import { istDayKey, istMonthOf } from "@/lib/crm/ist-month";
import { loadPipelines, loadSalesGame } from "@/lib/crm/sales-game.server";
import { loadTargetBoard } from "@/lib/crm/sales-targets.server";
import { WeeklyClosures } from "@/components/crm/weekly-closures";
import { loadWeeklyClosures } from "@/lib/crm/weekly-closures.server";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { loadFollowUpHolders, loadFollowUps, loadWaitingApprovals } from "@/lib/home/needs-attention.server";
import type { AttentionRow } from "@/lib/home/needs-attention";
import type { AttentionData } from "./_components/attention-list";
import { FullDashboardView } from "./_components/full-dashboard-view";
import { SalesTools, VelosCard } from "./_components/team-cards";
import { isStaffRole, isVenueScopedRole } from "@/lib/roles";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { getCrmHomeData } from "@/lib/crm-venue/home-data";
import { CrmHome } from "@/components/crm-venue/crm-home";
import { loadCollections } from "@/lib/finance/collections.server";
import { CollectionsPanel } from "./_components/collections-panel";
import { loadTargetHero } from "@/lib/crm/target-hero.server";
import { mayChangeTargets } from "@/lib/sales-ops/access.server";
import { loadMarginSummary } from "@/lib/finance/sales-margin.server";

export const metadata: Metadata = { title: "Dashboard · Veloria Grand" };

export default async function DashboardPage() {
  // A Customer Relationship Manager gets their own venue home. The company-wide
  // team dashboard (cash, booked value, every venue's events) is never loaded
  // for that role — getDashboardFullData refuses it server-side as well.
  const crmSession = await auth();
  if (isVenueScopedRole(crmSession?.user?.role)) {
    const scope = await venueScopeFor(crmSession!.user);
    const data = await getCrmHomeData(scope);
    const firstName = (crmSession?.user?.name ?? "").trim().split(/\s+/)[0] || "there";
    return <CrmHome data={data} firstName={firstName} />;
  }

  // Collections (owner, 21 Dec 2026): management, Finance and the Head of
  // Sales see everyone, a salesperson their own bookings, anyone else nothing
  // (null). Started now so it runs alongside everything below; a failure only
  // hides the panel.
  const collectionsLoad = loadCollections(crmSession?.user).catch((e) => {
    console.error("[COLLECTIONS_PANEL_ERROR]", e);
    return null;
  });

  const [fullData, session] = await Promise.all([getDashboardFullData(), auth()]);

  if (!fullData) {
    return (
      <div className="mx-auto max-w-[62ch] py-10 text-white">
        <h1 className="text-2xl font-bold">The team home is not available for this account.</h1>
        <p className="mt-2 text-slate-400">
          Your role does not include the team dashboard. If that is unexpected, ask an administrator to check your role.
        </p>
      </div>
    );
  }

  const role = (session?.user?.role as string | undefined) ?? "";

  // The hub's shortcuts, in the order the owner approved. Every chip is the
  // destination's module chip from src/config/modules.ts (the dashboard's
  // anchors: leads emerald, quotations indigo, payments cyan, site visits
  // amber, availability pink). "New lead" is the page's primary action: the
  // filled plum pill, whose inverse chip carries the leads glyph rather than a
  // Plus, as each hub pill shows where it goes (owner decision 3;
  // QuickActions `hub`).
  //
  // Each pill shows only to someone who can actually open its destination,
  // under the same override-aware rule middleware applies (visibleActions):
  // - the destination's route permission, always;
  // - plus what the destination itself enforces: /leads/new saves through
  //   createLead (leads:create), /quotations/new through createSalesQuotation
  //   (quotes:create), and /site-visits re-checks tastings:read. All three
  //   check the static role matrix, so `when` repeats that check: an override
  //   that middleware honours would still be refused there.
  //
  // Copy: the approved labels and hints in sentence case, with three renames
  // the owner decided so that no pill promises what its destination doesn't
  // do (design spec R16). Each now names its destination, as the sidebar does,
  // and keeps its position and hue:
  // - "Record Payment" / "Add client payment" became "Payments" / "Track
  //   collections": /payments lists payments and records none.
  // - "Schedule visit" / "Site visit / tasting" became "Site visits" / "Tours
  //   & tastings": staff don't schedule at /site-visits; prospects book their
  //   own tours and tastings from the public scheduler.
  // - "New booking hold" / "Block a venue slot" became "Slot availability" /
  //   "See free slots": /availability shows which slots are free and places
  //   no hold.
  // "Inquiry" is spelt "enquiry" (R16).
  const quickActions = visibleActions<HubActionSpec>(session, [
    {
      href: "/leads/new",
      label: "New lead",
      hint: "Add a new enquiry",
      primary: true,
      permission: "leads:create",
      when: hasPermission(role, "leads:create"),
    },
    {
      href: "/quotations/new",
      label: "Create quotation",
      hint: "Generate proposal",
      permission: "quotes:create",
      when: hasPermission(role, "quotes:create"),
    },
    {
      href: "/payments",
      label: "Payments",
      hint: "Track collections",
    },
    {
      href: "/site-visits",
      label: "Site visits",
      hint: "Tours & tastings",
      when: hasPermission(role, "tastings:read"),
    },
    {
      href: "/availability",
      label: "Slot availability",
      hint: "See free slots",
    },
  ]);

  // The Open leads tile links to /leads; only for someone middleware lets in.
  const canOpenLeads = sessionAllows(session, "leads:read");

  // This month's sales target: the team's for a lead manager, their own for a
  // salesperson. The page must still open if it cannot be read.
  const viewerId = canOpenLeads ? session?.user?.id : undefined;
  const targetsLoad = viewerId
    ? Promise.all([
        loadTargetBoard({ id: viewerId, role }).catch((e) => {
          console.error("[TARGET_BOARD_ERROR]", e);
          return null;
        }),
        loadSalesGame(viewerId).catch((e) => {
          console.error("[SALES_GAME_ERROR]", e);
          return null;
        }),
        // Everyone who sees the race sees who closed how many each week.
        loadWeeklyClosures().catch((e) => {
          console.error("[WEEKLY_CLOSURES_ERROR]", e);
          return null;
        }),
      ])
    : Promise.resolve([null, null, null] as const);
  const now = new Date();
  const { year, month } = istMonthOf(now);
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  // Margin on the month's bookings (owner, 19 Dec 2026: margin, not revenue;
  // 29 Dec: open to the whole team, never to a customer). The target card
  // carries it for whoever may open leads; staff who may not get a tile.
  const heroLoad =
    viewerId && isStaffRole(role)
      ? (hasPermission(role, "leads:assign") ? mayChangeTargets({ id: viewerId, role }) : Promise.resolve(false))
          .then((edit) => loadTargetHero({ id: viewerId, role }, { edit, editVenues: sessionAllows(session, "settings:venues") }, now))
          .catch((e) => {
            console.error("[TARGET_HERO_ERROR]", e);
            return null;
          })
      : Promise.resolve(null);
  const marginLoad = isStaffRole(role) && !viewerId
    ? loadMarginSummary(monthKey).catch((e) => {
        console.error("[DASHBOARD_MARGIN_ERROR]", e);
        return null;
      })
    : Promise.resolve(null);
  // Needs attention: follow-ups for whoever may open leads, quotations for
  // whoever may approve them (the approvals list's own rule). A failure only hides that kind.
  const canApprove = sessionAllows(session, "quotes:approve");
  const safely = <T,>(tag: string, load: Promise<T>) =>
    load.catch((e) => {
      console.error(tag, e);
      return null;
    });
  const attentionLoad = Promise.all([
    canOpenLeads ? safely("[DASHBOARD_FOLLOWUPS_ERROR]", loadFollowUps(null, now)) : null,
    canOpenLeads ? safely("[DASHBOARD_HOLDERS_ERROR]", loadFollowUpHolders(now)) : null,
    canApprove ? safely("[DASHBOARD_APPROVALS_ERROR]", loadWaitingApprovals()) : null,
  ]);
  const [[board, game, weekly], collections, margin, hero, [everyone, holders, approvals]] = await Promise.all([targetsLoad, collectionsLoad, marginLoad, heroLoad, attentionLoad]);

  // Every number opens its list (owner, 22 Dec 2026), only where this person
  // may open that list: each target's route permission, override-aware.
  const canOpen = {
    leads: canOpenLeads,
    payments: sessionAllows(session, "payments:read"),
    collections: sessionAllows(session, "invoices:read"),
    bookings: sessionAllows(session, "bookings:read"),
    performance: sessionAllows(session, "performance:read"),
    approvals: canApprove,
  };

  // The game layer (30 Dec 2026): the target as a mission with levels, the race
  // with a podium, quests the team shares and the newest closures. All of it
  // is read off the three loads above (lib/crm/dashboard-game); nothing is
  // counted afresh, and nothing here awards points or pay.
  const racers = game?.racers ?? [];
  const me = racers.find((r) => r.id === viewerId) ?? null;
  const quests = game && racers.length > 0 ? teamQuests({ team: game.team, racers, weekTotals: weekly?.totals ?? null, money: gameMoney }) : [];
  const wins = racers.length > 0 ? latestWins(weekly) : [];
  const records = game && racers.length > 0 ? teamRecords(weekly, { key: monthKey, name: game.month }) : [];
  // Quests, wins and records sit three across under the race; only the ones with something to show.
  const trio = [
    quests.length > 0 && <TeamQuests key="quests" quests={quests} />,
    wins.length > 0 && <LatestWins key="wins" wins={wins} today={istDayKey(now)} />,
    records.length > 0 && <TeamRecords key="records" records={records} viewerName={me?.name ?? null} />,
  ].filter(Boolean);

  // The game plan: what to do next to reach the target, read off the open
  // leads (lib/crm/game-plan). A manager gets the team's, a salesperson their
  // own. It only suggests; it changes nothing.
  const teamPlan = !!board?.team && board.people.length > 0;
  const planOwners = teamPlan ? board!.people.map((x) => x.id) : viewerId && board ? [viewerId] : [];
  const pipelines = board && planOwners.length > 0 ? await loadPipelines(planOwners, now) : null;
  const plan = board && pipelines ? gamePlan({ plan: board.plan, pipeline: pipelines.all, each: board.bookings?.each ?? null, team: teamPlan, money: gameMoney }) : null;
  const nameOf = new Map(board?.people.map((x) => [x.id, x.name]) ?? []);

  // Needs attention opens on a salesperson's own list, on everyone's for a
  // manager; the picker changes it.
  const payments: AttentionRow[] | null =
    collections?.overdue.map((r) => ({
      id: `due-${r.invoiceId}-${r.dueKey}-${r.step}`,
      kind: "payment" as const,
      name: maskPhoneName(r.customer ?? r.invoiceNumber),
      what: `${r.step} overdue`,
      ownerId: r.ownerId,
      ownerName: r.ownerName,
      dueKey: r.dueKey,
      amount: r.unpaid,
      href: `/invoices/${r.invoiceId}`,
    })) ?? null;
  const people = new Map<string, string>(holders?.map((h) => [h.id, h.name]) ?? []);
  for (const r of [...(payments ?? []), ...(approvals?.rows ?? [])]) if (r.ownerId && r.ownerName && !people.has(r.ownerId)) people.set(r.ownerId, r.ownerName);
  const startWith = canOpenLeads && role === "SALES_EXEC" && viewerId && !board?.team ? viewerId : null;
  if (startWith) people.set(startWith, fullData.user.name);
  const attention: AttentionData = {
    // Their own list, or none at all: never the team's under "Only mine".
    followups: startWith && everyone ? await safely("[DASHBOARD_FOLLOWUPS_ERROR]", loadFollowUps(startWith, now)) : everyone,
    payments,
    paymentsOf: collections?.scope === "own" ? (viewerId ?? null) : null,
    approvals,
    unavailable: (canOpenLeads && !everyone) || (canApprove && !approvals),
    people: [...people].map(([id, name]) => ({ id, name })),
    startWith,
  };

  const hasRace = !!game && racers.length > 0;
  const hasClosures = !!weekly && !!viewerId && weekly.rows.length > 0;
  const teamSections = [
    ["tools", "Sales tools"],
    hasRace && ["race", `${game.month} race`],
    trio.length > 0 && ["game", "Quests, wins and records"],
    hasClosures && ["closures", "Closures by week"],
    fullData.velosLeaderboard.length > 0 && ["velos", "Velos leaders"],
  ].filter(Boolean) as [string, string][];

  return (
    <FullDashboardView
      data={fullData}
      quickActions={quickActions}
      canOpen={canOpen}
      collections={collections}
      margin={margin}
      attention={attention}
      hero={hero}
      target={
        board && {
          month: game?.month ?? new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" }).format(now),
          plan: board.plan,
          team: board.team,
          chase: me && game ? chase(me, racers.length) : null,
          bookingsLeft: board.bookings?.count ?? null,
        }
      }
      sales={
        (plan || game?.close) && (
          <React.Fragment key="sales">
            {board && plan && pipelines && (
              <GamePlanPanel
                plan={plan}
                team={teamPlan}
                canOpenLeads={canOpenLeads}
                listHref={(list) => planListHref(list, teamPlan ? planOwners : "mine", { from: fullData.days.monthStart, to: fullData.days.today })}
                ownerName={(id) => (id ? (nameOf.get(id) ?? null) : null)}
              />
            )}
            {board && teamPlan && pipelines && <PushPanel pushes={whoNeedsAPush(board.people, pipelines.byOwner, gameMoney)} canOpenLeads={canOpenLeads} />}
            {game?.close && <CloseToday close={game.close} />}
          </React.Fragment>
        )
      }
      money={collections && <CollectionsPanel data={collections} canOpenPage={sessionAllows(session, "invoices:read")} />}
      team={
        canOpenLeads && (
          <React.Fragment key="team">
            <SalesTools />
            {game && hasRace && (
              <div className="[&>#race]:scroll-mt-24">
                <RaceArena game={game} board={board} weekly={weekly} split />
              </div>
            )}
            {trio.length > 0 && <div id="game" className={trio.length >= 3 ? "grid scroll-mt-24 grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3" : trio.length === 2 ? "grid scroll-mt-24 grid-cols-1 gap-5 md:grid-cols-2" : "grid scroll-mt-24 grid-cols-1 gap-5"}>{trio}</div>}
            {weekly && viewerId && hasClosures && (
              <div id="closures" className="scroll-mt-24">
                <WeeklyClosures data={weekly} viewerId={viewerId} />
              </div>
            )}
            <VelosCard rows={fullData.velosLeaderboard} viewerId={fullData.user.id} canOpen={canOpen.performance} />
          </React.Fragment>
        )
      }
      teamSections={teamSections}
      racers={canOpenLeads && hasRace ? racers : []}
    >
      {game && (board || racers.length > 0) && (
        <ArenaCelebration
          month={monthKey}
          monthName={game.month}
          level={board ? levelOf(board.plan.achieved, board.plan.target).reached : 0}
          mine={!!board && (!board.team || !!board.head?.isViewer)}
          done={racers.filter((r) => r.pct >= 100).map((r) => ({ id: r.id, name: r.name, me: r.id === viewerId }))}
        />
      )}
    </FullDashboardView>
  );
}
