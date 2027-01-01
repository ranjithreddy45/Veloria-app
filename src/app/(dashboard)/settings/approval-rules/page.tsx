import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getApprovalRules } from "@/actions/approval.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ApprovalRulesTable } from "./_components/approval-rules-table";

export const metadata: Metadata = { title: "Approval Rules" };

export default async function ApprovalRulesPage() {
  const result = await getApprovalRules();
  const rules = result.success ? result.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval Rules"
        description="Set which quotes, bookings and deals need an independent sign-off. A record that matches a rule goes through its approval chain first."
        help={<PageHelp id="approval-rules" />}
      >
        <Link href="/settings/approval-rules/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New rule
        </Link>
      </PageHeader>

      <ApprovalRulesTable initialRules={rules} />
    </div>
  );
}
