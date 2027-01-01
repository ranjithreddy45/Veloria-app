import { redirect } from "next/navigation";
import { TrendingUpIcon } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/page-header";
import { resolveBdRange } from "@/lib/acq/analytics-range";
import {
  getEventProfitability,
  getProfitabilityVenues,
  type ProfitabilityStatusFilter,
} from "@/actions/finance-profitability.actions";
import { EventProfitabilityReport } from "./_components/event-profitability-report";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney } from "@/lib/finance-ops/server/money";

export const metadata = { title: "Event Profitability · Veloria Grand" };

const STATUS_FILTERS = new Set<string>(["ACTIVE", "ALL", "HOLD", "TENTATIVE", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export default async function EventProfitabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; venue?: string; status?: string }>;
}) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!role || !hasPermission(role, "finance:read")) redirect("/dashboard");

  const sp = await searchParams;
  // Default = this month, IST-anchored (the team's calendar, not the server's).
  const thisMonth = resolveBdRange("month");
  const from = sp.from && YMD.test(sp.from) ? sp.from : thisMonth.fromDate;
  const to = sp.to && YMD.test(sp.to) ? sp.to : thisMonth.toDate;
  const venueId = sp.venue || undefined;
  const status = (sp.status && STATUS_FILTERS.has(sp.status) ? sp.status : "ACTIVE") as ProfitabilityStatusFilter;

  const [report, venues, finOps] = await Promise.all([
    getEventProfitability({ from, to, venueId, status }),
    getProfitabilityVenues(),
    financeOpsOn(),
  ]);
  // Finance controls on: the per-event profit that also covers won leads with no booking (DECISIONS F6).
  const showFinOps = finOps && canSeeMoney(await getFinActor());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Event Profitability"
        description="Compare invoiced and collected revenue with event costs by event date: vendor, commission and referral costs, paid and committed, with the gaps called out."
      />
      {showFinOps && (
        <SectionCard flush>
          <ListRow
            href="/finance/money/events"
            lead={
              <IconTile tone="gold">
                <TrendingUpIcon />
              </IconTile>
            }
            title="Event profit, before owner share and overheads"
            sub="Billed minus vendor, food, staff and other direct cost, for every event held this month, won leads without a booking included. Finance closes each event with its final cost."
            end={<span className="font-semibold text-primary max-sm:hidden">Open event profit</span>}
            className="[&_.truncate]:whitespace-normal"
          />
        </SectionCard>
      )}
      <EventProfitabilityReport
        filters={{ from, to, venueId: venueId ?? "", status }}
        venues={venues.success ? venues.data : []}
        report={report.success ? report.data : null}
        error={report.success ? null : report.error}
      />
    </div>
  );
}
