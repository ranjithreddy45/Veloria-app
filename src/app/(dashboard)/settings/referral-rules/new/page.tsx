import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { ReferralRuleForm } from "../_components/referral-rule-form";

export const metadata: Metadata = {
  title: "New Referral Reward Rule | Settings",
};

// ============================================================
// New Referral Reward Rule Page
// ============================================================

export default function NewReferralRulePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="New referral reward rule"
        description="Define a new rule for rewarding referrers."
      >
        <Link href="/settings/referral-rules" className={LOOK_BUTTON}>
          <ArrowLeftIcon className="size-4" aria-hidden />
          Back to rules
        </Link>
      </PageHeader>
      <div className="mx-auto max-w-2xl">
        <ReferralRuleForm />
      </div>
    </div>
  );
}
