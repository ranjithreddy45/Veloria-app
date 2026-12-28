import * as React from "react";
import type { Metadata } from "next";
import { auth } from "@/../auth";
import { getDashboardFullData } from "@/actions/dashboard-full.actions";
import { hasPermission } from "@/lib/permissions";
import { sessionAllows, visibleActions } from "@/lib/permission-claims";
import type { HubActionSpec } from "@/components/ui/quick-actions";
import { TargetBoard } from "@/components/crm/target-board";
import { SalesGame } from "@/components/crm/sales-game";
import { loadSalesGame } from "@/lib/crm/sales-game.server";
import { loadTargetBoard } from "@/lib/crm/sales-targets.server";
import { WeeklyClosures } from "@/components/crm/weekly-closures";
import { loadWeeklyClosures } from "@/lib/crm/weekly-closures.server";
import { FullDashboardView } from "./_components/full-dashboard-view";
import { isVenueScopedRole } from "@/lib/roles";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { getCrmHomeData } from "@/lib/crm-venue/home-data";
import { CrmHome } from "@/components/crm-venue/crm-home";
import { loadCollections } from "@/lib/finance/collections.server";
import { CollectionsPanel } from "./_components/collections-panel";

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
  const [[board, game, weekly], collections] = await Promise.all([targetsLoad, collectionsLoad]);

  // Every number opens its list (owner, 22 Dec 2026), only where this person
  // may open that list: each target's route permission, override-aware.
  const canOpen = {
    leads: canOpenLeads,
    payments: sessionAllows(session, "payments:read"),
    collections: sessionAllows(session, "invoices:read"),
    bookings: sessionAllows(session, "bookings:read"),
    performance: sessionAllows(session, "performance:read"),
  };

  return <FullDashboardView data={fullData} quickActions={quickActions} canOpen={canOpen} collections={collections} targets={
    <React.Fragment key="targets">
      {board && <TargetBoard board={board} />}
      {game && <SalesGame game={game} />}
      {weekly && viewerId && weekly.rows.length > 0 && <WeeklyClosures data={weekly} viewerId={viewerId} />}
      {collections && <CollectionsPanel data={collections} canOpenPage={sessionAllows(session, "invoices:read")} />}
    </React.Fragment>
  } />;
}
