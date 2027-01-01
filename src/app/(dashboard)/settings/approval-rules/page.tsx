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
        title="Approval rules"
        description="Decide what needs a sign-off before it moves. Quotes, deals and bookings matching a rule's conditions are routed through its approval chain first."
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
