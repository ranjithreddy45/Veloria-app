import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, AlertTriangleIcon, ShieldIcon, IndianRupeeIcon, ClockIcon } from "lucide-react";

import { getInsurancePolicies, getInsuranceStats, getExpiringPolicies } from "@/actions/insurance.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Button } from "@/components/ui/button";
import { StatTile } from "@/components/ui/stat-tile";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { InsuranceTable } from "./_components/insurance-table";
import { formatINR } from "@/lib/utils";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata: Metadata = { title: "Insurance policies" };

// ============================================================
// Insurance Policies List Page
// ============================================================

export default async function InsurancePage() {
  const [policiesResult, statsResult, expiringResult] = await Promise.all([
    getInsurancePolicies(),
    getInsuranceStats(),
    getExpiringPolicies(30),
  ]);

  const policies = policiesResult.success ? policiesResult.data : [];
  const stats = statsResult.success
    ? statsResult.data
    : { totalActive: 0, expiringSoon: 0, totalCoverage: 0, totalPremiums: 0 };
  const expiringPolicies = expiringResult.success ? expiringResult.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Insurance policies"
        help={<PageHelp id="insurance" />}
        description="Track and manage insurance policies for events, venues, and bookings."
      >
        <Button asChild>
          <Link href="/insurance/new">
            <PlusIcon className="mr-2 size-4" />
            Add policy
          </Link>
        </Button>
      </PageHeader>

      {/* Expiring Soon Alert */}
      {expiringPolicies.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangleIcon className="size-4" />
          <AlertTitle>Policies expiring soon</AlertTitle>
          <AlertDescription>
            {expiringPolicies.length} insurance{" "}
            {expiringPolicies.length === 1 ? "policy is" : "policies are"}{" "}
            expiring within the next 30 days. Review and renew them promptly.
          </AlertDescription>
        </Alert>
      )}

      {/* The four figures */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Active policies"
          value={stats.totalActive}
          accent="emerald"
          icon={<ShieldIcon className="size-4" />}
        />
        <StatTile
          label="Expiring soon"
          value={stats.expiringSoon}
          accent="amber"
          icon={<ClockIcon className="size-4" />}
        />
        <StatTile
          label="Total coverage"
          value={<span className="numeric">{formatINR(stats.totalCoverage)}</span>}
          accent="indigo"
          icon={<IndianRupeeIcon className="size-4" />}
        />
        <StatTile
          label="Total premiums"
          value={<span className="numeric">{formatINR(stats.totalPremiums)}</span>}
          accent="blue"
          icon={<IndianRupeeIcon className="size-4" />}
        />
      </div>

      {/* Policies Table */}
      <InsuranceTable data={policies} />
    </div>
  );
}
