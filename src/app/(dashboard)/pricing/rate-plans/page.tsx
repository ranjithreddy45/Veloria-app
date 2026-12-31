import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, ArrowLeftIcon } from "lucide-react";

import { getRatePlans } from "@/actions/pricing.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { RatePlansTable } from "../_components/rate-plans-table";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "Rate Plans" };

// ============================================================
// Rate Plans List Page
// ============================================================

export default async function RatePlansPage() {
  const result = await getRatePlans();

  const plans = result.success ? result.data.data : [];

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="Rate plans"
        help={<PageHelp id="rate-plans" />}
        description="Manage base rates and per-guest pricing for your venues."
      >
        <Link
          href="/pricing"
          className={`${LOOK_BUTTON} pointer-coarse:min-h-11`}
        >
          <ArrowLeftIcon className="size-4" aria-hidden />
          Back to pricing
        </Link>
        <Link
          href="/pricing/rate-plans/new"
          className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}
        >
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          New rate plan
        </Link>
      </PageHeader>
      <RatePlansTable data={plans} />
    </div>
  );
}
