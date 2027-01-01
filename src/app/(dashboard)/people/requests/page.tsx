import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getPendingChangeRequests } from "@/actions/hr-change-request.actions";
import { RequestsList, type ChangeReq } from "./_components/requests-list";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Change Requests" };

export default async function ChangeRequestsPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:approve")) redirect("/people");

  const requests = (await getPendingChangeRequests()) as unknown as ChangeReq[];
  // The tiles only count what the queue below already holds.
  const people = new Set(requests.map((r) => r.employeeId)).size;
  const fields = requests.reduce((n, r) => n + Object.keys(r.changes ?? {}).length, 0);
  const oldest = requests.reduce<string | null>((min, r) => (min === null || r.createdAt < min ? r.createdAt : min), null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Change Requests"
        description="Compare requested employee changes with the details on file. An approved change applies at once and is kept in the audit log."
      >
        <Link href="/people" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> All people
        </Link>
      </PageHeader>
      <MetricStrip>
        <StatTile label="Pending" value={requests.length} sub="Waiting for a decision" />
        <StatTile label="People asking" value={people} sub="With a request open" />
        <StatTile label="Details to change" value={fields} sub="Across all requests" />
        <StatTile label="Oldest request" value={oldest ? formatDate(oldest) : "None"} sub={oldest ? "Clear this one first" : "Nothing is waiting"} />
      </MetricStrip>
      <RequestsList requests={requests} />
    </div>
  );
}
