import type { Metadata } from "next";

import { PageHeader } from "@/components/layout/page-header";
import { AssignmentRulesManager } from "./_components/assignment-rules-manager";
import { emailDeliveryConfigured } from "@/lib/crm/lead-assigned-email";

export const metadata: Metadata = { title: "Assignment Rules" };

export default function AssignmentRulesPage() {
  const emailOn = emailDeliveryConfigured();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Assignment Rules"
        description="Match a lead to an owner using source, area, lead type and event type. Rules are checked in priority order and the first match wins."
      />
      {/*
        Say it out loud when assignment emails cannot be delivered.

        Every email in this app currently returns "Email not configured"
        because RESEND_API_KEY is unset — silently, from inside a catch. Someone
        setting up auto-assignment would reasonably assume the notification half
        works, and would find out only when a rep missed a lead. A rule screen
        that promises notifications owes the truth about whether they send.
      */}
      {!emailOn && (
        <div className="rounded-[11px] border border-[#f0d9ad] bg-[#fff8ea] px-4 py-3 text-[13px] leading-relaxed text-[#6d4a17] dark:border-[#d99225]/30 dark:bg-[#d99225]/10 dark:text-[#f0c987]">
          <span className="font-semibold">
            Assignment emails are not being delivered.
          </span>{" "}
          <span>
            Leads will still be allocated and the in-app notification still
            appears, but no email is sent because no mail provider key
            (<code>RESEND_API_KEY</code>) is configured for this deployment. Add
            it in the hosting environment settings to switch these on.
          </span>
        </div>
      )}

      <AssignmentRulesManager />
    </div>
  );
}
