import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { auth } from "@/../auth";
import { sessionAllows } from "@/lib/permission-claims";
import { hasPermission } from "@/lib/permissions";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { LoadSampleDataButton } from "./_components/load-sample-data-button";
import { SettingsHub } from "./_components/settings-hub";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const session = await auth();
  const canManageVenueOwners = sessionAllows(session, "venue-owners:manage");
  // Static check: the Sales teams page and its actions check leads:assign on the role matrix.
  const canManageSalesTeams = hasPermission(session?.user?.role ?? "", "leads:assign");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        help={<PageHelp id="settings" />}
        description="Everything you can configure — security, sales, automation, templates, integrations and data."
      />

      {/* Company info */}
      <div className={`${LOOK_CARD} flex items-center gap-4 px-5 py-4`}>
        <div className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-primary/10 text-primary">
          <Building2 className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[15.5px] font-bold leading-snug text-foreground">Veloria Grand</p>
          <p className="text-[13px] text-muted-foreground">
            Premium Event &amp; Banquet Services — Bangalore, Karnataka
          </p>
        </div>
      </div>

      {/* Categorized, searchable setup hub */}
      <SettingsHub canManageVenueOwners={canManageVenueOwners} canManageSalesTeams={canManageSalesTeams} />

      {/* Developer / Admin tools */}
      <div
        className={`${LOOK_CARD} flex flex-col items-start justify-between gap-4 border-dashed px-5 py-4 sm:flex-row sm:items-center`}
      >
        <div>
          <h3 className={LOOK_CARD_TITLE}>Demo data</h3>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Populate the app with realistic Indian sample contacts, leads, and calls to evaluate workflows. Safe to
            re-run; additive only.
          </p>
        </div>
        <LoadSampleDataButton />
      </div>
    </div>
  );
}
