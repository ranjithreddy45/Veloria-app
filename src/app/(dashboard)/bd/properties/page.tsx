import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { auth } from "@/../auth";
import { getAcqProperties } from "@/actions/acq-property.actions";
import { getBdUsers } from "@/actions/acq-lead.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ListTab, ListTabs } from "@/components/ui/list-card";
import { hasPermission } from "@/lib/permissions";
import { LOOK_LINK } from "@/lib/ui/workspace-look";
import { PropertyList, type PropertyListItem } from "./_components/property-list";

// The five statuses, in the order a property moves through them.
const STATUS_TABS: { value: string; label: string }[] = [
  { value: "ONBOARDING", label: "Onboarding" },
  { value: "AVAILABLE", label: "Available" },
  { value: "ACTIVE", label: "Active" },
  { value: "PAUSED", label: "Paused" },
  { value: "OFF_BOARDED", label: "Off-boarded" },
];

export const metadata: Metadata = { title: "Properties" };

export default async function BdPropertiesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const [propertiesResult, , session] = await Promise.all([getAcqProperties(), getBdUsers(), auth()]);
  const { status } = await searchParams;

  const all = (
    propertiesResult.success ? propertiesResult.data : []
  ) as PropertyListItem[];
  // Capped list — announce it rather than presenting a subset as the register.
  // This also matters for the status chips below, which count `all`: past the
  // cap they would be counting a sample and calling it a portfolio.
  const propsTruncated = propertiesResult.success && propertiesResult.truncated === true;
  const propsTotal =
    propertiesResult.success && typeof propertiesResult.total === "number"
      ? propertiesResult.total
      : all.length;

  // Status counts always reflect the full portfolio, even when a ?status=
  // deep-link narrows the list below.
  const count = (s: string) => all.filter((p) => p.status === s).length;

  // Honour a ?status= deep-link from the dashboard drill-downs (FEAT-005).
  const properties = status ? all.filter((p) => p.status === status) : all;

  // The link to the venue settings shows only to people who may open them.
  const canOpenVenues = !!session?.user?.role && hasPermission(session.user.role, "settings:venues");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Properties"
        help={<PageHelp id="bd-properties" />}
        description={
          propsTruncated
            ? `Showing the ${all.length} newest of ${propsTotal} venues. Narrow the filters to see the rest.`
            : "Check readiness before releasing an acquired property to Sales. Sales sees a property only when it is Available."
        }
        actions={
          canOpenVenues ? (
            <Link href="/settings/venues" className={`min-h-10 ${LOOK_LINK}`}>
              Venues <ArrowRight className="size-4" aria-hidden />
            </Link>
          ) : undefined
        }
      />

      {/* One list card: the status counts are its tabs (they were six tiles),
          then the search and the rows. The chosen property sits beside it. */}
      <PropertyList
        properties={properties}
        filtered={!!status}
        tabs={
          <ListTabs label="Properties by status">
            <ListTab href="/bd/properties" active={!status} count={all.length}>
              All
            </ListTab>
            {STATUS_TABS.map((t) => (
              <ListTab
                key={t.value}
                href={`/bd/properties?status=${t.value}`}
                active={status === t.value}
                count={count(t.value)}
              >
                {t.label}
              </ListTab>
            ))}
          </ListTabs>
        }
      />
    </div>
  );
}
