import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { getCommissionRules } from "@/actions/commission.actions";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { CommissionRuleForm } from "../../commissions/_components/commission-rule-form";

export const metadata: Metadata = { title: "Commission Rules | Settings" };

// ============================================================
// Commission Rules Settings Page
// ============================================================

export default async function CommissionSettingsPage() {
  const result = await getCommissionRules();
  const rules = result.success ? result.data : [];

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Commission rules"
        description="Create and manage commission calculation rules for your team."
      >
        <Link href="/commissions" className={LOOK_BUTTON}>
          <ArrowLeftIcon className="size-4" aria-hidden />
          Back to commissions
        </Link>
      </PageHeader>

      <CommissionRuleForm initialRules={rules} />
    </div>
  );
}
